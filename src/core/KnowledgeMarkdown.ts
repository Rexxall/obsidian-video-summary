import { writeCleanVideoBody } from '../utils/NoteOutput';
import { replaceManagedBlocks } from '../utils/managedBlock';
import {
  AttentionRange,
  EvidenceClaim,
  EvidenceSourceType,
  ProcessingMode,
  ProcessingResult,
  VideoSegment,
  VisualEvidence,
} from '../types';
import { buildTimestampUrl, formatTimestamp, stableHash } from './KnowledgeModel';
import {
  safeExternalHttpUrl,
  safeInlineRasterDataUrl,
  safeManagedVaultImagePath,
  safeRemoteImageUrl,
} from '../utils/SafeExternalUrl';

import { scalarText } from '../utils/json';
import { tr } from '../utils/i18n';
export type ManagedBlockKind = 'generated' | 'evidence' | 'attention' | 'learning';
export type SafeFrontmatterScalar = string | number | boolean | null;

export interface ManagedKnowledgeWriteOptions {
  includeDiagnostics?: boolean;
  updateGenerated?: boolean;
  updateEvidence?: boolean;
  updateAttention?: boolean;
  updateLearning?: boolean;
}

const sourceLabel = (source: EvidenceSourceType): string =>
  ({
    speech: tr('口述', 'Spoken'),
    screen: tr('屏幕', 'Screen'),
    comment: tr('评论', 'Comment'),
    user: tr('用户', 'You'),
    'ai-inference': tr('AI 推断', 'AI inference'),
  })[source];

export function upsertManagedBlock(body: string, kind: ManagedBlockKind, markdown: string): string {
  const start = `<!-- video-summary-${kind}:start -->`;
  const end = `<!-- video-summary-${kind}:end -->`;
  const cleanMarkdown = markdown.trim();
  const replacement = cleanMarkdown ? `${start}\n${cleanMarkdown}\n${end}` : '';

  const replaced = replaceManagedBlocks(body, start, end, replacement);
  if (replaced !== null) return replaced;
  if (!replacement) return body;

  const withoutPlaceholder = removeLegacyPlaceholder(body, kind);
  if (!withoutPlaceholder) return `${replacement}\n`;
  const separator = withoutPlaceholder.endsWith('\n\n')
    ? ''
    : withoutPlaceholder.endsWith('\n')
      ? '\n'
      : '\n\n';
  return `${withoutPlaceholder}${separator}${replacement}\n`;
}

/**
 * Pure Markdown transform shared by new-note creation and reprocessing.
 * Only marker-delimited plugin blocks are replaced; everything outside them is
 * byte-for-byte preserved.
 */
export function writeManagedKnowledgeMarkdown(
  body: string,
  result: ProcessingResult,
  sourceUrl = '',
  options: ManagedKnowledgeWriteOptions = {},
): string {
  // Diagnostics (evidence, attention) are opt-in; default notes carry the summary and transcript only.
  if (options.includeDiagnostics !== true) {
    if (options.updateGenerated === false && options.updateEvidence === false) return body;
    let next = writeCleanVideoBody(body, result, options.updateGenerated !== false, sourceUrl);
    // Keep explicitly requested learning packages available; do not invent one by default.
    if (options.updateLearning !== false && result.learning) {
      next = upsertManagedBlock(next, 'learning', renderLearningMarkdown(result, sourceUrl));
    }
    return next;
  }
  const {
    updateGenerated = true,
    updateEvidence = true,
    updateAttention = true,
    updateLearning = true,
  } = options;
  let next = body;
  if (updateGenerated) {
    next = upsertManagedBlock(next, 'generated', renderGeneratedMarkdown(result));
  }
  if (updateEvidence) {
    const hasEvidence =
      !!result.video_segments?.length ||
      !!result.evidence_claims?.length ||
      !!result.visual_evidence?.length;
    next = upsertManagedBlock(
      next,
      'evidence',
      hasEvidence ? renderEvidenceMarkdown(result, sourceUrl) : '',
    );
  }
  if (updateAttention) {
    next = upsertManagedBlock(
      next,
      'attention',
      result.attention ? renderAttentionMarkdown(result, sourceUrl) : '',
    );
  }
  if (updateLearning) {
    next = upsertManagedBlock(
      next,
      'learning',
      result.learning ? renderLearningMarkdown(result, sourceUrl) : '',
    );
  }
  return next;
}

