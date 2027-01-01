/**
 * Bringing data from older installs into this version.
 *
 * - Before 2.2.0 the plugin id was `video-summary-plugin`; Obsidian keeps each id in its own
 *   folder, so the new folder starts empty and the old one has to be read once.
 * - A data.json that went through a sync conflict can contain merge markers and no longer parse.
 *   Obsidian's loadData() then throws and every setting, job record and webhook result would be
 *   lost. Instead the readable parts are salvaged: top-level scalar settings and every history
 *   or webhook entry that still parses on its own.
 */
import { asArray, asRecord, isRecord, scalarText, type JsonRecord } from '../utils/json';

export const LEGACY_PLUGIN_IDS = ['video-summary-plugin'];

interface SalvageResult {
  settings: JsonRecord;
  /** false when the text parsed as-is */
  corrupt: boolean;
  history: JsonRecord[];
  webhookHistory: JsonRecord[];
}

/** Parse data.json, salvaging what it can when the file is damaged. */
export function salvageSettingsJson(text: string): SalvageResult {
  const parsed = parsedJson(text);
  if (isRecord(parsed)) {
    return {
      settings: parsed,
      corrupt: false,
      history: asArray(parsed.history).filter(isHistoryEntry),
      webhookHistory: asArray(parsed.webhookHistory).filter(isWebhookEntry),
    };
  }
  const settings: JsonRecord = {};
  for (const [, key, raw] of text.matchAll(/^ {2}"([A-Za-z_][\w]*)":\s*(.+?),?\s*$/gm)) {
    if (key in settings) continue;
    const value = parsedJson(raw);
    if (value !== undefined && (value === null || typeof value !== 'object')) settings[key] = value;
  }
  const objects = outermostEntries(text);
  // A damaged file holds both sides of a conflict, so repeats there are copies, not records.
  return {
    settings,
    corrupt: true,
    history: addMissing([], objects.filter(isHistoryEntry), historyKey),
    webhookHistory: addMissing(
      [],
      objects.filter((item) => !isHistoryEntry(item)),
      webhookKey,
    ),
  };
}

/** The JSON in a text; undefined when a merge marker or anything else broke it. */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function isHistoryEntry(value: unknown): value is JsonRecord {
  return (
    isRecord(value) &&
    typeof value.file === 'string' &&
    typeof value.time === 'string' &&
    (value.result === 'success' || value.result === 'error')
  );
}

export function isWebhookEntry(value: unknown): value is JsonRecord {
  return (
    isRecord(value) &&
    typeof value.timestamp === 'number' &&
    isRecord(value.result) &&
    isRecord(value.input)
  );
}

const historyKey = (entry: JsonRecord) =>
  [entry.file, entry.time, entry.mode, entry.result].map(String).join('|');

const webhookKey = (entry: JsonRecord) => {
  const input = asRecord(entry.input);
  return `${scalarText(entry.timestamp)}|${scalarText(input.url ?? input.localFile)}`;
};

/**
 * Job records, oldest first. The first list is kept exactly as it is (two runs of the same note
 * in the same second are two records); later lists only add what the first does not have.
 */
export function mergeHistory(base: JsonRecord[], ...more: JsonRecord[][]): JsonRecord[] {
  const extra = addMissing(base, more.flat(), historyKey);
  if (extra.length === 0) return base;
  const time = (entry: JsonRecord) => Date.parse(String(entry.time).replace(/\//g, '-')) || 0;
  return [...base, ...extra].sort((a, b) => time(a) - time(b));
}

/** Webhook results, newest first; same rule as mergeHistory. */
export function mergeWebhookHistory(base: JsonRecord[], ...more: JsonRecord[][]): JsonRecord[] {
  const extra = addMissing(base, more.flat(), webhookKey);
  if (extra.length === 0) return base;
  return [...base, ...extra].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
}

/** The entries whose key is neither in `base` nor seen before. */
function addMissing(
  base: JsonRecord[],
  more: JsonRecord[],
  keyOf: (entry: JsonRecord) => string,
): JsonRecord[] {
  const seen = new Set(base.map(keyOf));
  return more.filter((entry) => {
    const key = keyOf(entry);
    return !seen.has(key) && seen.add(key);
  });
}

/**
 * Every history or webhook entry that parses on its own, outermost first: once one parses, its
 * contents are not scanned again. Strings are respected, so braces inside text do not count.
 */
function outermostEntries(text: string): JsonRecord[] {
  const found: JsonRecord[] = [];
  for (let start = text.indexOf('{'); start >= 0; ) {
    const end = matchingBrace(text, start);
    const parsed = end > start ? parsedJson(text.slice(start, end + 1)) : undefined;
    const whole = isHistoryEntry(parsed) || isWebhookEntry(parsed);
    if (whole) found.push(parsed);
    start = text.indexOf('{', (whole ? end : start) + 1);
  }
  return found;
}

function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      else if (ch === '\n') return -1; // JSON strings never span lines; this one was cut
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
  }
  return -1;
}
