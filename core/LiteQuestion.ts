/**
 * "Watch with a question": the person types what they want to know before the note is written,
 * and the note opens with a block that answers it.
 *
 * This is a second, separate model call after the note: the note's own prompt never sees the
 * question, so a job without one sends exactly what it sent before. The model picks three passages
 * by id and copies a few words from each; every one is checked against the real transcript cue
 * before its time is printed, so no timestamp in the block is the model's own.
 *
 * Pure apart from the chat call, which comes in as a parameter.
 */
import type { JobDraft } from './InputParser';
import type { LiteDecision } from './LiteRunner';
import type { ProcessingMode } from '../types';
import {
  type Chat,
  type ChatMessage,
  type LiteSegment,
  SINGLE_PASS_CHARS,
  clock,
} from './LiteTier';

/** The three moments the block always has, in this order (after forum t/122060's template). */
export const MOMENT_ROLES = ['answer', 'counterpoint', 'verify'] as const;
export type MomentRole = (typeof MOMENT_ROLES)[number];

/** Longest question kept; anything after is cut so the property stays one readable line. */
export const QUESTION_MAX = 200;

export interface QuestionMoment {
  role: MomentRole;
  /** The cue the quote was found in; absent when no cue holds it. */
  segment?: LiteSegment;
  /** The words as the model copied them, trimmed. */
  quote: string;
}

export interface QuestionAnswer {
  question: string;
  /** One sentence; '' when the video does not answer the question. */
  answer: string;
  moments: QuestionMoment[];
  /** What the video left open about the question. */
  unanswered: string;
  /** Set when the model call failed: the block says so instead of vanishing. */
  failed?: boolean;
}

/** A typed question as it is stored: one line, at most QUESTION_MAX characters, '' for none. */
export function cleanQuestion(value: unknown): string {
  if (typeof value !== 'string') return '';
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > QUESTION_MAX ? line.slice(0, QUESTION_MAX).trimEnd() : line;
}

/** Drafts carrying the question; a blank question leaves them as they were. */
export function withQuestion(drafts: JobDraft[], question: string): JobDraft[] {
  const clean = cleanQuestion(question);
  if (!clean) return drafts;
  return drafts.map((draft) => ({ ...draft, input: { ...draft.input, question: clean } }));
}

/**
 * Whether the side panel offers a question at all: only where a pasted transcript would run the
 * answer step, i.e. the light tier is ready and the mode writes a summary.
 */
export function questionAskable(liteReady: boolean, mode: ProcessingMode): boolean {
  return liteReady && mode === 'summary';
}

/**
 * Whether a job routed this way runs the answer step. Only the light tier writing a summary does;
 * the backend, other modes and jobs still waiting for a model would leave the question unanswered.
 */
export function answersQuestion(
  decision: LiteDecision,
  mode: ProcessingMode,
  waitsForModel = false,
): boolean {
  return decision.lite && mode === 'summary' && !waitsForModel;
}

/**
 * Takes the question off every draft that will not answer it, so no note records a question it
 * never answers. Returns how many drafts lost it.
 */
export function dropUnansweredQuestions(drafts: JobDraft[], answered: boolean[]): number {
  let dropped = 0;
  drafts.forEach((draft, index) => {
    if (answered[index] || draft.input.question === undefined) return;
    const input = { ...draft.input };
    delete input.question;
    draft.input = input;
    dropped += 1;
  });
  return dropped;
}

/**
 * Whether the typed question stays in its field after a submit: when links come back to the input
 * (they are sent again later, and the question should go with them), or when no queued item took it.
 */
export function keepsQuestionDraft(
  linksPutBack: boolean,
  unasked: number,
  queued: number,
): boolean {
  return linksPutBack || unasked >= queued;
}

/** The line under the question field when some items went without it. */
export function unaskedText(count: number, language: string): string {
  if (language === 'en') {
    return count === 1
      ? 'One item went without the question: only items with a transcript get an answer.'
      : `${count} items went without the question: only items with a transcript get an answer.`;
  }
  if (language === 'ja') {
    return `${count} 件は問いを付けずに送りました。問いに答えるのは文字起こしのあるものだけです。`;
  }
  return `有 ${count} 条没带上问题：只有带文稿的才会回答。`;
}

function stampOf(segment: LiteSegment): string {
  return segment.start === null ? '' : `[${clock(segment.start)}] `;
}

/** Words of a question for picking passages in a long transcript: Latin words and CJK pairs. */
function terms(text: string): Set<string> {
  const out = new Set<string>();
  const lower = text.toLowerCase();
  for (const word of lower.match(/[\p{L}\p{N}]{3,}/gu) || []) {
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) out.add(word);
  }
  const cjk = lower.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) || [];
  for (const run of cjk) {
    for (let i = 0; i + 1 < run.length; i += 1) out.add(run.slice(i, i + 2));
  }
  return out;
}

/**
 * The passages the question call sees. A transcript that fits goes whole. A longer one keeps the
 * passages that share most words with the question, each with its neighbours, in video order, up
 * to the same size the note's single pass allows. The text stays the transcript's own, so the
 * quotes can still be checked against it.
 */
