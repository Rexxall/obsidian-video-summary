import type {
  ArtifactProvenance,
  AttentionAssessment,
  AttentionRange,
  ContentRoutingDecision,
  EvidenceClaim,
  EvidenceReference,
  EvidenceSourceType,
  LearningCard,
  LearningPackage,
  MediaAssetReference,
  ProcessingDepth,
  ProcessingResult,
  QuizQuestion,
  RelatedNoteSuggestion,
  RequestedContentType,
  TimingQuality,
  VideoSegment,
  VisualEvidence,
} from '../types';
import { isExactHostOrSubdomain, safeExternalHttpUrl } from '../utils/SafeExternalUrl';
import { resolveContentRoute } from './ContentRouter';
import { tr } from '../utils/i18n';
import { asArray, asRecord, asText, isRecord, type JsonRecord } from '../utils/json';

export const VIDEO_ARTIFACT_SCHEMA_VERSION = 3;

interface RichResultContext {
  sourceUrl?: string;
  backend?: string;
  model?: string;
  processingDepth?: ProcessingDepth;
  promptProfile?: string;
  promptVersion?: string;
  requestedContentType?: RequestedContentType;
  autoRoute?: boolean;
  chapters?: unknown;
}

/** Worst first: a whole transcript is only as good as its worst segment. */
const TIMING_QUALITY = ['none', 'estimated', 'aligned', 'exact'] as const;

const EVIDENCE_SOURCES = ['speech', 'screen', 'comment', 'user', 'ai-inference'] as const;

const EVIDENCE_SOURCE_ALIASES: Record<string, EvidenceSourceType> = {
  audio: 'speech',
  transcript: 'speech',
  voice: 'speech',
  visual: 'screen',
  ocr: 'screen',
  image: 'screen',
  comments: 'comment',
  inference: 'ai-inference',
  ai: 'ai-inference',
};

const VISUAL_KINDS = ['slide', 'chart', 'code', 'interface', 'object', 'scene', 'other'] as const;

/**
 * Keep rich backend fields while accepting older flat responses. The function
 * never invents exact timestamps: untimed text receives `timing_quality: none`.
 */
export function normalizeRichProcessingResult(
  base: ProcessingResult,
  payload: unknown,
  context: RichResultContext = {},
): ProcessingResult {
  const p = asRecord(payload);
  const artifact = asRecord(p.artifact);
  const readList = (...keys: string[]) => readArray(p, keys) || readArray(artifact, keys);
  const known = (
    key:
      | 'video_id'
      | 'video_title'
      | 'video_author'
      | 'video_platform'
      | 'video_published_at'
      | 'video_transcript'
      | 'transcript_source',
    ...aliases: string[]
  ) => base[key] || readString(p, key, ...aliases);

  const sourceUrl = context.sourceUrl || readString(p, 'source_url', 'video_url', 'link');
  const transcript = known('video_transcript', 'transcript', 'provided_transcript');
  const rawSegments = readList('video_segments', 'segments', 'transcript_segments', 'cues');
  const statedQuality = normalizeTimingQuality(p.timing_quality || artifact.timing_quality, 'none');
  const segments = normalizeSegments(rawSegments, transcript, sourceUrl, statedQuality);
  const timingQuality =
    TIMING_QUALITY.find((quality) =>
      segments.some((segment) => segment.timing_quality === quality),
    ) ?? statedQuality;
  const routing = [p.content_routing, p.routing, artifact.content_routing].find(isRecord);
  const contentRouting = resolveContentRoute({
    requestedType: context.requestedContentType,
    autoRoute: context.autoRoute,
    backendType:
      p.content_type ||
      p.resolved_content_type ||
      artifact.content_type ||
      routing?.type ||
      routing?.content_type,
    backendConfidence: routing?.confidence ?? p.content_type_confidence ?? p.routing_confidence,
    backendReasons: routing?.reasons ?? p.content_type_reasons ?? p.routing_reasons,
    title: known('video_title', 'title', 'name'),
    author: known('video_author', 'author', 'channel', 'creator', 'uploader'),
    transcript,
    chapters: context.chapters || p.video_chapters || p.chapters || artifact.chapters,
  });
  const provenance = normalizeProvenance(
    asRecord(artifact.provenance || p.provenance || artifact),
    context,
    sourceUrl,
    timingQuality,
    contentRouting,
  );

  return {
    ...base,
    video_id: known('video_id', 'id'),
    video_platform: known('video_platform', 'platform'),
    video_published_at: known('video_published_at', 'published_at'),
    transcript_source: known('transcript_source') || provenance.transcript_source,
    timing_quality: timingQuality,
    transcript_untimed:
      !!rawSegments?.length && segments.length > 0 && segments.every((s) => s.start === null),
    video_segments: segments,
    evidence_claims: normalizeClaims(readList('evidence_claims', 'claims'), segments),
    visual_evidence: normalizeVisualEvidence(
      readList('visual_evidence', 'visual_observations', 'keyframes'),
    ),
    content_type: contentRouting.type,
    content_routing: contentRouting,
    attention: normalizeAttention(p.attention || p.attention_assessment || artifact.attention),
    learning: normalizeLearning(p.learning || p.learning_package || artifact.learning),
    artifact: provenance,
    related_notes: normalizeRelatedNotes(p.related_notes || artifact.related_notes),
  };
}

