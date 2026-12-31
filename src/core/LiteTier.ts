import { fixedTemperature } from '../vendor/rex-ai-kit/index';
/**
 * The light tier: a transcript becomes a note by calling the person's own
 * model directly, with no backend. Same prompt (v5) and the same
 * JSON fields as the backend, so notes look alike whichever tier made them.
 *
 * Everything here is pure or takes the chat call as a parameter, so tests run
 * on recorded replies.
 */
import { NOTE_SYSTEM_MESSAGE, buildNotePrompt } from '../../tools/note-prompt.mjs';

/** One passage of the transcript with a stable id the model can cite. */
export interface LiteSegment {
  id: string;
  /** null for a pasted transcript without times. */
  start: number | null;
  end: number | null;
  text: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * One chat call to the person's model. onText gets the reply so far and how much the model
 * has thought before it (0 when the service does not say). jsonMode asks for a JSON object
 * where the service supports it.
 */
export type Chat = (
  messages: ChatMessage[],
  jsonMode: boolean,
  onText: (full: string, reasoning: number) => void,
  signal?: AbortSignal,
) => Promise<string>;

/** Above this many characters of transcript the text is condensed first (see below). */
export const SINGLE_PASS_CHARS = 80_000;
/** Size of each part when condensing. */
export const CHUNK_CHARS = 40_000;

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

type Passage = Pick<LiteSegment, 'start' | 'text'>;

function stamp(segment: Passage): string {
  return segment.start === null ? '' : `[${clock(segment.start)}] `;
}

/** The transcript as the note shows it: one `[mm:ss] text` line per passage. */
export function transcriptText(segments: Passage[]): string {
  return segments.map((segment) => `${stamp(segment)}${segment.text}`).join('\n');
}

/**
 * The transcript for the note: tidied into passages when that keeps every word, otherwise as given.
 * Lines without a time of their own, among lines with one, belong to no passage.
 */
export function readableTranscript(given: string, segments: Passage[]): string {
  const tidy = transcriptText(segments);
  if (!tidy) return given.trim();
  // Subtitle files: their cue numbers and time ranges are not words.
  if (given.includes('-->')) return tidy;
  const words = (text: string) =>
    text.replace(/\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  return words(given) === words(tidy) ? tidy : given.trim();
}

function promptLength(segments: LiteSegment[]): number {
  return segments.reduce((sum, segment) => sum + segment.text.length + 20, 0);
}

/** Splits passages into parts of at most `size` characters, never inside a passage. */
export function chunkSegments(segments: LiteSegment[], size = CHUNK_CHARS): LiteSegment[][] {
  const parts: LiteSegment[][] = [];
  let current: LiteSegment[] = [];
  let length = 0;
  for (const segment of segments) {
    const add = segment.text.length + 20;
    if (current.length && length + add > size) {
      parts.push(current);
      current = [];
      length = 0;
    }
    current.push(segment);
    length += add;
  }
  if (current.length) parts.push(current);
  return parts;
}

export interface NoteRequest {
  segments: LiteSegment[];
  title?: string;
  author?: string;
  language: string;
  metadata: Record<string, unknown>;
  retryCount?: number;
  parseError?: string;
}

export function noteMessages(request: NoteRequest): ChatMessage[] {
  return [
    { role: 'system', content: NOTE_SYSTEM_MESSAGE },
    {
      role: 'user',
      content: buildNotePrompt({
        segments: request.segments,
        transcript: transcriptText(request.segments),
        title: request.title,
        author: request.author,
        language: request.language,
        metadata: request.metadata,
        retryCount: request.retryCount,
        parseError: request.parseError,
      }),
    },
  ];
}

/**
 * For one part of a very long transcript: the passages worth keeping, each still
 * carrying its time and id, so the final note can cite the real transcript.
 */
export function condenseMessages(part: LiteSegment[], index: number, total: number): ChatMessage[] {
  const lines = part.map((s) => `${stamp(s)}(${s.id}) ${s.text}`).join('\n');
  return [
    {
      role: 'system',
      content:
        'You shorten part of a long video transcript so a later step can write one note from all parts. Keep facts, names, numbers, steps and conclusions; drop filler and repetition.',
    },
    {
      role: 'user',
      content: [
        `Part ${index + 1} of ${total}. Each line: time, segment id in parentheses, words.`,
        '---',
        lines,
        '---',
        'Reply with plain lines, about a fifth of the length above, in the language of the transcript.',
        'Each line: the time and the id of the passage it comes from, exactly as given, then the point. Example: [12:34] (seg-0042) The speaker compares A and B and prefers B because it is cheaper.',
      ].join('\n'),
    },
  ];
}

/** Reads condensed lines back into passages; lines without a known id are skipped. */
export function parseCondensed(text: string, known: Map<string, LiteSegment>): LiteSegment[] {
  const out: LiteSegment[] = [];
  for (const line of text.split('\n')) {
    const match = line.match(/\(([A-Za-z0-9_-]{4,})\)\s*(.+)$/);
    if (!match) continue;
    const source = known.get(match[1]);
    const point = match[2].trim();
    if (source && point) out.push({ ...source, text: point });
  }
  return out;
}

/**
 * OpenAI reasoning models (o-series, gpt-5 and later) and Claude 5 and later, which reject
 * `temperature`: the AI kit's own rule, so the two cannot drift apart. Keep in step with
 * backend/init/configure.mjs.
 */
export function isReasoningModel(model: string | undefined): boolean {
  return fixedTemperature(model ?? '');
}

/**
 * The value of a string field in JSON that is still arriving: everything decoded so far,
 * or '' before the field starts. Used to show the note while it is being written.
 */
export function partialJsonString(buffer: string, key: string): string {
  const match = new RegExp(`"${key}"\\s*:\\s*"`).exec(buffer);
  if (!match) return '';
  let out = '';
  for (let i = match.index + match[0].length; i < buffer.length; i += 1) {
    const char = buffer[i];
    if (char === '"') return out;
    if (char !== '\\') {
      out += char;
      continue;
    }
    const next = buffer[i + 1];
    if (next === undefined) return out;
    i += 1;
    if (next === 'n') out += '\n';
    else if (next === 't') out += '\t';
    else if (next === 'r') continue;
    else if (next === 'u') {
      const hex = buffer.slice(i + 1, i + 5);
      if (hex.length < 4) return out;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 4;
    } else out += next;
  }
  return out;
}

/**
 * Puts back the opening quote of a string value: `"claim":黑洞…"` becomes `"claim":"黑洞…"`. Claude
 * drops it in front of Chinese text, and drops it again when asked to rewrite. Only that is mended;
 * a reply broken in another way, or cut short, still fails to parse.
 */
function restoreOpeningQuotes(json: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i += 1) {
    const char = json[i];
    out += char;
    if (inString) {
      if (char === '\\') out += json[(i += 1)] ?? '';
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === ':') {
      const [space] = /^\s*/.exec(json.slice(i + 1, i + 40)) ?? [''];
      const rest = json.slice(i + 1 + space.length, i + 12 + space.length);
      if (!rest || /^(?:["{[\-\d]|(?:true|false|null)\b)/.test(rest)) continue;
      out += `${space}"`;
      i += space.length;
      inString = true;
    }
  }
  return out;
}

function parseLenient(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch (error) {
    try {
      return JSON.parse(restoreOpeningQuotes(json));
    } catch {
      // The first message names what the model wrote, which is what the retry shows it.
      throw error;
    }
  }
}

/** Parses the model's reply: plain JSON, JSON in a code fence, or JSON with text around it. */
export function parseNoteJson(text: string): Record<string, unknown> {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first < 0 || last <= first) throw new Error('回复里没有 JSON');
  const value = parseLenient(trimmed.slice(first, last + 1));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('回复不是 JSON 对象');
  }
  const note = (value as Record<string, unknown>).note;
  if (typeof note !== 'string' || !note.trim()) throw new Error('回复里没有 note');
  return value as Record<string, unknown>;
}

export interface GenerateOptions {
  chat: Chat;
  segments: LiteSegment[];
  title?: string;
  author?: string;
  language: string;
  metadata: Record<string, unknown>;
  /** Called with a short stage text and, while the note is written, the text so far. */
  onProgress: (progress: { stage: string; live?: string }) => void;
  signal?: AbortSignal;
}

/**
 * Transcript → note fields. A transcript that fits goes in one call (most videos:
 * 40 minutes of speech is 10–40k characters). A longer one is condensed part by part
 * first, keeping the passage ids, then written as one note.
 */
export async function generateNote(options: GenerateOptions): Promise<Record<string, unknown>> {
  const chat = (
    messages: ChatMessage[],
    jsonMode: boolean,
    onText: (full: string, reasoning: number) => void,
  ) => options.chat(messages, jsonMode, onText, options.signal);

  let segments = options.segments;
  if (promptLength(segments) > SINGLE_PASS_CHARS) {
    const known = new Map(segments.map((segment) => [segment.id, segment]));
    const parts = chunkSegments(segments);
    const condensed: LiteSegment[] = [];
    for (let i = 0; i < parts.length; i += 1) {
      options.onProgress({ stage: `长视频，先压缩第 ${i + 1}/${parts.length} 段` });
      const text = await chat(condenseMessages(parts[i], i, parts.length), false, () => undefined);
      const lines = parseCondensed(text, known);
      // A part the model answered in another shape keeps its first passages instead of vanishing.
      condensed.push(...(lines.length ? lines : parts[i].slice(0, 20)));
    }
    segments = condensed;
  }

  const request: NoteRequest = {
    segments,
    title: options.title,
    author: options.author,
    language: options.language,
    metadata: options.metadata,
  };
  options.onProgress({ stage: '正在读文稿', live: '' });
  const show = (full: string, reasoning: number) => {
    const tldr = partialJsonString(full, 'tldr');
    const note = partialJsonString(full, 'note');
    const live = [tldr, note].filter(Boolean).join('\n\n');
    // A reasoning model thinks first, often for half a minute; say so instead of looking stuck.
    if (!live && reasoning > 0) {
      options.onProgress({ stage: '正在读文稿' });
      return;
    }
    options.onProgress({ stage: '正在写笔记', live });
  };
  const reply = await chat(noteMessages(request), true, show);
  try {
    return parseNoteJson(reply);
  } catch (error) {
    // Same retry as the backend: tell the model what failed and ask once more.
    options.onProgress({ stage: '回复格式不对，重写一次', live: '' });
    const again = await chat(
      noteMessages({
        ...request,
        retryCount: 1,
        parseError: error instanceof Error ? error.message : String(error),
      }),
      true,
      show,
    );
    return parseNoteJson(again);
  }
}
