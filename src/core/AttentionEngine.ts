import type {
  AttentionAssessment,
  AttentionRange,
  EvidenceClaim,
  VideoContentType,
  VideoSegment,
} from '../types';
import { asArray, asRecord, isRecord } from '../utils/json';

/**
 * The policy is exported so thresholds and weights remain inspectable and can
 * be regression-tested instead of becoming hidden product folklore.
 */
export const ATTENTION_ENGINE_POLICY = {
  formulaVersion: 'attention-v1',
  limits: {
    maxDurationSeconds: 24 * 60 * 60,
    maxSegments: 5_000,
    maxClaims: 1_000,
    maxPromotionalCues: 1_000,
    maxContextTerms: 100,
    maxSegmentCharacters: 5_000,
  },
  scoreWeights: {
    informationDensity: 0.34,
    originality: 0.24,
    actionability: 0.24,
    vaultRelevance: 0.18,
  },
  promotionalPenalty: 0.36,
  actionThresholds: {
    watch: 0.66,
    skip: 0.34,
    highPromotion: 0.65,
    highPromotionMaximumScore: 0.62,
    minimumDecisionConfidence: 0.38,
    shortVideoSeconds: 90,
    shortVideoWatchScore: 0.52,
  },
} as const;

/** A stretch of the video someone marked as promotion. */
export interface PromotionalCue {
  segment_id?: string;
  confidence?: number;
  reason?: string;
}

/**
 * Vault relevance is derived only from inspectable context evidence. The
 * engine intentionally does not accept a naked relevance score.
 */
export interface AttentionUserContext {
  query_terms?: string[];
  relevant_segment_ids?: string[];
  label?: string;
}

export interface AttentionEngineInput {
  segments?: readonly VideoSegment[];
  claims?: readonly EvidenceClaim[];
  durationSeconds?: number | null;
  repetitionRatio?: number | null;
  evidenceCoverage?: number | null;
  promotionalCues?: readonly PromotionalCue[];
  userContext?: AttentionUserContext;
  contentType?: VideoContentType;
  /** Untrusted LLM/backend output. It is used only after full core validation. */
  backendAssessment?: unknown;
}

export interface AttentionEvaluation {
  assessment: AttentionAssessment;
  diagnostics: {
    source: 'backend' | 'local-fallback';
    formula_version: string;
    duration_seconds?: number;
    repetition_ratio: number;
    evidence_coverage?: number;
    timing_coverage: number;
    backend_rejection_reasons: string[];
    limitations: string[];
  };
}

type TimedSegment = VideoSegment & { start: number; end: number };
type BoundedInput = ReturnType<typeof boundInput>;
type LocalSignals = ReturnType<typeof localSignals>;

const ACTION_PATTERNS = [
  /步骤|方法|首先|然后|接着|实践|设置|点击|安装|配置|使用|尝试|检查|需要|应该|操作|代码|示例/u,
  /\b(?:how to|step|install|configure|use|try|create|check|verify|run|build|should|must)\b/iu,
  /方法|手順|まず|次に|設定|使(?:う|い方)|確認|実行|作成|必要|してください|コード|例/u,
];

const PROMOTIONAL_PATTERNS = [
  /关注|点赞|订阅|下单|优惠|折扣|赞助|广告|购买|链接在|课程报名|扫码|私信|带货|福利/u,
  /\b(?:subscribe|sponsor(?:ed)?|discount|buy now|affiliate|promo code|sign up|limited offer)\b/iu,
  /\b(?:link in (?:the )?description|like and subscribe)\b/iu,
  /チャンネル登録|高評価|スポンサー|広告|割引|購入|概要欄|申し込|キャンペーン/u,
];

const ACTIONABILITY_PRIOR: Partial<Record<VideoContentType, number>> = {
  tutorial: 0.9,
  course: 0.7,
  review: 0.35,
};

