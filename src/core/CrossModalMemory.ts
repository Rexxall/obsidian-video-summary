import type {
  EvidenceClaim,
  MediaAssetReference,
  RelatedNoteSuggestion,
  VideoKnowledgeArtifact,
} from '../types';
import type { ArtifactStore } from './ArtifactStore';
import {
  adjacentPairs,
  cjkRuns,
  claimSimilarity,
  type ClaimLabRelation,
  cleanText,
  compareResolvedClaims,
  normalizeComparable,
  resolveArtifactClaim,
  roundScore,
  timestampUrl,
} from './ClaimLab';

const CROSS_MODAL_MEMORY_LIMITS = Object.freeze({
  artifacts: 2_000,
  recordsPerArtifact: 600,
  textCharactersPerRecord: 4_000,
  searchResults: 100,
});

type MemoryEvidenceType =
  | 'title'
  | 'transcript'
  | 'visual-text'
  | 'visual-evidence'
  | 'ocr'
  | 'claim';

/**
 * How much a hit of each kind counts, and how many records of it an artifact always keeps.
 * The quotas add up to recordsPerArtifact.
 */
const EVIDENCE_TYPES: Record<MemoryEvidenceType, { weight: number; quota: number }> = {
  title: { weight: 1, quota: 1 },
  transcript: { weight: 0.82, quota: 350 },
  'visual-text': { weight: 0.88, quota: 80 },
  'visual-evidence': { weight: 0.92, quota: 60 },
  ocr: { weight: 0.9, quota: 60 },
  claim: { weight: 0.96, quota: 49 },
};

export interface MemorySearchFilters {
  author?: string;
  platform?: string;
  date_from?: string;
  date_to?: string;
  date_field?: 'generated' | 'updated' | 'either';
  content_type?: VideoKnowledgeArtifact['content_type'];
  course_id?: string;
  artifact_id?: string;
}

export interface TextHighlightRange {
  start: number;
  end: number;
}

interface MemoryScoreComponent {
  name: 'phrase' | 'coverage' | 'field' | 'timestamp' | 'frequency';
  value: number;
  explanation: string;
}

export interface MemorySearchResult {
  record_id: string;
  artifact_id: string;
  title: string;
  author?: string;
  platform?: string;
  content_type?: VideoKnowledgeArtifact['content_type'];
  course_ids: string[];
  source_url?: string;
  note_path?: string;
  timestamp: number | null;
  timestamp_url?: string;
  evidence_type: MemoryEvidenceType;
  evidence_id?: string;
  /** Present for claim records so inference is never displayed as verified evidence. */
  claim_review_state?: EvidenceClaim['review_state'];
  /** Artifact-recorded root required before a local keyframe may be rendered. */
  media_asset_root?: string;
  keyframe?: MediaAssetReference;
  text: string;
  snippet: string;
  highlights: TextHighlightRange[];
  score: number;
  score_explanation: MemoryScoreComponent[];
  generated_at: string;
  updated_at: string;
  /**
   * Every note that holds this same piece of evidence, with the record it came from. Two notes
   * of one video (a re-run written into a copy) each keep a record; the search shows one result.
   */
  notes: Array<{ artifact_id: string; note_path?: string }>;
}

interface MemoryRecord extends Omit<
  MemorySearchResult,
  'snippet' | 'highlights' | 'score' | 'score_explanation' | 'notes'
> {
  normalized_text: string;
  tokens: Set<string>;
}

type SuggestedArtifactRelation = 'supplement' | 'repeat' | 'conflict' | 'update' | 'related';

export interface ArtifactRelationSuggestion {
  source_artifact_id: string;
  target_artifact_id: string;
  target_title: string;
  target_note_path: string;
  /** Creation time of the target's note file. */
  target_note_created?: number;
  relation: SuggestedArtifactRelation;
  reason: string;
  confidence: number;
  evidence_pairs: Array<{
    source_claim_id: string;
    target_claim_id: string;
    relation: ClaimLabRelation;
    similarity: number;
  }>;
}

/**
 * A bounded in-memory index rebuilt from ArtifactStore sidecars on startup.
 * It has no network dependency and no opaque vector score: every result exposes
 * the exact phrase/coverage/field/frequency contributions used to rank it.
 */
export class CrossModalMemoryIndex {
  private records: MemoryRecord[] = [];
  private artifacts = new Map<string, VideoKnowledgeArtifact>();

  rebuild(inputArtifacts: readonly VideoKnowledgeArtifact[]): void {
    const artifacts = dedupeArtifacts(inputArtifacts).slice(0, CROSS_MODAL_MEMORY_LIMITS.artifacts);
    this.artifacts = new Map(artifacts.map((artifact) => [artifact.artifact_id, artifact]));
    this.records = artifacts.flatMap(recordsForArtifact);
  }

