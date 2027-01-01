import type { QuizQuestion, VideoKnowledgeArtifact, VideoSegment } from '../types';
import { buildTimestampUrl, stableHash } from './KnowledgeModel';
import { clone, type SidecarAdapter, SidecarFiles } from './SidecarFiles';
import { safeExternalHttpUrl } from '../utils/SafeExternalUrl';
import { errorMessage } from '../utils/errors';
import { isRecord, scalarText } from '../utils/json';

const LEARNING_PROGRESS_SCHEMA_VERSION = 1;
const SAFE_ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_INTERVAL_SECONDS = 180 * DAY;
const MASTERY_CORRECT_STREAK = 3;

/**
 * Seconds until an item comes back, by confidence. The scheduler is deliberately small and
 * inspectable. It is not an opaque "AI score": an incorrect answer or low confidence always
 * returns sooner, while repeated confident correct answers expand the interval by `growth`.
 */
const INTERVALS: Record<LearningConfidence, { wrong: number; right: number; growth?: number }> = {
  1: { wrong: 5 * MINUTE, right: 30 * MINUTE },
  2: { wrong: 5 * MINUTE, right: 6 * HOUR },
  3: { wrong: 15 * MINUTE, right: 1 * DAY, growth: 1.8 },
  4: { wrong: 15 * MINUTE, right: 2 * DAY, growth: 2.2 },
  5: { wrong: 15 * MINUTE, right: 4 * DAY, growth: 2.8 },
};

type LearningItemKind = 'flashcard' | 'question';
export type LearningConfidence = 1 | 2 | 3 | 4 | 5;
export type LearningReviewState = 'due' | 'scheduled' | 'mastered' | 'suspended';

interface LearningAttempt {
  id: string;
  answer: string;
  correct: boolean;
  confidence: LearningConfidence;
  attempted_at: string;
}

export interface LearningProgressItem {
  key: string;
  artifact_id: string;
  item_id: string;
  item_kind: LearningItemKind;
  attempts: LearningAttempt[];
  total_attempts: number;
  total_correct: number;
  consecutive_correct: number;
  interval_seconds: number;
  due_at: string;
  mastery: 'new' | 'learning' | 'mastered';
  suspended: boolean;
  created_at: string;
  updated_at: string;
}

export interface LearningProgressSidecar {
  schema_version: number;
  artifact_id: string;
  items: Record<string, LearningProgressItem>;
  created_at: string;
  updated_at: string;
}

interface LearningAttemptInput {
  artifact_id: string;
  item_id: string;
  item_kind: LearningItemKind;
  answer: string;
  correct: boolean;
  confidence: LearningConfidence;
  attempted_at?: string;
}

export type LearningProgressAdapter = SidecarAdapter;

export interface LearningArtifactItem {
  artifact_id: string;
  item_id: string;
  item_kind: LearningItemKind;
  prompt: string;
  answer: string;
  choices?: string[];
  explanation?: string;
  evidence_segment_ids: string[];
  tags?: string[];
  difficulty?: QuizQuestion['difficulty'];
}

export interface LearningEvidenceTarget {
  segment_id: string;
  status: 'available' | 'untimed' | 'missing';
  start: number | null;
  end?: number | null;
  text?: string;
  timing_quality?: VideoSegment['timing_quality'];
  timestamp_url?: string;
  message: string;
}

interface LearningEvidenceResolution {
  targets: LearningEvidenceTarget[];
  available: number;
  missing: number;
  message?: string;
}

class LearningProgressValidationError extends Error {
  constructor(message: string) {
    super(`Learning progress validation failed: ${message}`);
    this.name = 'LearningProgressValidationError';
  }
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new LearningProgressValidationError(message);
}

/**
 * Local, restart-safe learning state. The store writes only plugin sidecars;
 * it never changes a user's Markdown note.
 */
export class LearningProgressStore {
  private readonly files: SidecarFiles;
  private readonly now: () => Date;

  constructor(
    private readonly adapter: LearningProgressAdapter,
    rootPath: string,
    options: { now?: () => Date } = {},
  ) {
    this.files = new SidecarFiles(adapter, rootPath);
    if (!this.files.root) throw new Error('LearningProgressStore rootPath must not be empty');
    this.now = options.now || (() => new Date());
  }