function normalizeSegments(
  rawSegments: unknown[] | undefined,
  transcript: string,
  sourceUrl: string,
  fallbackQuality: TimingQuality,
): VideoSegment[] {
  const normalized = (rawSegments || [])
    .map((raw, index) => normalizeSegment(raw, index, sourceUrl, fallbackQuality))
    .filter((segment) => segment !== undefined);
  return normalized.length
    ? normalized.sort(compareSegments)
    : parseTranscriptSegments(transcript, sourceUrl);
}

export function parseTranscriptSegments(transcript: string, sourceUrl = ''): VideoSegment[] {
  const text = normalizeText(transcript);
  if (!text) return [];
  const cues = parseCueTranscript(text, sourceUrl);
  if (cues.length) return cues;
  const prefixed = parseTimestampPrefixedTranscript(text, sourceUrl);
  if (prefixed.length) return prefixed;
  return splitUntimedTranscript(text).map((part, index) => untimedSegment(sourceUrl, part, index));
}

export function stableSegmentId(
  sourceUrl: string,
  start: number | null,
  text: string,
  fallbackIndex = 0,
): string {
  const timing = start === null ? `untimed-${fallbackIndex}` : start.toFixed(3);
  return `vs-${stableHash(`${normalizeSource(sourceUrl)}|${timing}|${normalizeText(text)}`)}`;
}

export function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildTimestampUrl(sourceUrl: string, seconds: number | null): string | undefined {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return undefined;
  const safeSource = safeExternalHttpUrl(sourceUrl);
  if (!safeSource) return undefined;
  const url = new URL(safeSource);
  if (
    !isExactHostOrSubdomain(url.hostname, 'youtube.com') &&
    url.hostname !== 'youtu.be' &&
    !isExactHostOrSubdomain(url.hostname, 'bilibili.com')
  ) {
    return undefined;
  }
  url.searchParams.set('t', `${Math.floor(seconds)}s`);
  return url.toString();
}