export function evaluateAttention(input: AttentionEngineInput): AttentionEvaluation {
  const bounded = boundInput(input);
  const { limitations, durationSeconds } = bounded;
  const local = localSignals(bounded);
  const rejectionReasons: string[] = [];
  const backend = readBackend(
    input.backendAssessment,
    bounded,
    local.vaultRelevance,
    rejectionReasons,
  );
  const { informationDensity, originality, actionability, promotionalRatio } = backend ?? local;
  let confidence = local.confidence;

  if (backend) {
    limitations.push(...backend.limitations);
    const evidenceKnown = local.evidenceCoverage !== undefined;
    confidence = Math.min(backend.confidence, reliabilityCeiling(bounded, evidenceKnown, true));
    if (confidence < backend.confidence) {
      limitations.push('后端置信度高于可用证据上限，已按本地数据完整度下调。');
    }
  } else {
    limitations.push(
      input.backendAssessment === undefined
        ? '后端未返回观看价值结果，已使用本地保守回退。'
        : '后端观看价值结果缺失或未通过校验，已使用本地保守回退。',
      '本地回退只能估算视频内部的非重复性，不能验证相对互联网或知识库的外部原创性。',
    );
  }

  const weights = ATTENTION_ENGINE_POLICY.scoreWeights;
  const positiveScore = weightedAvailable([
    [weights.informationDensity, informationDensity],
    [weights.originality, originality],
    [weights.actionability, actionability],
    [weights.vaultRelevance, local.vaultRelevance],
  ]);
  const score = clamp01(
    positiveScore - ATTENTION_ENGINE_POLICY.promotionalPenalty * promotionalRatio,
  );
  const action = chooseAction(score, confidence, promotionalRatio, durationSeconds);
  if (backend?.action && backend.action !== action) {
    limitations.push('后端动作与透明阈值不一致，已按本地阈值重新判定。');
  }
  if (backend?.score !== undefined && Math.abs(backend.score - score) > 0.15) {
    limitations.push('后端综合分与透明公式偏差过大，已重新计算综合分。');
  }

  const derived = deriveRanges(bounded, local);
  if (!bounded.timed.length) {
    limitations.push('没有可靠的起止时间，未生成 must-watch 或 skippable 时间段。');
  }
  const usefulSeconds = estimateUsefulSeconds(bounded, positiveScore, promotionalRatio);
  const uniqueLimitations = uniqueNonEmpty(limitations);

  return {
    assessment: {
      action,
      score,
      confidence,
      rationale: backend?.rationale ?? localRationale(local),
      context: backend?.context,
      information_density: informationDensity,
      originality,
      actionability,
      vault_relevance: local.vaultRelevance,
      promotional_ratio: promotionalRatio,
      estimated_useful_seconds: usefulSeconds,
      evidence_segment_ids: nonEmpty(backend?.evidenceSegmentIds) ?? nonEmpty(bounded.evidenceIds),
      limitations: nonEmpty(uniqueLimitations),
      must_watch: backend?.mustWatch ?? derived.mustWatch,
      skippable: backend?.skippable ?? derived.skippable,
    },
    diagnostics: {
      source: backend ? 'backend' : 'local-fallback',
      formula_version: ATTENTION_ENGINE_POLICY.formulaVersion,
      duration_seconds: durationSeconds,
      repetition_ratio: local.repetitionRatio,
      evidence_coverage: local.evidenceCoverage,
      timing_coverage: local.timingCoverage,
      backend_rejection_reasons: rejectionReasons,
      limitations: uniqueLimitations,
    },
  };
}