  async recordAttempt(input: LearningAttemptInput): Promise<LearningProgressItem> {
    validateAttemptInput(input);
    const artifactId = normalizeArtifactId(input.artifact_id);
    return this.files.withLock(artifactId, async () => {
      const attemptedAt = normalizeIso(input.attempted_at, this.now());
      const current = (await this.getArtifactProgress(artifactId)) ?? {
        schema_version: LEARNING_PROGRESS_SCHEMA_VERSION,
        artifact_id: artifactId,
        items: {},
        created_at: attemptedAt,
        updated_at: attemptedAt,
      };
      const previous = current.items[learningItemKey(input.item_kind, input.item_id)];
      return this.saveItem(
        current,
        scheduleLearningAttempt(previous, {
          ...input,
          artifact_id: artifactId,
          attempted_at: attemptedAt,
        }),
      );
    });
  }

  async setSuspended(
    artifactId: string,
    itemKind: LearningItemKind,
    itemId: string,
    suspended: boolean,
  ): Promise<LearningProgressItem | undefined> {
    const id = normalizeArtifactId(artifactId);
    return this.files.withLock(id, async () => {
      const current = await this.getArtifactProgress(id);
      const existing = current?.items[learningItemKey(itemKind, itemId)];
      if (!current || !existing) return undefined;
      const updatedAt = this.now().toISOString();
      return this.saveItem(current, { ...existing, suspended, updated_at: updatedAt });
    });
  }

  async getArtifactProgress(artifactId: string): Promise<LearningProgressSidecar | undefined> {
    const id = normalizeArtifactId(artifactId);
    const path = this.pathFor(id);
    if (!(await this.adapter.exists(path))) return undefined;
    let raw: unknown;
    try {
      raw = JSON.parse(await this.adapter.read(path));
    } catch (error) {
      throw new LearningProgressValidationError(`invalid JSON for ${id} (${errorMessage(error)})`);
    }
    validateSidecar(raw, id);
    return raw;
  }

  private async saveItem(
    current: LearningProgressSidecar,
    item: LearningProgressItem,
  ): Promise<LearningProgressItem> {
    const next = {
      ...current,
      items: { ...current.items, [item.key]: item },
      updated_at: item.updated_at,
    };
    validateSidecar(next, current.artifact_id);
    await this.files.write(this.pathFor(current.artifact_id), next);
    return clone(item);
  }

  private pathFor(artifactId: string): string {
    return `${this.files.root}/${artifactId}.learning.json`;
  }
}

export function learningItemKey(itemKind: LearningItemKind, itemId: string): string {
  const normalized = String(itemId || '').trim();
  check(!!normalized, 'item_id must not be empty');
  check(
    itemKind === 'flashcard' || itemKind === 'question',
    `unsupported item_kind ${String(itemKind)}`,
  );
  return `${itemKind}:${normalized}`;
}

export function scheduleLearningAttempt(
  previous: LearningProgressItem | undefined,
  input: LearningAttemptInput,
): LearningProgressItem {
  validateAttemptInput(input);
  const { artifact_id: artifactId, item_kind: itemKind, correct, confidence } = input;
  const attemptedAt = normalizeIso(input.attempted_at, new Date());
  const key = learningItemKey(itemKind, input.item_id);
  check(!previous || previous.key === key, 'previous progress belongs to a different item');
  check(
    !previous || previous.artifact_id === artifactId,
    'previous progress belongs to a different artifact',
  );

  const streak = correct ? (previous?.consecutive_correct || 0) + 1 : 0;
  const interval = nextIntervalSeconds(previous?.interval_seconds || 0, correct, confidence);
  const earlier = previous?.attempts || [];
  const attempts = [
    ...earlier,
    {
      id: `attempt-${stableHash(`${key}|${attemptedAt}|${earlier.length}`)}`,
      answer: input.answer,
      correct,
      confidence,
      attempted_at: attemptedAt,
    },
  ];
  return {
    key,
    artifact_id: normalizeArtifactId(artifactId),
    item_id: input.item_id.trim(),
    item_kind: itemKind,
    attempts,
    total_attempts: attempts.length,
    total_correct: (previous?.total_correct || 0) + Number(correct),
    consecutive_correct: streak,
    interval_seconds: interval,
    due_at: new Date(Date.parse(attemptedAt) + interval * 1000).toISOString(),
    mastery: streak >= MASTERY_CORRECT_STREAK && confidence >= 3 ? 'mastered' : 'learning',
    suspended: previous?.suspended === true,
    created_at: previous?.created_at || attemptedAt,
    updated_at: attemptedAt,
  };
}