export function formatTimestamp(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

function untimedSegment(sourceUrl: string, text: string, index: number): VideoSegment {
  return {
    id: stableSegmentId(sourceUrl, null, text, index),
    start: null,
    text,
    source: 'speech',
    timing_quality: 'none',
  };
}

function timedSegment(
  sourceUrl: string,
  time: { start: number; end?: number },
  text: string,
  index: number,
): VideoSegment {
  return {
    id: stableSegmentId(sourceUrl, time.start, text, index),
    ...time,
    text,
    source: 'speech',
    timing_quality: 'exact',
    timestamp_url: buildTimestampUrl(sourceUrl, time.start),
  };
}

function normalizeSegment(
  raw: unknown,
  index: number,
  sourceUrl: string,
  fallbackQuality: TimingQuality,
): VideoSegment | undefined {
  if (typeof raw === 'string') {
    const text = normalizeText(raw);
    return text ? untimedSegment(sourceUrl, text, index) : undefined;
  }
  const item = asRecord(raw);
  const text = readString(item, 'text', 'transcript', 'content', 'quote');
  if (!text) return undefined;
  const start = readNumber(item, 'start', 'start_seconds', 'startTime', 'offset');
  const id = readString(item, 'id', 'segment_id') || stableSegmentId(sourceUrl, start, text, index);
  const assumedQuality = fallbackQuality === 'none' ? 'estimated' : fallbackQuality;
  return {
    id: sanitizeId(id),
    start,
    end: readNumber(item, 'end', 'end_seconds', 'endTime'),
    text: normalizeText(text),
    speaker: readString(item, 'speaker', 'speaker_name', 'speaker_label'),
    source: normalizeEvidenceSource(item.source || item.source_type || item.kind, 'speech'),
    timing_quality: normalizeTimingQuality(
      item.timing_quality,
      start === null ? 'none' : assumedQuality,
    ),
    timestamp_url:
      safeExternalHttpUrl(readString(item, 'timestamp_url', 'timestamp_link')) ||
      buildTimestampUrl(sourceUrl, start),
    keyframe: normalizeAsset(item.keyframe || item.asset || item.image, `${id}-frame`),
    visual_text: readString(item, 'visual_text', 'ocr_text', 'screen_text'),
    confidence: normalizeRatio(item.confidence),
  };
}

function parseCueTranscript(text: string, sourceUrl: string): VideoSegment[] {
  const lines = text.split('\n');
  const result: VideoSegment[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const timing = parseTimingLine(lines[index]);
    if (!timing) continue;
    const body: string[] = [];
    index += 1;
    while (index < lines.length && !parseTimingLine(lines[index])) {
      const line = cleanCueText(lines[index]);
      if (line && !/^\d+$/.test(line) && line !== 'WEBVTT') body.push(line);
      if (!lines[index].trim() && body.length > 0) break;
      index += 1;
    }
    const content = normalizeText(body.join(' '));
    // Step back onto the line that ended this cue (the next timing line), also for an empty cue:
    // skipping it here used to swallow the cue after every empty one.
    index -= 1;
    if (!content) continue;
    result.push(timedSegment(sourceUrl, timing, content, result.length));
  }
  return dedupeRollingCues(result);
}

function parseTimestampPrefixedTranscript(text: string, sourceUrl: string): VideoSegment[] {
  const result: VideoSegment[] = [];
  // Handle pasted captions such as [00:00]first[00:02]second without line breaks.
  const expanded = text.replace(/(\[(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?\])\s*/g, '\n$1 ');
  for (const line of expanded.split('\n')) {
    const match = line.match(
      /^\s*(?:\[|\()?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)(?:\]|\))?\s+(.+)$/,
    );
    const content = normalizeText(match?.[2]);
    if (!match || !content) continue;
    const start = parseClock(match[1]);
    const previous = result[result.length - 1];
    if (previous) previous.end = start;
    result.push(timedSegment(sourceUrl, { start }, content, result.length));
  }
  return result;
}

function normalizeClaims(raw: unknown[] | undefined, segments: VideoSegment[]): EvidenceClaim[] {
  const segmentsById = new Map(segments.map((segment) => [segment.id, segment]));
  return readItems(raw, (item, index): EvidenceClaim | undefined => {
    const claim = readString(item, 'claim', 'text', 'summary', 'title');
    if (!claim) return undefined;
    const fallbackSource = normalizeEvidenceSource(item.source || item.source_type, 'ai-inference');
    const evidence: EvidenceReference[] = [];
    const cites = (id: string) => evidence.some((reference) => reference.segment_id === id);
    const cite = (segment: VideoSegment) =>
      evidence.push({
        segment_id: segment.id,
        source: segment.source,
        quote: segment.text,
        asset_id: segment.keyframe?.id,
      });
    let rejectedEvidence = false;

    for (const entry of asArray(item.evidence)) {
      const reference = normalizeEvidenceReference(entry, fallbackSource);
      if (!reference || !segmentsById.has(reference.segment_id)) {
        rejectedEvidence = true;
      } else if (
        !evidence.some(
          (other) => other.segment_id === reference.segment_id && other.source === reference.source,
        )
      ) {
        evidence.push(reference);
      }
    }
    for (const entry of readArray(item, ['segment_ids', 'evidence_segment_ids']) || []) {
      const id = String(entry || '').trim();
      const segment = id ? segmentsById.get(sanitizeId(id)) : undefined;
      if (!segment) rejectedEvidence = true;
      else if (!cites(segment.id)) cite(segment);
    }
    const start = readNumber(item, 'start', 'start_seconds', 'timestamp');
    if (start !== null) {
      const nearest = nearestSegment(segments, start);
      // A timestamp is not evidence by itself. Never bind a wildly
      // out-of-range model timestamp to whichever segment happens to be
      // closest in the transcript.
      if (nearest && !evidence.length) cite(nearest);
      else if (!nearest || !cites(nearest.id)) rejectedEvidence = true;
    }

    const id =
      readString(item, 'id', 'claim_id') ||
      `claim-${stableHash(`${claim}|${evidence.map((entry) => entry.segment_id).join('|')}|${index}`)}`;
    const statedReview =
      oneOf(item.review_state, ['supported', 'needs-review', 'inference']) ??
      (fallbackSource === 'ai-inference' ? 'inference' : 'supported');
    return {
      id: sanitizeId(id),
      claim: normalizeText(claim),
      evidence,
      start,
      end: readNumber(item, 'end', 'end_seconds'),
      confidence: normalizeRatio(item.confidence),
      review_state: rejectedEvidence ? 'needs-review' : statedReview,
    };
  });
}

function normalizeVisualEvidence(raw: unknown[] | undefined): VisualEvidence[] {
  return readItems(raw, (item, index): VisualEvidence | undefined => {
    const description = readString(item, 'description', 'text', 'caption', 'summary');
    const ocrText = readString(item, 'ocr_text', 'visual_text', 'screen_text');
    const start = readNumber(item, 'start', 'start_seconds', 'timestamp');
    if ((!description && !ocrText) || start === null) return undefined;
    const id =
      readString(item, 'id', 'evidence_id') ||
      `visual-${stableHash(`${start}|${description}|${ocrText}|${index}`)}`;
    return {
      id: sanitizeId(id),
      start,
      end: readNumber(item, 'end', 'end_seconds') ?? undefined,
      description: normalizeText(description || ocrText),
      ocr_text: ocrText || undefined,
      keyframe: normalizeAsset(item.keyframe || item.asset || item.image, `${id}-frame`),
      kind: oneOf(lowerText(item.kind || item.type), VISUAL_KINDS) ?? 'other',
      confidence: normalizeRatio(item.confidence),
    };
  });
}

function normalizeAttention(value: unknown): AttentionAssessment | undefined {
  const raw = asRecord(value);
  const action = oneOf(raw.action, ['watch', 'skim', 'skip']);
  const rationale = readString(raw, 'rationale', 'reason', 'summary');
  if (!action || !rationale) return undefined;
  return {
    action,
    score: normalizeRatio(raw.score),
    confidence: normalizeRatio(raw.confidence),
    rationale,
    context: readString(raw, 'context', 'relevance_context'),
    information_density: normalizeRatio(raw.information_density),
    originality: normalizeRatio(raw.originality),
    actionability: normalizeRatio(raw.actionability),
    vault_relevance: normalizeRatio(raw.vault_relevance),
    promotional_ratio: normalizeRatio(raw.promotional_ratio),
    estimated_useful_seconds:
      readNumber(raw, 'estimated_useful_seconds', 'useful_seconds') ?? undefined,
    evidence_segment_ids: normalizeStringArray(raw.evidence_segment_ids),
    limitations: normalizeStringArray(raw.limitations),
    must_watch: normalizeAttentionRanges(raw.must_watch),
    skippable: normalizeAttentionRanges(raw.skippable),
  };
}

function normalizeLearning(value: unknown): LearningPackage | undefined {
  const raw = asRecord(value);
  const flashcards =
    Array.isArray(raw.flashcards) &&
    readItems(raw.flashcards, (item): LearningCard | undefined => {
      const front = readString(item, 'front', 'question', 'prompt');
      const back = readString(item, 'back', 'answer');
      if (!front || !back) return undefined;
      return {
        id: `card-${stableHash(`${normalizeText(front)}|${normalizeText(back)}`)}`,
        provider_id: readString(item, 'id') || undefined,
        front,
        back,
        evidence_segment_ids: normalizeStringArray(item.evidence_segment_ids),
        tags: normalizeStringArray(item.tags),
      };
    });
  const questions =
    Array.isArray(raw.questions) &&
    readItems(raw.questions, (item): QuizQuestion | undefined => {
      const prompt = readString(item, 'prompt', 'question');
      const choices = normalizeStringArray(item.choices);
      const answer = resolveChoiceAnswer(readString(item, 'answer', 'correct_answer'), choices);
      if (!prompt || !answer) return undefined;
      return {
        id: `question-${stableHash(`${normalizeText(prompt)}|${normalizeText(answer)}`)}`,
        provider_id: readString(item, 'id') || undefined,
        prompt,
        choices,
        answer,
        explanation: readString(item, 'explanation', 'rationale'),
        evidence_segment_ids: normalizeStringArray(item.evidence_segment_ids),
        difficulty: oneOf(item.difficulty, ['easy', 'medium', 'hard']),
      };
    });
  const feynmanPrompts = normalizeStringArray(raw.feynman_prompts);
  if (!(flashcards && flashcards.length) && !(questions && questions.length) && !feynmanPrompts) {
    return undefined;
  }
  return {
    flashcards: flashcards || undefined,
    questions: questions || undefined,
    feynman_prompts: feynmanPrompts,
  };
}

/** An answer given as "B" or "2." becomes the text of that choice. */
function resolveChoiceAnswer(answer: string, choices: string[] | undefined): string {
  const label = answer.normalize('NFKC').match(/^([A-Ha-h]|[1-9])(?:[.、:：)\]\s]|$)/)?.[1];
  if (!label) return answer;
  const index = /\d/.test(label) ? Number(label) - 1 : 'ABCDEFGH'.indexOf(label.toUpperCase());
  return choices?.[index] || answer;
}