export function parseDurationSeconds(value: string | number | undefined): number | undefined {
  const positive = (seconds: number) => (seconds > 0 ? seconds : undefined);
  if (typeof value === 'number') return Number.isFinite(value) ? positive(value) : undefined;
  const text = normalizeText(value);
  if (!text) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(text)) return positive(Number(text));
  const iso = text.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  const parts = iso ? iso.slice(1).map((part) => Number(part || 0)) : text.split(':').map(Number);
  if (!iso) {
    const [last, middle] = [...parts].reverse();
    if (!parts.every(finiteNonNegative) || last >= 60) return undefined;
    // "75:00" is a common way to write 1:15:00; "1:75:00" is a mistake.
    if (parts.length === 2) parts.unshift(0);
    else if (parts.length !== 3 || middle >= 60) return undefined;
  }
  const [hours, minutes, seconds] = parts;
  return positive(hours * 3600 + minutes * 60 + seconds);
}

function boundInput(input: AttentionEngineInput) {
  const limitations: string[] = [];
  const { limits } = ATTENTION_ENGINE_POLICY;
  const take = <T>(items: readonly T[] | undefined, maximum: number, message: string): T[] => {
    if ((items?.length || 0) > maximum) limitations.push(message);
    return (items || []).slice(0, maximum);
  };
  const check = <T>(raw: T | null | undefined, valid: boolean, message: string) => {
    if (raw === undefined || raw === null) return undefined;
    if (valid) return raw;
    limitations.push(message);
    return undefined;
  };
  const { maxSegments, maxClaims, maxPromotionalCues } = limits;
  const segments = take(
    input.segments,
    maxSegments,
    `片段超过 ${maxSegments} 条，仅使用前 ${maxSegments} 条。`,
  );
  const claims = take(
    input.claims,
    maxClaims,
    `主张超过 ${maxClaims} 条，仅使用前 ${maxClaims} 条。`,
  );
  const promotionalCues = take(
    input.promotionalCues,
    maxPromotionalCues,
    `推广提示超过 ${maxPromotionalCues} 条，已截断。`,
  );
  const duration = input.durationSeconds;
  const durationSeconds = check(
    duration,
    finiteNonNegative(duration) && duration > 0 && duration <= limits.maxDurationSeconds,
    '总时长无效或超出 24 小时边界，未用于评分。',
  );
  const repetitionRatio = check(
    input.repetitionRatio,
    isRatio(input.repetitionRatio),
    '外部 repetition ratio 不在 0–1 范围，已改用本地估算。',
  );
  const evidenceCoverage = check(
    input.evidenceCoverage,
    isRatio(input.evidenceCoverage),
    '外部 evidence coverage 不在 0–1 范围，已改用可核对引用估算。',
  );

  const terms = (input.userContext?.query_terms || [])
    .slice(0, limits.maxContextTerms)
    .map((term) => normalizeText(term).slice(0, 80))
    .filter((term) => term.length >= 2)
    .map(normalizeSearchText);
  const relevantIds = uniqueNonEmpty(
    (input.userContext?.relevant_segment_ids || []).slice(0, maxSegments),
  );
  const context = terms.length || relevantIds.length ? { terms, relevantIds } : undefined;
  if (!context) {
    if (input.userContext) {
      limitations.push('知识库上下文没有可核对的关键词或片段引用，未计算 vault relevance。');
    }
    limitations.push('未提供可核对的知识库上下文，未计算 vault relevance，也未用中性默认值代替。');
  }

  const ids = new Set(segments.map((segment) => segment.id));
  const supportedClaims = claims.filter(
    (claim) =>
      claim.review_state !== 'needs-review' &&
      claim.evidence.some((reference) => ids.has(reference.segment_id)),
  );
  return {
    segments,
    ids,
    timed: timedSegments(segments, durationSeconds),
    claims,
    supportedClaims,
    evidenceIds: uniqueNonEmpty(
      supportedClaims.flatMap((claim) => claim.evidence.map((reference) => reference.segment_id)),
    ).filter((id) => ids.has(id)),
    durationSeconds,
    repetitionRatio,
    evidenceCoverage,
    promotionalCues,
    context,
    contentType: input.contentType,
    limitations,
  };
}