export function managedWriteOptionsForMode(mode: ProcessingMode): ManagedKnowledgeWriteOptions {
  if (mode === 'summary') return {};
  if (mode === 'transcript-only') {
    return {
      updateGenerated: false,
      updateEvidence: true,
      updateAttention: false,
      updateLearning: false,
    };
  }
  return {
    updateGenerated: false,
    updateEvidence: false,
    updateAttention: false,
    updateLearning: false,
  };
}

/** The part of a result an info update is for. */
export function videoInfoOf(result: ProcessingResult): ProcessingResult {
  return {
    video_title: result.video_title,
    video_author: result.video_author,
    video_duration: result.video_duration,
    video_cover: result.video_cover,
    video_platform: result.video_platform,
  };
}

/**
 * Rich result objects stay in the sidecar artifact. Frontmatter receives only
 * query-friendly scalar projections so YAML remains portable and safe.
 */
export function buildRichFrontmatterFields(
  result: ProcessingResult,
): Record<string, SafeFrontmatterScalar> {
  const fields: Record<string, SafeFrontmatterScalar> = {};
  assignNonEmptyString(fields, 'video_title', result.video_title);
  assignNonEmptyString(fields, 'video_author', result.video_author);
  assignNonEmptyString(fields, 'video_duration', result.video_duration);
  assignNonEmptyString(
    fields,
    'video_cover',
    safeRemoteImageUrl(result.video_cover) || safeInlineRasterDataUrl(result.video_cover),
  );
  assignNonEmptyString(fields, 'summary', result.summary);
  // The question the person brought: a property so notes can be found by what was asked.
  assignNonEmptyString(fields, 'video_question', result.question);
  // The transcript goes in a folded callout at the end of the note, and the artifact id,
  // content type, attention and depth stay in the plugin's own records (NoteArtifactLinks):
  // properties hold only what a person reads or filters by.
  const learningItems =
    (result.learning?.flashcards?.length || 0) + (result.learning?.questions?.length || 0);
  if (learningItems > 0) fields.video_learning_items = learningItems;
  return fields;
}

export function serializeScalarFrontmatter(fields: Record<string, SafeFrontmatterScalar>): string {
  for (const [key, value] of Object.entries(fields)) {
    if (!isSafeFrontmatterScalar(value)) {
      throw new TypeError(`Frontmatter field "${key}" must be a scalar value.`);
    }
  }
  return Object.entries(fields)
    .map(([key, value]) => `${yamlKey(key)}: ${yamlScalar(value)}`)
    .join('\n');
}

/** Words and number- or date-like text that YAML would read as something other than a string. */
const YAML_AMBIGUOUS =
  /^(?:true|false|yes|no|on|off|null|~|[-+]?(?:\.?\d|\.(?:inf|nan))[\d.eE_:+-]*|\d{4}-\d\d-\d\d.*)$/i;

function yamlKey(key: string): string {
  return /^[A-Za-z_][\w-]*$/.test(key) ? key : JSON.stringify(key);
}

/** One flow scalar: plain when that reads back as the same value, otherwise double-quoted (JSON escapes are valid YAML). */
function yamlScalar(value: SafeFrontmatterScalar): string {
  if (value === null) return 'null';
  if (typeof value !== 'string') return String(value);
  const plain =
    value.length > 0 &&
    value === value.trim() &&
    !YAML_AMBIGUOUS.test(value) &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !/[\n\r\t]|: | #|:$/.test(value);
  return plain ? value : JSON.stringify(value);
}