function normalizeProvenance(
  raw: JsonRecord,
  context: RichResultContext,
  sourceUrl: string,
  timingQuality: TimingQuality,
  { source, confidence, reasons, prompt_profile: profile }: ContentRoutingDecision,
): ArtifactProvenance {
  const warnings = normalizeStringArray(raw.warnings) ?? [];
  if (timingQuality === 'estimated') {
    warnings.push(
      tr(
        '部分时间点为估算值，引用前应回看原视频。',
        'Some times are estimates; check the video before quoting them.',
      ),
    );
  }
  if (timingQuality === 'none') {
    warnings.push(
      tr(
        '当前文稿没有可靠时间轴，未生成可点击证据时间点。',
        'This transcript has no reliable timing, so no clickable evidence times were made.',
      ),
    );
  }
  return {
    schema_version: VIDEO_ARTIFACT_SCHEMA_VERSION,
    artifact_id: readString(raw, 'artifact_id', 'id'),
    source_url: sourceUrl || undefined,
    source_hash: readString(raw, 'source_hash') || stableHash(normalizeSource(sourceUrl)),
    transcript_hash: readString(raw, 'transcript_hash'),
    backend: oneOf(raw.backend || context.backend, ['n8n', 'codex-worker', 'lite']),
    // A backend set up by hand can still carry the unfilled placeholder: not a model name.
    model: readString(raw, 'model').replace(/^__VS_[A-Z_]+__$/, '') || context.model,
    prompt_profile: readString(raw, 'prompt_profile') || profile.id || context.promptProfile,
    prompt_version: readString(raw, 'prompt_version') || context.promptVersion,
    processing_depth:
      oneOf(raw.processing_depth, ['quick', 'evidence', 'deep-visual']) || context.processingDepth,
    content_routing: {
      source,
      confidence,
      reasons: reasons.map((reason) => reason.message),
      prompt_profile: profile.id,
    },
    generated_at: readString(raw, 'generated_at') || new Date().toISOString(),
    transcript_source: readString(raw, 'transcript_source', 'source'),
    warnings: nonEmpty(Array.from(new Set(warnings))),
  };
}