function localSignals(input: BoundedInput) {
  const { segments, claims, supportedClaims, context, durationSeconds } = input;
  const texts = segments.map((segment) =>
    normalizeText(segment.text).slice(0, ATTENTION_ENGINE_POLICY.limits.maxSegmentCharacters),
  );
  const units = texts.map(contentUnits);
  const totalUnits = sum(units);
  const repetitionRatio = input.repetitionRatio ?? estimateRepetition(texts);
  const evidenceCoverage =
    input.evidenceCoverage ?? (claims.length ? supportedClaims.length / claims.length : undefined);
  const timingCoverage = deriveTimingCoverage(input);
  const minutes = durationSeconds ? durationSeconds / 60 : 0;

  let claimDensity: number | undefined;
  if (minutes) claimDensity = supportedClaims.length / Math.max(minutes * 1.5, 0.5);
  else if (claims.length) claimDensity = supportedClaims.length / claims.length;
  const informationDensity = clamp01(
    weightedAvailable([
      [0.45, minutes ? totalUnits / minutes / 300 : undefined],
      [0.25, claimDensity],
      [0.2, evidenceCoverage],
      [0.1, 1 - repetitionRatio],
    ]) *
      (1 - 0.35 * repetitionRatio),
  );

  const distinctClaims = new Set(claims.map((claim) => normalizeSearchText(claim.claim))).size;
  const originality = Math.min(
    0.78,
    weightedAvailable([
      [0.68, 1 - repetitionRatio],
      [
        0.32,
        claims.length
          ? (distinctClaims / claims.length) * Math.min(1, supportedClaims.length / 4)
          : undefined,
      ],
    ]),
  );

  const textWeights = units.map((count) => Math.max(1, count));
  const actionableClaims = supportedClaims.filter((claim) => matches(claim.claim, ACTION_PATTERNS));
  const actionability = weightedAvailable([
    [
      0.65,
      sum(textWeights.filter((_, index) => matches(texts[index], ACTION_PATTERNS))) /
        Math.max(1, sum(textWeights)),
    ],
    [0.2, supportedClaims.length ? actionableClaims.length / supportedClaims.length : undefined],
    [0.15, input.contentType && ACTIONABILITY_PRIOR[input.contentType]],
  ]);

  const segmentWeights = segments.map(segmentWeight);
  const shareOf = (chosen: Set<string>) =>
    segments.length
      ? clamp01(
          sum(segmentWeights.filter((_, index) => chosen.has(segments[index].id))) /
            sum(segmentWeights),
        )
      : 0;
  const contextIds = new Set(context?.relevantIds);
  const promotionalIds = new Set<string>();
  segments.forEach((segment, index) => {
    const searchable = normalizeSearchText(segment.text);
    if (context?.terms.some((term) => searchable.includes(term))) contextIds.add(segment.id);
    if (matches(texts[index], PROMOTIONAL_PATTERNS)) promotionalIds.add(segment.id);
  });
  for (const { segment_id, confidence } of input.promotionalCues) {
    const trusted = confidence === undefined || (isRatio(confidence) && confidence >= 0.35);
    if (trusted && segment_id) promotionalIds.add(segment_id);
  }

  const confidence = clamp01(
    0.25 * clamp01(totalUnits / 500) +
      0.15 * clamp01(segments.length / 8) +
      0.2 * (durationSeconds ? 1 : timingCoverage > 0 ? 0.55 : 0.15) +
      0.2 * (evidenceCoverage === undefined ? 0.2 : 0.35 + 0.65 * evidenceCoverage) +
      0.2 * timingCoverage,
  );
  return {
    informationDensity,
    originality,
    actionability,
    vaultRelevance: context && shareOf(contextIds),
    promotionalRatio: shareOf(promotionalIds),
    repetitionRatio,
    evidenceCoverage,
    confidence: Math.min(
      confidence,
      reliabilityCeiling(input, input.evidenceCoverage !== undefined, false),
    ),
    timingCoverage,
    contextIds,
    promotionalIds,
  };
}