export function learningReviewState(
  item: LearningProgressItem,
  at: Date | string = new Date(),
): LearningReviewState {
  if (item.suspended) return 'suspended';
  const timestamp = new Date(at).getTime();
  check(Number.isFinite(timestamp), 'review time must be a valid date');
  if (Date.parse(item.due_at) <= timestamp) return 'due';
  return item.mastery === 'mastered' ? 'mastered' : 'scheduled';
}

export function learningItemsFromArtifact(
  artifact: VideoKnowledgeArtifact,
): LearningArtifactItem[] {
  const artifactId = normalizeArtifactId(artifact.artifact_id);
  const cards = (artifact.learning?.flashcards || []).map((card) => ({
    artifact_id: artifactId,
    item_id: card.id,
    item_kind: 'flashcard' as const,
    prompt: card.front,
    answer: card.back,
    evidence_segment_ids: uniqueStrings(card.evidence_segment_ids),
    tags: uniqueStrings(card.tags),
  }));
  const questions = (artifact.learning?.questions || []).map((question) => ({
    artifact_id: artifactId,
    item_id: question.id,
    item_kind: 'question' as const,
    prompt: question.prompt,
    answer: question.answer,
    choices: uniqueStrings(question.choices),
    explanation: question.explanation,
    evidence_segment_ids: uniqueStrings(question.evidence_segment_ids),
    difficulty: question.difficulty,
  }));
  return [...cards, ...questions].filter(
    (item) => item.item_id.trim() && item.prompt.trim() && item.answer.trim(),
  );
}

/**
 * Resolve only references that really exist in the artifact. Missing or
 * untimed evidence remains explicit; no timestamp is guessed.
 */
export function resolveLearningEvidence(
  artifact: VideoKnowledgeArtifact,
  item: Pick<LearningArtifactItem, 'evidence_segment_ids'>,
): LearningEvidenceResolution {
  const segmentById = new Map(artifact.segments.map((segment) => [segment.id, segment]));
  if (item.evidence_segment_ids.length === 0) {
    return {
      targets: [],
      available: 0,
      missing: 1,
      message: '这道题没有 evidence_segment_ids，无法回到原视频证据。',
    };
  }

  const targets = item.evidence_segment_ids.map((segmentId): LearningEvidenceTarget => {
    const segment = segmentById.get(segmentId);
    if (!segment) {
      return {
        segment_id: segmentId,
        status: 'missing',
        start: null,
        message: `证据段 ${segmentId} 已不存在，需重新生成或人工复核。`,
      };
    }
    const found = {
      segment_id: segmentId,
      start: segment.start,
      end: segment.end,
      text: segment.text,
      timing_quality: segment.timing_quality,
    };
    if (!Number.isFinite(segment.start) || segment.timing_quality === 'none') {
      return { ...found, status: 'untimed', message: '证据文本存在，但没有可靠时间点。' };
    }
    return {
      ...found,
      status: 'available',
      timestamp_url:
        safeExternalHttpUrl(segment.timestamp_url) ||
        buildTimestampUrl(artifact.source.url || '', segment.start),
      message:
        segment.timing_quality === 'estimated'
          ? '证据段存在；时间点为估算值。'
          : '证据段和时间点均可用。',
    };
  });
  const available = targets.filter((target) => target.status === 'available').length;
  const missing = targets.length - available;
  return {
    targets,
    available,
    missing,
    message: missing > 0 ? `${missing} 条证据无法直接定位，界面会明确标出。` : undefined,
  };
}