function normalizeEvidenceReference(
  raw: unknown,
  fallbackSource: EvidenceSourceType,
): EvidenceReference | undefined {
  if (typeof raw === 'string') {
    const segmentId = raw.trim();
    return segmentId ? { segment_id: sanitizeId(segmentId), source: fallbackSource } : undefined;
  }
  const item = asRecord(raw);
  const segmentId = readString(item, 'segment_id', 'id');
  if (!segmentId) return undefined;
  return {
    segment_id: sanitizeId(segmentId),
    source: normalizeEvidenceSource(item.source || item.source_type, fallbackSource),
    quote: readString(item, 'quote', 'text'),
    asset_id: readString(item, 'asset_id', 'keyframe_id'),
  };
}

function normalizeAsset(value: unknown, fallbackId: string): MediaAssetReference | undefined {
  const raw = asRecord(value);
  const isAddress = typeof value === 'string';
  const url = safeExternalHttpUrl(isAddress ? value : readString(raw, 'url', 'source_url'));
  if (!url) return undefined;
  if (isAddress) return { id: sanitizeId(fallbackId), url };
  return {
    id: sanitizeId(readString(raw, 'id', 'asset_id') || fallbackId),
    url,
    mime_type: readString(raw, 'mime_type', 'mimeType'),
    sha256: readString(raw, 'sha256', 'hash'),
    width: readNumber(raw, 'width') ?? undefined,
    height: readNumber(raw, 'height') ?? undefined,
    bytes: readNumber(raw, 'bytes', 'size') ?? undefined,
  };
}