  /** Make a newly persisted artifact searchable immediately, without restart. */
  upsert(artifact: VideoKnowledgeArtifact): void {
    const existing = Array.from(this.artifacts.values()).filter(
      (item) => item.artifact_id !== artifact.artifact_id,
    );
    this.rebuild([artifact, ...existing]);
  }

  search(
    query: string,
    options: { filters?: MemorySearchFilters; limit?: number } = {},
  ): MemorySearchResult[] {
    const normalizedQuery = normalizeComparable(query);
    const queryTokens = searchTokens(normalizedQuery);
    if (queryTokens.size === 0) return [];
    const filters = options.filters || {};
    const limit = clamp(options.limit ?? 30, 1, CROSS_MODAL_MEMORY_LIMITS.searchResults);

    return this.records
      .filter((record) => matchesFilters(record, filters))
      .map((record) => scoreRecord(record, normalizedQuery, queryTokens))
      .filter((result) => result !== undefined)
      .sort(
        (left, right) =>
          right.score - left.score ||
          right.generated_at.localeCompare(left.generated_at) ||
          left.record_id.localeCompare(right.record_id),
      )
      .filter(mergeSameVideo(this.artifacts))
      .slice(0, limit);
  }

  getArtifact(artifactId: string): VideoKnowledgeArtifact | undefined {
    return this.artifacts.get(artifactId);
  }

  getRecordCount(): number {
    return this.records.length;
  }
}

/**
 * Suggest a relationship between two artifacts without mutating either one.
 * The caller must explicitly pass the suggestion through
 * applyReviewedRelationSuggestion(..., true) before it can be persisted.
 */
export function suggestArtifactRelation(
  source: VideoKnowledgeArtifact,
  target: VideoKnowledgeArtifact,
): ArtifactRelationSuggestion {
  if (source.artifact_id === target.artifact_id) {
    throw new Error('Cannot suggest a relation from an artifact to itself');
  }
  const supportedClaims = (artifact: VideoKnowledgeArtifact) =>
    artifact.claims
      .map((claim) => resolveArtifactClaim(artifact, claim))
      .filter((claim) => claim.evidence_state === 'supported');
  const targetClaims = supportedClaims(target);
  const pairs = supportedClaims(source)
    .flatMap((left) =>
      targetClaims.map((right) => {
        const { relation, similarity } = compareResolvedClaims(left, right, source, target);
        return {
          source_claim_id: left.claim.id,
          target_claim_id: right.claim.id,
          relation,
          similarity,
        };
      }),
    )
    .sort(
      (left, right) =>
        relationPriority(right.relation) - relationPriority(left.relation) ||
        right.similarity - left.similarity ||
        left.source_claim_id.localeCompare(right.source_claim_id),
    )
    .slice(0, 12);

  const pairsOf = (relation: ClaimLabRelation) =>
    pairs.filter((pair) => pair.relation === relation);
  const conflicts = pairsOf('conflict');
  const updates = pairsOf('update');
  const agreements = pairsOf('agreement').filter((pair) => pair.similarity >= 0.52);
  const overlaps = pairs.filter((pair) => pair.similarity >= 0.22);
  const averageSimilarity = (chosen: typeof pairs, floor: number) =>
    chosen.reduce((sum, pair) => sum + Math.max(floor, pair.similarity), 0) / chosen.length;
  let relation: SuggestedArtifactRelation;
  let reason: string;
  let confidence: number;

  if (conflicts.length > 0) {
    relation = 'conflict';
    confidence = averageSimilarity(conflicts, 0.55);
    reason = `${conflicts.length} 组主张均有真实证据段，并包含明确反向表述；仅作为待确认冲突建议。`;
  } else if (updates.length > 0) {
    relation = 'update';
    confidence = averageSimilarity(updates, 0.52);
    reason = `${updates.length} 组有证据主张涉及同一主题，较新的表述包含明确更新线索。`;
  } else if (agreements.length >= 2) {
    relation = 'repeat';
    confidence = averageSimilarity(agreements, 0);
    reason = `${agreements.length} 组有证据主张高度重合，可能是重复讲解。`;
  } else if (overlaps.length > 0) {
    relation = 'supplement';
    confidence = averageSimilarity(overlaps, 0.35);
    reason = `${overlaps.length} 组有证据主张主题相关但不足以判定重复，可能相互补充。`;
  } else {
    const metadataSimilarity = claimSimilarity(
      `${source.title || ''} ${source.content_type || ''}`,
      `${target.title || ''} ${target.content_type || ''}`,
    );
    relation = 'related';
    confidence = Math.max(0.2, metadataSimilarity * 0.6);
    reason = '未找到足够强的有证据主张关系；仅依据标题或内容类型给出低置信度相关建议。';
  }

  return {
    source_artifact_id: source.artifact_id,
    target_artifact_id: target.artifact_id,
    target_title: target.title || target.artifact_id,
    target_note_path: target.source.note_path || `artifact://${target.artifact_id}`,
    target_note_created: target.source.note_created,
    relation,
    reason,
    confidence: roundScore(confidence),
    evidence_pairs: pairs,
  };
}