function validateSidecar(
  raw: unknown,
  expectedArtifactId: string,
): asserts raw is LearningProgressSidecar {
  check(isRecord(raw), 'sidecar must be an object');
  check(
    raw.schema_version === LEARNING_PROGRESS_SCHEMA_VERSION,
    `unsupported schema_version ${String(raw.schema_version)}`,
  );
  const artifactId = normalizeArtifactId(scalarText(raw.artifact_id));
  check(artifactId === expectedArtifactId, 'artifact_id does not match sidecar filename');
  check(isRecord(raw.items), 'items must be an object');
  check(
    isIso(raw.created_at) && isIso(raw.updated_at),
    'created_at and updated_at must be ISO dates',
  );

  for (const [key, item] of Object.entries(raw.items)) {
    const path = `items.${key}`;
    check(isRecord(item), `${path} is invalid`);
    check(item.key === key, `${path}.key must match its map key`);
    check(item.artifact_id === artifactId, `${path}.artifact_id must match sidecar`);
    check(
      learningItemKey(item.item_kind as LearningItemKind, scalarText(item.item_id)) === key,
      `${path} has an invalid identity`,
    );
    check(Array.isArray(item.attempts), `${path}.attempts must be an array`);
    const attempts = item.attempts as unknown[];
    check(item.total_attempts === attempts.length, `${path}.total_attempts is inconsistent`);
    check(
      isCount(item.total_correct) && item.total_correct <= attempts.length,
      `${path}.total_correct is invalid`,
    );
    check(isCount(item.consecutive_correct), `${path}.consecutive_correct is invalid`);
    const interval = item.interval_seconds;
    check(
      typeof interval === 'number' && interval > 0 && interval <= MAX_INTERVAL_SECONDS,
      `${path}.interval_seconds is invalid`,
    );
    check(
      isIso(item.due_at) && isIso(item.created_at) && isIso(item.updated_at),
      `${path} contains an invalid date`,
    );
    check(
      ['new', 'learning', 'mastered'].includes(String(item.mastery)),
      `${path}.mastery is invalid`,
    );
    check(typeof item.suspended === 'boolean', `${path}.suspended must be boolean`);
    attempts.forEach((attempt, index) => validateStoredAttempt(attempt, `${key}[${index}]`));
  }
}

function validateStoredAttempt(raw: unknown, name: string): void {
  const path = `attempt ${name}`;
  check(isRecord(raw), `${path} is invalid`);
  check(typeof raw.id === 'string' && !!raw.id.trim(), `${path}.id is invalid`);
  check(
    typeof raw.answer === 'string' && typeof raw.correct === 'boolean',
    `${path} answer/correct is invalid`,
  );
  check(
    isConfidence(raw.confidence) && isIso(raw.attempted_at),
    `${path} confidence/date is invalid`,
  );
}

function nextIntervalSeconds(
  previous: number,
  correct: boolean,
  confidence: LearningConfidence,
): number {
  const { wrong, right, growth } = INTERVALS[confidence];
  if (!correct) return wrong;
  if (!growth || previous < DAY) return right;
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(right, Math.round(previous * growth)));
}

function validateAttemptInput(input: LearningAttemptInput): void {
  normalizeArtifactId(input.artifact_id);
  learningItemKey(input.item_kind, input.item_id);
  check(typeof input.correct === 'boolean', 'correct must be boolean');
  check(isConfidence(input.confidence), 'confidence must be an integer from 1 to 5');
}

function normalizeArtifactId(value: string): string {
  const normalized = String(value || '').trim();
  check(SAFE_ARTIFACT_ID.test(normalized), 'artifact_id contains unsafe characters');
  return normalized;
}

function normalizeIso(value: string | undefined, fallback: Date): string {
  if (!value) return fallback.toISOString();
  check(isIso(value), 'attempted_at must be a valid ISO date');
  return new Date(value).toISOString();
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isConfidence(value: unknown): value is LearningConfidence {
  return [1, 2, 3, 4, 5].some((level) => level === value);
}

function uniqueStrings(values: readonly string[] | undefined): string[] {
  return Array.from(
    new Set((values || []).map((value) => String(value || '').trim()).filter(Boolean)),
  );
}