export function renderGeneratedMarkdown(result: ProcessingResult): string {
  return sanitizeGeneratedMarkdownActiveResources(result.note || result.summary || '').trim();
}

/**
 * Model-authored Markdown is untrusted. Disable embeds and active HTML resource
 * elements while preserving ordinary text and links for user review.
 */
export function sanitizeGeneratedMarkdownActiveResources(markdown: string): string {
  return String(markdown || '')
    .replace(/!/g, '&#33;')
    .replace(/</g, '&lt;');
}

export function escapeUntrustedMarkdownInline(value: unknown): string {
  const escaped = scalarText(value)
    .replace(/\\/g, '\\\\')
    .replace(/([*_[\]`()#|>])/g, '\\$1')
    .replace(/\r?\n+/g, ' ');
  return sanitizeGeneratedMarkdownActiveResources(escaped).trim();
}

export function renderEvidenceMarkdown(
  result: ProcessingResult,
  sourceUrl = '',
  limits: { claims?: number; segments?: number; visual?: number } = {},
): string {
  const claims = (result.evidence_claims || []).slice(0, limits.claims ?? 20);
  const segments = result.video_segments || [];
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const visual = (result.visual_evidence || []).slice(0, limits.visual ?? 12);
  const lines: string[] = [tr('## 证据地图', '## Evidence map')];
  const allowTimestamps = result.timing_quality !== 'none';

  if (result.timing_quality === 'none') {
    lines.push(
      '',
      tr(
        '> [!warning] 当前文稿没有可靠时间轴',
        '> [!warning] This transcript has no reliable timing',
      ),
      tr(
        '> 文本仍可核对，但插件不会伪造可点击的时间戳。',
        '> The text can still be checked, but the plugin does not make up clickable times.',
      ),
    );
  } else if (result.timing_quality === 'estimated') {
    lines.push(
      '',
      tr('> [!warning] 部分时间点为估算值', '> [!warning] Some times are estimates'),
      tr('> 引用前请回看原视频确认。', '> Check the video before quoting them.'),
    );
  }

  const warnings = result.artifact?.warnings || [];
  if (warnings.length > 0) {
    lines.push('', tr('> [!info] 处理限制', '> [!info] Limits of this run'));
    warnings.slice(0, 5).forEach((warning) => lines.push(`> - ${escapeInline(warning)}`));
  }

  if (claims.length > 0) {
    lines.push('', tr('### 关键主张', '### Key claims'));
    claims.forEach((claim) => renderClaim(lines, claim, segmentById, sourceUrl, allowTimestamps));
  } else if (segments.length > 0) {
    lines.push('', tr('### 可核对片段', '### Checkable passages'));
    segments.slice(0, limits.segments ?? 40).forEach((segment) => {
      const prefix = segmentLink(segment, sourceUrl, allowTimestamps);
      lines.push(`- ${prefix} ${escapeInline(segment.text)} ^${segment.id}`);
      const meta = segmentMeta(segment);
      if (meta) lines.push(`  - ${meta}`);
    });
  } else {
    lines.push(
      '',
      tr(
        '> [!info] 这次结果没有返回结构化证据。',
        '> [!info] This result came without structured evidence.',
      ),
    );
  }

  if (visual.length > 0) {
    lines.push('', tr('### 画面证据', '### On screen'));
    visual.forEach((item) =>
      renderVisual(lines, item, sourceUrl, allowTimestamps, result.artifact?.media_asset_root),
    );
  }

  return lines.join('\n');
}

export function renderAttentionMarkdown(result: ProcessingResult, sourceUrl = ''): string {
  const assessment = result.attention;
  if (!assessment) return '';
  const actionLabel = {
    watch: tr('值得观看', 'Worth watching'),
    skim: tr('建议选段浏览', 'Skim selected parts'),
    skip: tr('可以跳过', 'Safe to skip'),
  }[assessment.action];
  const lines = [
    tr('## 观看价值判断', '## Worth watching?'),
    '',
    `> [!summary] ${actionLabel}`,
    `> ${escapeInline(assessment.rationale)}`,
  ];
  const metrics = [
    [tr('综合分', 'Score'), assessment.score],
    [tr('置信度', 'Confidence'), assessment.confidence],
    [tr('信息密度', 'Information density'), assessment.information_density],
    [tr('原创性', 'Originality'), assessment.originality],
    [tr('可操作性', 'Actionability'), assessment.actionability],
    [tr('与当前知识库相关度', 'Relevance to this vault'), assessment.vault_relevance],
    [tr('推广内容占比', 'Share of promotion'), assessment.promotional_ratio],
  ].filter((item): item is [string, number] => typeof item[1] === 'number');
  if (metrics.length > 0) {
    lines.push('', tr('| 维度 | 结果 |', '| Measure | Result |'), '| --- | ---: |');
    metrics.forEach(([label, value]) => lines.push(`| ${label} | ${Math.round(value * 100)}% |`));
  }
  if (assessment.estimated_useful_seconds !== undefined) {
    lines.push(
      '',
      tr(
        `预计高价值内容：约 ${formatDuration(assessment.estimated_useful_seconds)}`,
        `Useful content: about ${formatDuration(assessment.estimated_useful_seconds)}`,
      ),
    );
  }
  const allowTimestamps = result.timing_quality !== 'none';
  appendRanges(lines, tr('建议观看', 'Watch'), assessment.must_watch, sourceUrl, allowTimestamps);
  appendRanges(lines, tr('可以略过', 'Skip'), assessment.skippable, sourceUrl, allowTimestamps);
  if (assessment.limitations?.length) {
    lines.push('', tr('### 判断限制', '### Limits of this judgement'));
    assessment.limitations.forEach((item) => lines.push(`- ${escapeInline(item)}`));
  }
  return lines.join('\n');
}

export function renderLearningMarkdown(result: ProcessingResult, sourceUrl = ''): string {
  const learning = result.learning;
  if (!learning) return '';
  const lines: string[] = [tr('## 学习练习', '## Practice')];
  const segments = new Map((result.video_segments || []).map((segment) => [segment.id, segment]));
  const allowTimestamps = result.timing_quality !== 'none';
  // Obsidian has no spoiler mark, so the answer goes in a callout that starts folded. The callout
  // stands on its own: inside a list the editor shows its text.
  const foldedAnswer = (answer: string, reason?: string, evidenceIds?: string[]) => {
    lines.push('', `> [!success]- ${tr('答案', 'Answer', '答え')}`, `> ${escapeInline(answer)}`);
    if (reason) lines.push('>', `> ${tr('解释：', 'Why: ', '理由：')}${escapeInline(reason)}`);
    const evidence = (evidenceIds || [])
      .map((id) => segments.get(id))
      .filter((segment): segment is VideoSegment => Boolean(segment))
      .map((segment) => learningEvidence(segment, sourceUrl, allowTimestamps));
    if (evidence.length) {
      const list = evidence.join(tr('、', ', ', '、'));
      lines.push('>', `> ${tr('证据：', 'Evidence: ', '根拠：')}${list}`);
    }
  };
  if (learning.flashcards?.length) {
    lines.push('', tr('### 闪卡', '### Flashcards'));
    learning.flashcards.forEach((card) => {
      lines.push(
        '',
        `**${tr('问：', 'Q: ')}${escapeInline(card.front)}** ^${sanitizeBlockId(card.id)}`,
      );
      foldedAnswer(card.back, undefined, card.evidence_segment_ids);
    });
  }
  if (learning.questions?.length) {
    lines.push('', tr('### 自测题', '### Self-test'));
    learning.questions.forEach((question, index) => {
      lines.push(
        '',
        `**${index + 1}.** ${escapeInline(question.prompt)} ^${sanitizeBlockId(question.id)}`,
      );
      if (question.choices?.length) {
        lines.push('', ...question.choices.map((choice) => `- ${escapeInline(choice)}`));
      }
      foldedAnswer(question.answer, question.explanation, question.evidence_segment_ids);
    });
  }
  if (learning.feynman_prompts?.length) {
    lines.push('', tr('### 费曼解释', '### Explain it simply'));
    learning.feynman_prompts.forEach((prompt) => lines.push(`- [ ] ${escapeInline(prompt)}`));
  }
  return lines.join('\n');
}

/** A link to the moment; the words themselves when there is no moment to open. */
function learningEvidence(
  segment: VideoSegment,
  sourceUrl: string,
  allowTimestamps: boolean,
): string {
  const moment = segmentLink(segment, sourceUrl, allowTimestamps);
  if (moment.startsWith('[')) return moment;
  const words = [...String(segment.text || '')];
  const quote = escapeInline(words.slice(0, 160).join('') + (words.length > 160 ? '…' : ''));
  if (!quote) return moment;
  const timed = allowTimestamps && segment.start !== null && segment.timing_quality !== 'none';
  return timed ? `${moment} ${quote}` : quote;
}

function renderClaim(
  lines: string[],
  claim: EvidenceClaim,
  segments: Map<string, VideoSegment>,
  sourceUrl: string,
  allowTimestamps: boolean,
) {
  const firstSegment = claim.evidence
    .map((reference) => segments.get(reference.segment_id))
    .find(Boolean);
  const start = allowTimestamps ? (claim.start ?? firstSegment?.start ?? null) : null;
  const timestampUrl = buildTimestampUrl(sourceUrl, start);
  const timestamp =
    start === null
      ? tr('文本证据', 'Text evidence')
      : timestampUrl
        ? `[${formatTimestamp(start)}](${timestampUrl})`
        : formatTimestamp(start);
  const review =
    claim.review_state === 'needs-review'
      ? tr(' · **需复核**', ' · **check this**')
      : claim.review_state === 'inference'
        ? tr(' · AI 推断', ' · AI inference')
        : '';
  lines.push(`- ${timestamp} ${escapeInline(claim.claim)}${review} ^${sanitizeBlockId(claim.id)}`);
  if (claim.evidence.length === 0) {
    lines.push(tr('  - 没有可验证的来源引用', '  - No source that can be checked'));
    return;
  }
  claim.evidence.forEach((reference) => {
    const segment = segments.get(reference.segment_id);
    const label = sourceLabel(reference.source);
    const quote = reference.quote || segment?.text;
    const segmentTimestamp = segment
      ? segmentLink(segment, sourceUrl, allowTimestamps)
      : tr('来源缺失', 'Source missing');
    lines.push(
      `  - ${label} · ${segmentTimestamp}${quote ? `${tr('：', ': ')}${escapeInline(quote)}` : ''}`,
    );
  });
}

function renderVisual(
  lines: string[],
  item: VisualEvidence,
  sourceUrl: string,
  allowTimestamps: boolean,
  managedMediaRoot: string | undefined,
) {
  if (!allowTimestamps) {
    lines.push(
      `- ${tr('画面证据（时间未对齐）', 'On screen (time not aligned)')} ${escapeInline(item.description)} ^${sanitizeBlockId(item.id)}`,
    );
    if (item.ocr_text)
      lines.push(`  - ${tr('屏幕文字：', 'Text on screen: ')}${escapeInline(item.ocr_text)}`);
    appendKeyframe(lines, item, managedMediaRoot);
    return;
  }
  const timestampUrl = buildTimestampUrl(sourceUrl, item.start);
  const timestamp = timestampUrl
    ? `[${formatTimestamp(item.start)}](${timestampUrl})`
    : formatTimestamp(item.start);
  lines.push(`- ${timestamp} ${escapeInline(item.description)} ^${sanitizeBlockId(item.id)}`);
  if (item.ocr_text)
    lines.push(`  - ${tr('屏幕文字：', 'Text on screen: ')}${escapeInline(item.ocr_text)}`);
  appendKeyframe(lines, item, managedMediaRoot);
}

function appendKeyframe(
  lines: string[],
  item: VisualEvidence,
  managedMediaRoot: string | undefined,
): void {
  const path = safeManagedVaultImagePath(item.keyframe?.path, managedMediaRoot);
  if (path) {
    lines.push(`  - ![[${path.replace(/\|/g, '\\|')}]]`);
    return;
  }
  const url = safeRemoteImageUrl(item.keyframe?.url);
  if (url)
    lines.push(
      `  - [${tr('远程关键帧（点击打开）', 'Remote keyframe (click to open)')}](<${escapeMarkdownDestination(url)}>)`,
    );
}

function escapeMarkdownDestination(value: string): string {
  return value.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\r?\n/g, '');
}

function segmentLink(segment: VideoSegment, sourceUrl: string, allowTimestamps: boolean): string {
  if (!allowTimestamps || segment.start === null || segment.timing_quality === 'none') {
    return tr('文本证据', 'Text evidence');
  }
  const url =
    safeExternalHttpUrl(segment.timestamp_url) || buildTimestampUrl(sourceUrl, segment.start);
  const label = formatTimestamp(segment.start);
  return url ? `[${label}](<${escapeMarkdownDestination(url)}>)` : label;
}

function segmentMeta(segment: VideoSegment): string {
  const parts = [sourceLabel(segment.source)];
  if (segment.speaker) parts.push(segment.speaker);
  if (segment.timing_quality === 'estimated') parts.push(tr('估算时间', 'estimated time'));
  if (segment.visual_text)
    parts.push(`${tr('屏幕：', 'Screen: ')}${escapeInline(segment.visual_text)}`);
  return parts.join(' · ');
}

function appendRanges(
  lines: string[],
  title: string,
  ranges: AttentionRange[] | undefined,
  sourceUrl: string,
  allowTimestamps: boolean,
) {
  if (!Array.isArray(ranges) || ranges.length === 0) return;
  lines.push('', `### ${title}`);
  ranges.forEach((range) => {
    if (!allowTimestamps) {
      lines.push(`- ${tr('时间未对齐', 'Time not aligned')} · ${escapeInline(range.reason)}`);
      return;
    }
    const url = buildTimestampUrl(sourceUrl, range.start);
    const time = `${formatTimestamp(range.start)}–${formatTimestamp(range.end)}`;
    lines.push(`- ${url ? `[${time}](${url})` : time} ${escapeInline(range.reason)}`);
  });
}

function removeLegacyPlaceholder(body: string, kind: ManagedBlockKind): string {
  if (kind !== 'generated') return body;
  return body.replace(/## 视频内容\s*\n<!-- 视频总结将在这里生成 -->\s*/g, '');
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return minutes > 0
    ? tr(`${minutes} 分 ${remainder} 秒`, `${minutes} min ${remainder} s`)
    : tr(`${remainder} 秒`, `${remainder} s`);
}

function escapeInline(value: string): string {
  return sanitizeGeneratedMarkdownActiveResources(String(value || ''))
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function sanitizeBlockId(value: string): string {
  const raw = String(value || '').trim();
  const normalized = raw.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!normalized) return `video-evidence-${stableHash(raw || 'missing')}`;
  return normalized === raw ? normalized : `${normalized}-${stableHash(raw)}`;
}

function assignNonEmptyString(
  fields: Record<string, SafeFrontmatterScalar>,
  key: string,
  value: unknown,
): void {
  if (typeof value === 'string' && value.trim()) fields[key] = value;
}

function isSafeFrontmatterScalar(value: unknown): value is SafeFrontmatterScalar {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}