/**
 * Explicit review gate. `confirmed=false` performs no write; `confirmed=true`
 * atomically updates related_notes through ArtifactStore.
 */
export async function applyReviewedRelationSuggestion(
  store: Pick<ArtifactStore, 'load' | 'updateRelatedNotes'>,
  suggestion: ArtifactRelationSuggestion,
  confirmed: boolean,
): Promise<{
  persisted: boolean;
  artifact: VideoKnowledgeArtifact;
  suggestion: ArtifactRelationSuggestion;
}> {
  const id = suggestion.source_artifact_id;
  if (!confirmed) return { persisted: false, artifact: await store.load(id), suggestion };
  const relatedNote: RelatedNoteSuggestion = {
    note_path: suggestion.target_note_path,
    note_created: suggestion.target_note_created,
    relation: STORED_RELATIONS[suggestion.relation],
    reason: suggestion.reason,
    confidence: suggestion.confidence,
  };
  const artifact = await store.updateRelatedNotes(id, (current) => [
    ...current.filter((item) => item.note_path !== relatedNote.note_path),
    relatedNote,
  ]);
  return { persisted: true, artifact, suggestion };
}

const STORED_RELATIONS: Record<SuggestedArtifactRelation, RelatedNoteSuggestion['relation']> = {
  supplement: 'supplements',
  repeat: 'repeats',
  conflict: 'conflicts',
  update: 'updates',
  related: 'related',
};

function recordsForArtifact(artifact: VideoKnowledgeArtifact): MemoryRecord[] {
  const output: MemoryRecord[] = [];
  const push = (
    type: MemoryEvidenceType,
    id: string | undefined,
    text: string | undefined,
    place?: { start: number | null; timestamp_url?: string; keyframe?: MediaAssetReference },
    claimReviewState?: EvidenceClaim['review_state'],
  ) => {
    const boundedText = cleanText(text).slice(0, CROSS_MODAL_MEMORY_LIMITS.textCharactersPerRecord);
    if (!boundedText) return;
    const normalizedText = normalizeComparable(boundedText);
    const timestamp = place?.start ?? null;
    output.push({
      record_id: `${artifact.artifact_id}:${type}:${id || output.length}`,
      artifact_id: artifact.artifact_id,
      title: cleanText(artifact.title) || artifact.artifact_id,
      author: cleanText(artifact.author) || undefined,
      platform: cleanText(artifact.platform) || undefined,
      content_type: artifact.content_type,
      course_ids: [...artifact.course_ids],
      source_url: artifact.source.url,
      note_path: artifact.source.note_path,
      timestamp,
      timestamp_url: place?.timestamp_url || timestampUrl(artifact.source.url, timestamp),
      evidence_type: type,
      evidence_id: id,
      claim_review_state: claimReviewState,
      media_asset_root: artifact.provenance.media_asset_root,
      keyframe: place?.keyframe,
      text: boundedText,
      normalized_text: normalizedText,
      tokens: searchTokens(normalizedText),
      generated_at: artifact.provenance.generated_at || artifact.created_at,
      updated_at: artifact.updated_at,
    });
  };

  push('title', undefined, artifact.title);
  artifact.segments.forEach((segment) => {
    push('transcript', segment.id, segment.text, segment);
    push('visual-text', segment.id, segment.visual_text, segment);
  });
  if (artifact.segments.length === 0) {
    push('transcript', 'untimed-transcript', artifact.transcript);
  }
  artifact.visual_evidence.forEach((visual) => {
    push('visual-evidence', visual.id, visual.description, visual);
    push('ocr', visual.id, visual.ocr_text, visual);
  });
  const segments = new Map(artifact.segments.map((segment) => [segment.id, segment]));
  artifact.claims.forEach((claim) => {
    const evidenceSegment = claim.evidence
      .map((reference) => segments.get(reference.segment_id))
      .find((segment) => segment !== undefined);
    push('claim', claim.id, claim.claim, evidenceSegment, claim.review_state);
  });
  return balancedRecordSample(output);
}