export function passagesForQuestion(
  segments: LiteSegment[],
  question: string,
  budget = SINGLE_PASS_CHARS,
): LiteSegment[] {
  const size = (segment: LiteSegment) => segment.text.length + 20;
  if (segments.reduce((sum, segment) => sum + size(segment), 0) <= budget) return segments;
  // A passage longer than an eighth of the budget (an untimed transcript is one passage) is cut
  // into pieces that keep its id, so the choice below can take parts of it.
  const piece = Math.max(200, Math.floor(budget / 8));
  segments = segments.flatMap((segment) => {
    if (segment.text.length <= piece) return [segment];
    const parts: LiteSegment[] = [];
    for (let at = 0; at < segment.text.length; at += piece) {
      parts.push({ ...segment, text: segment.text.slice(at, at + piece) });
    }
    return parts;
  });
  const wanted = terms(question);
  const scored = segments
    .map((segment, index) => {
      let score = 0;
      for (const term of terms(segment.text)) if (wanted.has(term)) score += 1;
      return { index, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const keep = new Set<number>();
  let used = 0;
  const take = (index: number) => {
    if (index < 0 || index >= segments.length || keep.has(index)) return true;
    if (used + size(segments[index]) > budget) return false;
    keep.add(index);
    used += size(segments[index]);
    return true;
  };
  for (const { index } of scored) {
    if (!take(index)) break;
    take(index - 1);
    take(index + 1);
  }
  // Nothing in common with the question (another language, or words like "conclusion"): passages
  // spread evenly over the whole video, first and last included, up to the budget.
  if (keep.size === 0) {
    const total = segments.reduce((sum, segment) => sum + size(segment), 0);
    const stride = Math.max(1, Math.ceil(total / budget));
    take(segments.length - 1);
    for (let i = 0; i < segments.length - 1; i += stride) if (!take(i)) break;
  }
  return [...keep].sort((a, b) => a - b).map((index) => segments[index]);
}

export function questionMessages(
  question: string,
  segments: LiteSegment[],
  language: string,
): ChatMessage[] {
  const languageName =
    language === 'en' ? 'English' : language === 'ja' ? 'Japanese' : 'Simplified Chinese';
  const lines = segments.map((s) => `${stampOf(s)}(${s.id}) ${s.text}`).join('\n');
  return [
    {
      role: 'system',
      content:
        'You answer one question about a video from its transcript only. You never add facts the transcript does not contain.',
    },
    {
      role: 'user',
      content: [
        `Question: ${question}`,
        '',
        'Transcript (each line: time, segment id in parentheses, words):',
        '---',
        lines,
        '---',
        '',
        'Reply with one JSON object:',
        '{"answer":"...","moments":[{"role":"answer","id":"...","quote":"..."},{"role":"counterpoint","id":"...","quote":"..."},{"role":"verify","id":"...","quote":"..."}],"unanswered":"..."}',
        `- answer: one sentence in ${languageName} that answers the question as the video does. If the video does not answer it, write "".`,
        '- moments: exactly three, in this order. answer: the passage that best answers the question. counterpoint: an exception, a limit or a contrary point the video makes. verify: a claim worth checking again later.',
        '- id: the segment id of that passage, exactly as given. quote: 3 to 12 words copied character for character from that line, in the language of the transcript.',
        '- When the video has no passage for a role, give "id":"" and "quote":"" for it. Do not pick a passage that does not fit.',
        `- unanswered: one sentence in ${languageName} on what the video leaves open about the question, or "" if nothing.`,
      ].join('\n'),
    },
  ];
}

/** For comparing a quote with a cue: case, width, punctuation and spacing do not count. */
function plain(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * The cue that really holds `quote`. Looks at the cue the model named and its neighbours first
 * (a sentence often runs across two cues), then anywhere in the transcript. A quote too short to
 * mean anything, or found in no cue, gives undefined.
 */
export function findCue(
  quote: string,
  id: string,
  segments: LiteSegment[],
): LiteSegment | undefined {
  const needle = plain(quote);
  if (needle.length < 4) return undefined;
  const named = segments.findIndex((segment) => segment.id === id);
  const window = (from: number, to: number) => {
    const part = segments.slice(Math.max(0, from), Math.min(segments.length, to + 1));
    return plain(part.map((segment) => segment.text).join(''));
  };
  if (named >= 0) {
    if (plain(segments[named].text).includes(needle)) return segments[named];
    // Across the named cue and the next: the time is where the quote starts.
    for (const [from, to] of [
      [named, named + 1],
      [named - 1, named],
    ] as const) {
      if (from < 0 || to >= segments.length) continue;
      if (window(from, to).includes(needle)) {
        // The quote starts in `from` when the first cue alone contains some of its start.
        return plain(segments[from].text).includes(needle.slice(0, 4))
          ? segments[from]
          : segments[to];
      }
    }
  }
  return segments.find((segment) => plain(segment.text).includes(needle));
}

function strOf(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** The model's reply, checked: three moments in the fixed order, each tied to a real cue or to none. */
export function readQuestionReply(
  question: string,
  reply: Record<string, unknown>,
  segments: LiteSegment[],
): QuestionAnswer {
  const given = Array.isArray(reply.moments) ? (reply.moments as unknown[]) : [];
  const byRole = new Map<string, Record<string, unknown>>();
  given.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    // A reply without roles is read in the asked order.
    const role = strOf(record.role) || MOMENT_ROLES[index];
    if (role && !byRole.has(role)) byRole.set(role, record);
  });
  const used = new Set<string>();
  const moments = MOMENT_ROLES.map((role): QuestionMoment => {
    const record = byRole.get(role) || {};
    const quote = strOf(record.quote);
    const segment = quote ? findCue(quote, strOf(record.id), segments) : undefined;
    // The same cue twice would make two of the three moments one.
    if (segment && used.has(segment.id)) return { role, quote };
    if (segment) used.add(segment.id);
    return segment ? { role, segment, quote } : { role, quote };
  });
  return {
    question,
    answer: strOf(reply.answer),
    moments,
    unanswered: strOf(reply.unanswered),
  };
}

function parseJsonObject(text: string): Record<string, unknown> {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first < 0 || last <= first) throw new Error('no JSON in the reply');
  const value: unknown = JSON.parse(trimmed.slice(first, last + 1));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('the reply is not a JSON object');
  }
  return value as Record<string, unknown>;
}

/**
 * Asks the model and checks its reply. A malformed reply is asked once more; a second failure, or
 * a failed call, gives an answer marked failed so the note still says the question was not met.
 * Cancelling still cancels.
 */
export async function answerQuestion(
  chat: Chat,
  question: string,
  segments: LiteSegment[],
  language: string,
  signal?: AbortSignal,
): Promise<QuestionAnswer> {
  const passages = passagesForQuestion(segments, question);
  const messages = questionMessages(question, passages, language);
  const empty: QuestionAnswer = {
    question,
    answer: '',
    moments: MOMENT_ROLES.map((role) => ({ role, quote: '' })),
    unanswered: '',
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const reply = await chat(messages, true, () => undefined, signal);
      const parsed = parseJsonObject(reply);
      // A reply without the answer field is no answer at all ("{}"), not "the video does not say".
      if (typeof (parsed as { answer?: unknown } | null)?.answer !== 'string') {
        throw new Error('The reply has no answer field');
      }
      // Quotes are looked up in the whole transcript, not only the passages the call saw.
      return readQuestionReply(question, parsed, segments);
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn('[Video Summary] question block', error);
    }
  }
  return { ...empty, failed: true };
}