/** The most confidence the available text, timing and evidence can carry. */
function reliabilityCeiling(input: BoundedInput, evidenceKnown: boolean, backend: boolean): number {
  const totalUnits = sum(input.segments.map((segment) => contentUnits(segment.text)));
  if (totalUnits < 20) return 0.22;
  if (!input.durationSeconds && !input.timed.length) return 0.34;
  if (totalUnits < 80) return 0.4;
  if (!input.durationSeconds) return 0.55;
  if (!input.timed.length) return backend ? 0.66 : 0.58;
  if (!evidenceKnown) return backend ? 0.78 : 0.66;
  return backend ? 0.92 : 0.78;
}

function chooseAction(
  score: number,
  confidence: number,
  promotionalRatio: number,
  durationSeconds = Infinity,
): AttentionAssessment['action'] {
  const limits = ATTENTION_ENGINE_POLICY.actionThresholds;
  if (confidence < limits.minimumDecisionConfidence) return 'skim';
  if (promotionalRatio >= limits.highPromotion && score < limits.highPromotionMaximumScore) {
    return 'skip';
  }
  const worthItsShortTime =
    durationSeconds <= limits.shortVideoSeconds &&
    score >= limits.shortVideoWatchScore &&
    promotionalRatio < 0.45;
  if (worthItsShortTime || score >= limits.watch) return 'watch';
  return score <= limits.skip ? 'skip' : 'skim';
}

function deriveRanges(
  input: BoundedInput,
  { contextIds, promotionalIds }: LocalSignals,
): { mustWatch?: AttentionRange[]; skippable?: AttentionRange[] } {
  const supportedIds = new Set(input.evidenceIds);
  const duplicateIds = duplicateSegmentIds(input.segments);
  const ranked = input.timed.map((segment) => {
    const supported = supportedIds.has(segment.id);
    const inContext = contextIds.has(segment.id);
    const isPromo = promotionalIds.has(segment.id);
    const value = clamp01(
      0.05 +
        0.3 * Number(supported) +
        0.2 * Number(matches(segment.text, ACTION_PATTERNS)) +
        0.18 * clamp01(contentUnits(segment.text) / 100) +
        0.17 * Number(inContext) +
        0.1 * Number(!isPromo),
    );
    return { segment, value, supported, inContext, isPromo };
  });
  type Ranked = (typeof ranked)[number];
  const ranges = (items: Ranked[], reasonOf: (item: Ranked) => string) =>
    nonEmpty(
      items.map((item) => ({
        start: item.segment.start,
        end: item.segment.end,
        reason: reasonOf(item),
      })),
    );

  return {
    mustWatch: ranges(
      ranked
        .filter((item) => !item.isPromo && item.value >= 0.52)
        .sort((left, right) => right.value - left.value)
        .slice(0, 5)
        .sort((left, right) => left.segment.start - right.segment.start),
      (item) => {
        if (item.supported) return '有可核对主张支持的高价值片段';
        return item.inContext ? '与提供的知识库上下文直接相关' : '信息密度或可操作性较高';
      },
    ),
    skippable: ranges(
      ranked
        .filter((item) => item.isPromo || (duplicateIds.has(item.segment.id) && !item.supported))
        .slice(0, 5),
      (item) => (item.isPromo ? '推广或行动号召占主导' : '与前文高度重复且没有独立证据主张'),
    ),
  };
}

function estimateUsefulSeconds(
  { durationSeconds, timed, limitations }: BoundedInput,
  positiveScore: number,
  promotionalRatio: number,
): number | undefined {
  if (!durationSeconds) {
    if (!timed.length) return undefined;
    limitations.push('未提供总时长，预计高价值秒数只覆盖已有可靠时间片段。');
  }
  const span = durationSeconds || sum(timed.map((segment) => segment.end - segment.start));
  const usefulFraction = clamp01(0.08 + 0.82 * positiveScore - 0.65 * promotionalRatio);
  return Math.round(span * usefulFraction);
}