/**
 * Reserve space for every modality before allowing long transcripts to fill
 * the remaining budget. This keeps late OCR/visual/claim evidence searchable
 * even for 500+ segment lectures.
 */
function balancedRecordSample(records: MemoryRecord[]): MemoryRecord[] {
  const limit = CROSS_MODAL_MEMORY_LIMITS.recordsPerArtifact;
  if (records.length <= limit) return records;
  const selected = new Set<string>();
  for (const [type, { quota }] of Object.entries(EVIDENCE_TYPES)) {
    records
      .filter((record) => record.evidence_type === type)
      .slice(0, quota)
      .forEach((record) => selected.add(record.record_id));
  }
  for (const record of records) {
    if (selected.size >= limit) break;
    selected.add(record.record_id);
  }
  return records.filter((record) => selected.has(record.record_id)).slice(0, limit);
}

function scoreRecord(
  record: MemoryRecord,
  normalizedQuery: string,
  queryTokens: Set<string>,
): MemorySearchResult | undefined {
  const { normalized_text: searchable, tokens, ...shown } = record;
  const found = [...queryTokens].filter((token) => tokens.has(token) || searchable.includes(token));
  const phraseMatch = searchable.includes(normalizedQuery);
  if (!phraseMatch && !found.length) return undefined;
  const frequency = found.reduce(
    (total, token) => total + positionsOf(searchable, token, 20).length,
    0,
  );

  const fieldWeight = EVIDENCE_TYPES[record.evidence_type].weight;
  const components: MemoryScoreComponent[] = [];
  if (phraseMatch) {
    components.push({
      name: 'phrase',
      value: 2.2,
      explanation: '包含完整查询短语 +2.20',
    });
  }
  components.push({
    name: 'coverage',
    value: roundScore((found.length / queryTokens.size) * 1.5),
    explanation: `命中 ${found.length}/${queryTokens.size} 个查询词`,
  });
  components.push({
    name: 'field',
    value: fieldWeight,
    explanation: `${record.evidence_type} 字段权重 ${fieldWeight.toFixed(2)}`,
  });
  if (record.timestamp !== null) {
    components.push({
      name: 'timestamp',
      value: 0.15,
      explanation: '可定位到真实时间段 +0.15',
    });
  }
  if (frequency > 0) {
    components.push({
      name: 'frequency',
      value: roundScore(Math.min(0.4, frequency * 0.08)),
      explanation: `查询词共出现 ${frequency} 次`,
    });
  }
  const score = components.reduce((sum, component) => sum + component.value, 0);
  const snippet = makeSnippet(record.text, normalizedQuery, queryTokens);
  return {
    ...shown,
    course_ids: [...record.course_ids],
    snippet,
    highlights: highlightRanges(snippet, normalizedQuery, queryTokens),
    score: Math.round(score * 1000) / 1000,
    score_explanation: components,
    notes: [{ artifact_id: record.artifact_id, note_path: record.note_path }],
  };
}

function matchesFilters(record: MemoryRecord, filters: MemorySearchFilters): boolean {
  if (
    (filters.artifact_id && record.artifact_id !== filters.artifact_id) ||
    (filters.author &&
      !normalizeComparable(record.author || '').includes(normalizeComparable(filters.author))) ||
    (filters.platform &&
      normalizeComparable(record.platform || '') !== normalizeComparable(filters.platform)) ||
    (filters.content_type && record.content_type !== filters.content_type) ||
    (filters.course_id && !record.course_ids.includes(filters.course_id))
  ) {
    return false;
  }

  const from = dateBoundary(filters.date_from, '00:00:00.000');
  const to = dateBoundary(filters.date_to, '23:59:59.999');
  if (from === undefined && to === undefined) return true;
  const dates: string[] = [];
  if (filters.date_field !== 'updated') dates.push(record.generated_at);
  if (filters.date_field !== 'generated') dates.push(record.updated_at);
  return dates
    .map((date) => Date.parse(date))
    .some((date) => date >= (from ?? -Infinity) && date <= (to ?? Infinity));
}