function normalizeRelatedNotes(raw: unknown): RelatedNoteSuggestion[] | undefined {
  return nonEmpty(
    readItems(asArray(raw), (item): RelatedNoteSuggestion | undefined => {
      const notePath = readString(item, 'note_path', 'path');
      const reason = readString(item, 'reason', 'rationale');
      if (!notePath || !reason) return undefined;
      const relation = oneOf(item.relation, ['supplements', 'repeats', 'conflicts', 'updates']);
      return {
        note_path: notePath,
        relation: relation ?? 'related',
        reason,
        confidence: normalizeRatio(item.confidence),
      };
    }),
  );
}

function normalizeAttentionRanges(raw: unknown): AttentionRange[] | undefined {
  return nonEmpty(
    readItems(asArray(raw), (item): AttentionRange | undefined => {
      const start = readNumber(item, 'start', 'start_seconds');
      const end = readNumber(item, 'end', 'end_seconds');
      const reason = readString(item, 'reason', 'rationale');
      if (start === null || end === null || end <= start || !reason) return undefined;
      return { start, end, reason };
    }),
  );
}

function parseTimingLine(line: string): { start: number; end: number } | null {
  const match = line.match(
    /((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)/,
  );
  return match && { start: parseClock(match[1]), end: parseClock(match[2]) };
}

/** Seconds of a clock the callers' patterns have already matched: "1:02:03.4" or "02:03,4". */
function parseClock(value: string): number {
  return value
    .replace(',', '.')
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0);
}

function dedupeRollingCues(segments: VideoSegment[]): VideoSegment[] {
  const result: VideoSegment[] = [];
  for (const segment of segments) {
    const previous = result[result.length - 1];
    if (
      previous?.start === segment.start &&
      previous.text.toLocaleLowerCase() === segment.text.toLocaleLowerCase()
    ) {
      const start = segment.start || 0;
      previous.end = Math.max(previous.end || start, segment.end || start);
    } else {
      result.push(segment);
    }
  }
  return result;
}