/** The model's own judgement, or undefined (with the reason noted) when any core value is unusable. */
function readBackend(
  raw: unknown,
  input: BoundedInput,
  vaultRelevance: number | undefined,
  rejectionReasons: string[],
) {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    rejectionReasons.push('后端结果不是对象。');
    return undefined;
  }
  const {
    information_density: informationDensity,
    originality,
    actionability,
    promotional_ratio: promotionalRatio,
    confidence,
  } = raw;
  const rationale = readText(raw.rationale);
  if (
    !isRatio(informationDensity) ||
    !isRatio(originality) ||
    !isRatio(actionability) ||
    !isRatio(promotionalRatio) ||
    !isRatio(confidence) ||
    !rationale
  ) {
    rejectionReasons.push(
      '后端缺少 0–1 核心指标（information density、originality、actionability、promotional ratio、confidence）或 rationale。',
    );
    return undefined;
  }
  if (raw.vault_relevance !== undefined && vaultRelevance === undefined) {
    rejectionReasons.push('后端在没有可核对知识库上下文时返回了 vault relevance。');
    return undefined;
  }
  if (raw.vault_relevance !== undefined && !isRatio(raw.vault_relevance)) {
    rejectionReasons.push('后端 vault relevance 不在 0–1 范围。');
    return undefined;
  }

  const limitations = asArray(raw.limitations).map(readText).filter(Boolean).slice(0, 20);
  return {
    informationDensity,
    originality,
    actionability,
    promotionalRatio,
    confidence,
    rationale,
    context: readText(raw.context) || undefined,
    action: ['watch', 'skim', 'skip'].find((action) => action === raw.action),
    score: isRatio(raw.score) ? raw.score : undefined,
    evidenceSegmentIds: uniqueNonEmpty(asArray(raw.evidence_segment_ids).map(String)).filter((id) =>
      input.ids.has(id),
    ),
    mustWatch: readBackendRanges(raw.must_watch, input.timed, limitations),
    skippable: readBackendRanges(raw.skippable, input.timed, limitations),
    limitations,
  };
}

/** Only ranges that lie inside a real timed segment are kept. */
function readBackendRanges(
  raw: unknown,
  anchors: TimedSegment[],
  limitations: string[],
): AttentionRange[] | undefined {
  const items = asArray(raw).slice(0, 20);
  const valid = items.flatMap((item): AttentionRange[] => {
    const { start, end, reason: rawReason } = asRecord(item);
    const reason = readText(rawReason);
    return finiteNonNegative(start) &&
      finiteNonNegative(end) &&
      end > start &&
      reason &&
      anchors.some((segment) => start >= segment.start - 0.001 && end <= segment.end + 0.001)
      ? [{ start, end, reason }]
      : [];
  });
  const rejected = items.length - valid.length;
  if (rejected) limitations.push(`后端有 ${rejected} 个时间段无法锚定到真实片段，已丢弃。`);
  return nonEmpty(valid);
}

/** The share of the video (or, without a duration, of the segments) with reliable times. */
function deriveTimingCoverage({ segments, timed, durationSeconds }: BoundedInput): number {
  if (!timed.length) return 0;
  if (!durationSeconds) return timed.length / segments.length;
  const sorted = [...timed].sort((left, right) => left.start - right.start);
  let { start, end } = sorted[0];
  let total = 0;
  for (const segment of sorted) {
    if (segment.start <= end) {
      end = Math.max(end, segment.end);
    } else {
      total += end - start;
      ({ start, end } = segment);
    }
  }
  return clamp01((total + end - start) / durationSeconds);
}