function makeSnippet(text: string, normalizedQuery: string, queryTokens: Set<string>): string {
  const normalizedText = normalizeComparable(text);
  const matchIndex = [normalizedQuery, ...queryTokens]
    .map((needle) => normalizedText.indexOf(needle))
    .find((index) => index >= 0);
  if (text.length <= 360 || matchIndex === undefined) return text;
  const start = Math.max(0, matchIndex - 120);
  const end = Math.min(text.length, start + 360);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function highlightRanges(
  text: string,
  normalizedQuery: string,
  queryTokens: Set<string>,
): TextHighlightRange[] {
  // Matches are found in the normalized text (punctuation dropped, spaces folded), so each
  // normalized character remembers where it came from; the ranges point into the text shown.
  const { normalized, origin } = normalizeWithOrigin(text);
  const toText = (start: number, end: number): TextHighlightRange => {
    const last = origin[end - 1];
    return { start: origin[start], end: last + ((text.codePointAt(last) ?? 0) > 0xffff ? 2 : 1) };
  };
  const needles = normalized.includes(normalizedQuery)
    ? [normalizedQuery]
    : Array.from(queryTokens).sort((left, right) => right.length - left.length);
  const ranges: TextHighlightRange[] = [];
  for (const needle of needles) {
    for (const index of positionsOf(normalized, needle, 24 - ranges.length)) {
      ranges.push(toText(index, index + needle.length));
    }
  }
  return mergeRanges(ranges.sort((left, right) => left.start - right.start));
}

/** normalizeComparable, character by character, with each output character's place in the input. */
function normalizeWithOrigin(text: string): { normalized: string; origin: number[] } {
  let normalized = '';
  const origin: number[] = [];
  let offset = 0;
  for (const char of text) {
    const folded = char
      .normalize('NFKC')
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
      .replace(/\s+/g, ' ');
    for (const out of folded) {
      if (out === ' ' && (normalized === '' || normalized.endsWith(' '))) continue;
      normalized += out;
      origin.push(offset);
    }
    offset += char.length;
  }
  while (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    origin.pop();
  }
  return { normalized, origin };
}

function mergeRanges(ranges: readonly TextHighlightRange[]): TextHighlightRange[] {
  const output: TextHighlightRange[] = [];
  ranges.forEach((range) => {
    const previous = output[output.length - 1];
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      output.push(range);
    }
  });
  return output;
}

function relationPriority(relation: string): number {
  if (relation === 'conflict') return 4;
  if (relation === 'update') return 3;
  if (relation === 'agreement') return 2;
  return 1;
}

function dedupeArtifacts(artifacts: readonly VideoKnowledgeArtifact[]): VideoKnowledgeArtifact[] {
  const seen = new Set<string>();
  return [...artifacts]
    .sort(
      (left, right) =>
        right.updated_at.localeCompare(left.updated_at) ||
        left.artifact_id.localeCompare(right.artifact_id),
    )
    .filter(({ artifact_id: id }) => !seen.has(id) && seen.add(id));
}

/** Latin words, short Chinese or Japanese runs whole, longer ones as pairs of characters. */
function searchTokens(normalized: string): Set<string> {
  const latin = normalized.match(/[a-z0-9][a-z0-9_-]*/g) || [];
  const cjk = cjkRuns(normalized).flatMap((run) =>
    run.length <= 3 ? run.join('') : adjacentPairs(run),
  );
  return new Set([...latin.filter((token) => token.length >= 2), ...cjk]);
}

/** A day alone means its start or its end; an unreadable date is no limit. */
function dateBoundary(value: string | undefined, timeOfDay: string): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${timeOfDay}Z` : value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Where the needle starts, without overlaps, at most `limit` places. */
function positionsOf(haystack: string, needle: string, limit: number): number[] {
  const positions: number[] = [];
  let index = haystack.indexOf(needle);
  while (index >= 0 && positions.length < limit) {
    positions.push(index);
    index = haystack.indexOf(needle, index + needle.length);
  }
  return positions;
}

function clamp(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) return minimum;
  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}

/**
 * Keep the first (best ranked) result of each piece of evidence that several notes of the same
 * video hold, and list all of those notes on it. Results are already sorted best first. The key
 * keeps the evidence word for word (only spacing is folded): search folds away symbols such as
 * < and >, and two lines that differ only there are different evidence.
 */
function mergeSameVideo(
  artifacts: Map<string, VideoKnowledgeArtifact>,
): (result: MemorySearchResult) => boolean {
  const kept = new Map<string, MemorySearchResult>();
  return (result) => {
    const video = artifacts.get(result.artifact_id)?.source.source_hash;
    if (!video) return true;
    const key = [
      video,
      result.evidence_type,
      result.timestamp ?? '',
      result.text.replace(/\s+/g, ' ').trim(),
    ].join('\u0000');
    const first = kept.get(key);
    if (!first) {
      kept.set(key, result);
      return true;
    }
    for (const note of result.notes) {
      if (!first.notes.some((known) => known.artifact_id === note.artifact_id))
        first.notes.push(note);
    }
    return false;
  };
}