function splitUntimedTranscript(text: string): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map(normalizeText)
    .filter(Boolean);
  if (paragraphs.length > 1) return paragraphs;
  const lines = text.split('\n').map(normalizeText).filter(Boolean);
  if (lines.length > 1) return lines;
  return text
    .split(/(?<=[。！？.!?])\s+/)
    .reduce<string[]>((chunks, sentence) => {
      const current = chunks[chunks.length - 1];
      if (!current || current.length + sentence.length > 500) chunks.push(sentence);
      else chunks[chunks.length - 1] = `${current} ${sentence}`;
      return chunks;
    }, [])
    .filter(Boolean);
}

/** By time, with the untimed ones last in the order they came. */
function compareSegments(left: VideoSegment, right: VideoSegment): number {
  if (left.start === null || right.start === null) {
    return Number(left.start === null) - Number(right.start === null);
  }
  return left.start - right.start;
}

function nearestSegment(segments: VideoSegment[], seconds: number): VideoSegment | undefined {
  const MAX_ALIGNMENT_GAP_SECONDS = 5;
  let best: { segment: VideoSegment; distance: number } | undefined;
  for (const segment of segments) {
    if (segment.start === null || segment.timing_quality === 'none') continue;
    const end = Math.max(segment.start, segment.end ?? segment.start);
    const distance = Math.max(segment.start - seconds, seconds - end, 0);
    if (!best || distance < best.distance) best = { segment, distance };
  }
  return best && best.distance <= MAX_ALIGNMENT_GAP_SECONDS ? best.segment : undefined;
}

function normalizeTimingQuality(raw: unknown, fallback: TimingQuality): TimingQuality {
  return oneOf(raw, TIMING_QUALITY) ?? fallback;
}

function normalizeEvidenceSource(raw: unknown, fallback: EvidenceSourceType): EvidenceSourceType {
  const value = lowerText(raw);
  return oneOf(EVIDENCE_SOURCE_ALIASES[value] || value, EVIDENCE_SOURCES) ?? fallback;
}

/** The value when it is one of the allowed strings, otherwise undefined. */
function oneOf<const T extends string>(raw: unknown, allowed: readonly T[]): T | undefined {
  return allowed.find((value) => value === raw);
}

function lowerText(raw: unknown): string {
  return (asText(raw) ?? '').trim().toLowerCase();
}

function normalizeRatio(raw: unknown): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(1, value > 1 ? value / 100 : value));
}

function normalizeStringArray(raw: unknown): string[] | undefined {
  const values = asArray(raw).map((item) => String(item || '').trim());
  return nonEmpty(Array.from(new Set(values.filter(Boolean))));
}

function nonEmpty<T>(values: T[]): T[] | undefined {
  return values.length ? values : undefined;
}

/** Each object in the list as `read` understands it; whatever it cannot use is left out. */
function readItems<T>(
  raw: unknown[] | undefined,
  read: (item: JsonRecord, index: number) => T | undefined,
): T[] {
  return (raw || [])
    .map((item, index) => read(asRecord(item), index))
    .filter((item) => item !== undefined);
}

function readArray(source: JsonRecord, keys: string[]): unknown[] | undefined {
  return keys.map((key) => source[key]).find((value) => Array.isArray(value));
}

function readString(source: JsonRecord, ...keys: string[]): string {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function readNumber(source: JsonRecord, ...keys: string[]): number | null {
  for (const key of keys) {
    const raw = source[key];
    // Number(null), Number(''), and Number(false) are all zero. Treating those
    // placeholders as timestamps would fabricate a clickable 0:00 citation.
    if (typeof raw === 'boolean' || (typeof raw === 'string' && !raw.trim())) continue;
    const value = Number(raw ?? NaN);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function cleanCueText(value: string): string {
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(value: unknown): string {
  return (asText(value) ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function normalizeSource(value: string): string {
  return String(value || '')
    .trim()
    .replace(/#.*$/, '');
}

function sanitizeId(value: string): string {
  return (
    String(value || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || `vs-${stableHash(value)}`
  );
}