function timedSegments(segments: VideoSegment[], durationSeconds = Infinity): TimedSegment[] {
  return segments
    .filter(
      (segment): segment is TimedSegment =>
        hasSpan(segment) &&
        segment.timing_quality !== 'none' &&
        segment.timing_quality !== 'estimated',
    )
    .map((segment) => ({ ...segment, end: Math.min(segment.end, durationSeconds) }))
    .filter((segment) => segment.end > segment.start);
}

function hasSpan(segment: VideoSegment): segment is TimedSegment {
  const { start, end } = segment;
  return finiteNonNegative(start) && finiteNonNegative(end) && end > start;
}

function estimateRepetition(texts: string[]): number {
  const canonical = texts.map(normalizeSearchText).filter(Boolean);
  if (!canonical.length) return 0;
  const exactRatio = 1 - new Set(canonical).size / canonical.length;
  const tokens = canonical.flatMap(
    (text) =>
      text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+/gu) || [],
  );
  if (tokens.length < 6) return clamp01(exactRatio);
  const ngrams = tokens.slice(2).map((_, index) => tokens.slice(index, index + 3).join('\u0001'));
  const ngramRepetition = 1 - new Set(ngrams).size / ngrams.length;
  return Math.max(exactRatio, clamp01((ngramRepetition - 0.08) / 0.72));
}

/** Ids of segments that repeat the text of an earlier one. */
function duplicateSegmentIds(segments: VideoSegment[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const segment of segments) {
    const canonical = normalizeSearchText(segment.text);
    if (seen.has(canonical)) duplicates.add(segment.id);
    else if (canonical) seen.add(canonical);
  }
  return duplicates;
}

function localRationale(signals: LocalSignals): string {
  const parts: string[] = [];
  if (signals.informationDensity >= 0.68) parts.push('信息密度较高');
  else if (signals.informationDensity <= 0.35) parts.push('信息密度有限');
  if (signals.actionability >= 0.58) parts.push('可直接执行的内容较多');
  if (signals.promotionalRatio >= 0.5) parts.push('推广内容占比较高');
  if (signals.repetitionRatio >= 0.45) parts.push('重复度较高');
  if ((signals.vaultRelevance ?? 0) >= 0.5) parts.push('与提供的知识库上下文相关');
  return `${parts.join('，') || '现有证据呈现中等观看价值'}；这是透明规则的保守估算。`;
}

/** The weighted mean of the values that are known. */
function weightedAvailable(values: Array<[number, number | undefined]>): number {
  const known = values.filter((item): item is [number, number] => item[1] !== undefined);
  const totalWeight = sum(known.map(([weight]) => weight));
  return totalWeight
    ? clamp01(sum(known.map(([weight, value]) => weight * clamp01(value))) / totalWeight)
    : 0;
}

function segmentWeight(segment: VideoSegment): number {
  const units = contentUnits(segment.text);
  return hasSpan(segment) ? Math.max(units, (segment.end - segment.start) * 4) : Math.max(1, units);
}

/** Reading effort: one per Chinese or Japanese character, two per other word. */
function contentUnits(text: string): number {
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const words = text.match(/[\p{L}\p{N}]+/gu) || [];
  const cjkCharacters = text.match(cjk) || [];
  return words.filter((word) => word.search(cjk) < 0).length * 2 + cjkCharacters.length;
}

function matches(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function normalizeText(value: string | undefined): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSearchText(value: string): string {
  return normalizeText(value).toLocaleLowerCase();
}

/** Text from the model on one line; anything that is not a string is empty. */
function readText(value: unknown): string {
  return typeof value === 'string' ? normalizeText(value) : '';
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isRatio(value: unknown): value is number {
  return finiteNonNegative(value) && value <= 1;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function nonEmpty<T>(values: T[] | undefined): T[] | undefined {
  return values?.length ? values : undefined;
}

function uniqueNonEmpty(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => normalizeText(value)).filter(Boolean)));
}