const LABELS = {
  zh: {
    colon: '：',
    title: '我的问题',
    answer: '答',
    none: '视频没有回答这个问题。',
    roles: { answer: '答案', counterpoint: '例外', verify: '待核' },
    missing: '没找到依据',
    open: '视频没回答',
    failed: '这次没能回答这个问题，笔记的其余部分照常写好了。',
  },
  en: {
    colon: ': ',
    title: 'My question',
    answer: 'Answer',
    none: 'The video does not answer this.',
    roles: { answer: 'Answer', counterpoint: 'Exception', verify: 'To check' },
    missing: 'no supporting passage found',
    open: 'Left open',
    failed: 'The question could not be answered this time; the rest of the note is complete.',
  },
  ja: {
    colon: '：',
    title: '私の問い',
    answer: '答え',
    none: 'この動画はこの問いに答えていません。',
    roles: { answer: '答え', counterpoint: '例外', verify: '要確認' },
    missing: '根拠が見つかりません',
    open: '動画が答えていないこと',
    failed: '今回はこの問いに答えられませんでした。ノートのほかの部分はそのまま書けています。',
  },
} as const;

/** Markdown inside one callout line: no line breaks, no callout or heading starts. */
function inline(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/^[>#]+\s*/, '');
}

/**
 * The block at the top of the note. Times are written `[mm:ss]` like the rest of the note, so the
 * note writer turns them into links to that second of the video.
 */
export function renderQuestionBlock(result: QuestionAnswer, language: string): string {
  const label = LABELS[language === 'en' || language === 'ja' ? language : 'zh'];
  const lines = [`> [!question] ${label.title}${label.colon}${inline(result.question)}`];
  if (result.failed) {
    lines.push(`> ${label.failed}`);
    return lines.join('\n');
  }
  lines.push(
    `> **${label.answer}${label.colon.trim()}** ${inline(result.answer) || label.none}`,
    '>',
  );
  for (const moment of result.moments) {
    const role = label.roles[moment.role];
    if (!moment.segment) {
      lines.push(`> - ${role} · *${label.missing}*`);
      continue;
    }
    const time = moment.segment.start === null ? '' : `[${clock(moment.segment.start)}] `;
    lines.push(`> - ${time}${role} · “${inline(moment.quote)}”`);
  }
  if (result.unanswered)
    lines.push('>', `> **${label.open}${label.colon.trim()}** ${inline(result.unanswered)}`);
  return lines.join('\n');
}
