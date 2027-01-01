import { asArray, type JsonRecord } from './json';

/**
 * "Default properties" setting: one `name: value` per line, added to a video note when it is
 * processed. Values the note already has are never overwritten; list properties (tags, aliases,
 * cssclasses) are merged. Lets a vault add its own fields, such as a learning status or a type
 * tag, without the plugin knowing that vault's rules.
 */
interface DefaultProperty {
  key: string;
  values: string[];
  list: boolean;
}

const LIST_KEYS = new Set(['tags', 'aliases', 'cssclasses']);
const KEY_PATTERN = /^[A-Za-z_぀-ヿ一-鿿][\w぀-ヿ一-鿿-]*$/;

/** Fields the plugin writes or reads itself; a default must not shadow them. */
const RESERVED_KEYS = new Set([
  'status',
  'link',
  'local_file',
  'provided_transcript',
  'summary',
  'source_type',
  'date',
  'updated',
  'processing_error',
  'processing_error_code',
  'processing_error_at',
]);

/** A text property without the space around it, or '' when it is anything else. */
export function propertyText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * For a pasted article or transcript (no video link, no local file) the video tags in the
 * defaults do not fit: they are replaced by the article tags setting; '' adds no tag.
 */
export function defaultsForSource(
  defaults: DefaultProperty[],
  isArticle: boolean,
  articleTags: string,
): DefaultProperty[] {
  if (!isArticle) return defaults;
  const rest = defaults.filter((item) => item.key !== 'tags');
  const tags = splitList('tags', articleTags);
  return tags.length ? [...rest, { key: 'tags', values: tags, list: true }] : rest;
}

/** A note made from a pasted article or transcript rather than from a video. */
export function isArticleNote(frontmatter: Record<string, unknown>): boolean {
  return (
    frontmatter.source_type === 'article' ||
    !(propertyText(frontmatter.link) || propertyText(frontmatter.local_file))
  );
}

export function parseDefaultProperties(text: string): DefaultProperty[] {
  const byKey = new Map<string, DefaultProperty>();
  for (const rawLine of (text || '').split('\n')) {
    const line = rawLine.trim();
    const colon = line.indexOf(':');
    if (line.startsWith('#') || colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!KEY_PATTERN.test(key) || RESERVED_KEYS.has(key) || key.startsWith('video_') || !value)
      continue;
    const list = LIST_KEYS.has(key);
    const values = list ? splitList(key, value) : [value];
    if (values.length === 0) continue;
    const existing = byKey.get(key);
    if (!existing) byKey.set(key, { key, values: [...new Set(values)], list });
    else if (list) existing.values = [...new Set([...existing.values, ...values])];
  }
  return [...byKey.values()];
}

/**
 * Values a default can take from the processed result, written as {{name}}: {{title}} (a readable
 * note title), {{tldr}}, {{summary}}, {{video_title}}, {{author}}. A default whose placeholders
 * come out empty is skipped, so an older backend that sends no tldr adds no empty field.
 */
type PropertyValues = Record<string, string | undefined>;

function fill(value: string, values: PropertyValues): string {
  let missing = false;
  const filled = value.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match: string, name: string) => {
    const text = (values[name] || '').replace(/\s+/g, ' ').trim();
    if (!text) missing = true;
    return text;
  });
  return missing ? '' : filled.trim();
}

/** Adds the defaults to frontmatter in place. Returns true when something changed. */
export function applyDefaultProperties(
  fm: JsonRecord,
  defaults: DefaultProperty[],
  values: PropertyValues = {},
): boolean {
  let changed = false;
  for (const { key, list, values: templates } of defaults) {
    const filled = templates.map((template) => fill(template, values)).filter(Boolean);
    if (filled.length === 0) continue;
    const current = fm[key];
    if (list) {
      const present = toList(current);
      const missing = filled.filter((item) => !present.includes(item));
      if (missing.length === 0 && Array.isArray(current)) continue;
      fm[key] = [...present, ...new Set(missing)];
    } else {
      const blank = typeof current === 'string' ? !current.trim() : (current ?? null) === null;
      if (!blank) continue;
      fm[key] = filled[0];
    }
    changed = true;
  }
  return changed;
}

/** The defaults whose value comes from a result, such as a title or a takeaway: one per run. */
export function resultProperties(text: string): string[] {
  return parseDefaultProperties(text)
    .filter(({ list, values }) => !list && values.some((value) => value.includes('{{')))
    .map(({ key }) => key);
}

function splitList(key: string, value: string): string[] {
  return value
    .split(/[,，]/)
    .map((item) => (key === 'tags' ? item.trim().replace(/^#/, '') : item.trim()))
    .filter(Boolean);
}

function toList(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[,\s]+/).filter(Boolean);
  return asArray(value)
    .map((item) => String(item).trim())
    .filter(Boolean);
}
