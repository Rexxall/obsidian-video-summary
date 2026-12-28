/**
 * The reader's own way of writing notes, and the pictures of a video a note may place.
 * Both travel to the model in the request metadata (`note_style`, `note_images`), for the
 * light tier and the backend alike.
 */

import type { SupportedLanguage } from '../types';

/** Bumped with the note prompt; the style is folded in so a new style never reuses old notes. */
export const NOTE_PROMPT_VERSION = 'video-note-prompt-v9';

export interface NoteImage {
  url: string;
  label: string;
}

/**
 * A writing style for the vault theme "Ithaca 整本手账": its paper callouts, margin notes,
 * receipts, photo wall, stamps and stickers. Offered as a preset in settings; the reader can
 * edit it. {{channel}}, {{date}}, {{duration}} and {{video_id}} are filled in by the plugin.
 */
export const ITHACA_NOTE_STYLE = [
  'The vault uses the theme "Ithaca 整本手账". Its elements are drawn as paper, stamps and pen on the page; use them where they fit and skip any that do not.',
  'Order: postmark and sticker, photo wall, summary, diagram, body, pinned notes, quotes, barcode.',
  '- First line of the note: <span class="ih-postmark">{{channel}}<br>{{date}}</span> followed in the same paragraph by one sticker <span class="ih-sticker">{{sticker_watch}}</span> (or {{sticker_skim}} / {{sticker_skip}}, by your attention judgement; add class is-red only for {{sticker_watch}}). The postmark lines hold at most 7 Chinese characters or 14 Latin letters each: shorten the channel name if needed. Leave the postmark out when the channel is empty.',
  '- Then a photo wall of the pictures offered above: "> [!photos]" with one line per picture, "> - ![](url) caption", the caption being its time like [04:30] or a few words; cover first.',
  '- Headings: no emoji; the theme numbers the ## headings itself. The summary callout is titled "{{summary_title}}".',
  '- The single most important conclusion, or a misconception the video corrects: one "> [!important] <short title>" (black paper).',
  '- The one or two best concrete examples: "> [!example] <short name>", 2 or 3 sentences each (taped slips).',
  '- Stages in time (a story, a history, a career): "> [!timeline] <title>" with 2 to 6 lines "> - **<year or step>** <what happened>" (cards left and right). The title is required.',
  '- An exchange between people (interviews, debates): "> [!chat] <show or topic>" with one line per turn, "> - **<speaker>：** <words>", alternating sides; merge consecutive lines of the same speaker. The title is required. Use it for the best 4 to 8 turns, not the whole conversation.',
  '- Old background (a date long ago, where an idea came from): "> [!old] <era>" with one short paragraph (yellowed paper). Short facts instead: footnotes [^1], which the theme moves into the margin.',
  '- Where one block leads to the next (a cause, a so-what): a paragraph of its own, <span class="ih-arrow">{{arrow_word}}</span>, 2 to 8 characters; at most twice.',
  '- Your own thoughts beside a line: <span class="ih-mg">a short sentence</span>; in red pen <span class="ih-mg is-red">…</span> where the argument is weak or lacks evidence. At most three in all.',
  '- Thoughts and things to try after the video: "> [!pinned]" with 2 to 4 lines, one sticky note each: "> - <the thought, at most 14 Chinese characters><br><one short line on why, or what to try>" (pinned sticky notes, laid out in a row like the receipts). Things to do from the video: "> [!todo] {{todo_title}}" with "- [ ]" items, only when the video gives them.',
  '- The reader reads on a wide screen. The diagram: flowchart LR (left to right) for any flowchart up to 8 nodes, labels of at most 10 Chinese characters; flowchart TD only for a longer chain. A mindmap stays a mindmap.',
  '- Quotes: 2 to 6 of them, set side by side as receipts: one "> [!receipts]" line, then each quote as its own nested callout, "> > [!receipt] {{quote_label}}" followed by "> > [12:34] the words" and, when the languages differ, "> > the translation". Put a line with only ">" between two receipts.',
  '- Last line of the note, a paragraph of its own: <span class="ih-barcode">{{duration}} · {{video_id}}</span> (leave out an empty part).',
  '- Put <span class="ih-circ">...</span> around the single most important phrase, once. ==highlight== at most two other phrases.',
].join('\n');

/** The preset as shipped before 2.13.4, with its labels in Chinese; a saved copy is upgraded when filled. */
export const LEGACY_ITHACA_NOTE_STYLE = [
  'The vault uses the theme "Ithaca 整本手账". Its elements are drawn as paper, stamps and pen on the page; use them where they fit and skip any that do not.',
  'Order: postmark and sticker, photo wall, summary, diagram, body, pinned notes, quotes, barcode.',
  '- First line of the note: <span class="ih-postmark">{{channel}}<br>{{date}}</span> followed in the same paragraph by one sticker <span class="ih-sticker">值得看</span> (or 可略读 / 可跳过, by your attention judgement; add class is-red only for 值得看). The postmark lines hold at most 7 Chinese characters or 14 Latin letters each: shorten the channel name if needed. Leave the postmark out when the channel is empty.',
  '- Then a photo wall of the pictures offered above: "> [!photos]" with one line per picture, "> - ![](url) caption", the caption being its time like [04:30] or a few words; cover first.',
  '- Headings: no emoji; the theme numbers the ## headings itself. The summary callout is titled "核心摘要".',
  '- The single most important conclusion, or a misconception the video corrects: one "> [!important] <short title>" (black paper).',
  '- The one or two best concrete examples: "> [!example] <short name>", 2 or 3 sentences each (taped slips).',
  '- Stages in time (a story, a history, a career): "> [!timeline] <title>" with 2 to 6 lines "> - **<year or step>** <what happened>" (cards left and right). The title is required.',
  '- An exchange between people (interviews, debates): "> [!chat] <show or topic>" with one line per turn, "> - **<speaker>：** <words>", alternating sides; merge consecutive lines of the same speaker. The title is required. Use it for the best 4 to 8 turns, not the whole conversation.',
  '- Old background (a date long ago, where an idea came from): "> [!old] <era>" with one short paragraph (yellowed paper). Short facts instead: footnotes [^1], which the theme moves into the margin.',
  '- Where one block leads to the next (a cause, a so-what): a paragraph of its own, <span class="ih-arrow">所以</span>, 2 to 8 characters; at most twice.',
  '- Your own thoughts beside a line: <span class="ih-mg">a short sentence</span>; in red pen <span class="ih-mg is-red">…</span> where the argument is weak or lacks evidence. At most three in all.',
  '- Thoughts and things to try after the video: "> [!pinned]" with 2 to 4 lines, one sticky note each: "> - <the thought, at most 14 Chinese characters><br><one short line on why, or what to try>" (pinned sticky notes, laid out in a row like the receipts). Things to do from the video: "> [!todo] 行动清单" with "- [ ]" items, only when the video gives them.',
  '- The reader reads on a wide screen. The diagram: flowchart LR (left to right) for any flowchart up to 8 nodes, labels of at most 10 Chinese characters; flowchart TD only for a longer chain. A mindmap stays a mindmap.',
  '- Quotes: 2 to 6 of them, set side by side as receipts: one "> [!receipts]" line, then each quote as its own nested callout, "> > [!receipt] 原话" followed by "> > [12:34] the words" and, when the languages differ, "> > the translation". Put a line with only ">" between two receipts.',
  '- Last line of the note, a paragraph of its own: <span class="ih-barcode">{{duration}} · {{video_id}}</span> (leave out an empty part).',
  '- Put <span class="ih-circ">...</span> around the single most important phrase, once. ==highlight== at most two other phrases.',
].join('\n');

export interface NoteStyleValues {
  channel?: string;
  date?: string;
  duration?: string;
  videoId?: string;
  /** The language the note is written in; picks the words on stickers and callout titles. */
  language?: SupportedLanguage;
}

/** Label phrases as the earlier Ithaca presets wrote them, and what replaced them. */
const LEGACY_LABEL_PHRASES: [string, string][] = [
  [
    '<span class="ih-sticker">值得看</span> (or 可略读 / 可跳过, by your attention judgement; add class is-red only for 值得看)',
    '<span class="ih-sticker">{{sticker_watch}}</span> (or {{sticker_skim}} / {{sticker_skip}}, by your attention judgement; add class is-red only for {{sticker_watch}})',
  ],
  [
    'The summary callout is titled "核心摘要".',
    'The summary callout is titled "{{summary_title}}".',
  ],
  ['<span class="ih-arrow">所以</span>', '<span class="ih-arrow">{{arrow_word}}</span>'],
  ['"> [!todo] 行动清单"', '"> [!todo] {{todo_title}}"'],
  ['"> > [!receipt] 原话"', '"> > [!receipt] {{quote_label}}"'],
  ['"> [!receipt] 原话"', '"> [!receipt] {{quote_label}}"'],
];

/** Words the Ithaca style puts on the page, in the language of the note. */
export const NOTE_STYLE_LABELS: Record<SupportedLanguage, Record<string, string>> = {
  zh: {
    sticker_watch: '值得看',
    sticker_skim: '可略读',
    sticker_skip: '可跳过',
    summary_title: '核心摘要',
    arrow_word: '所以',
    todo_title: '行动清单',
    quote_label: '原话',
  },
  en: {
    sticker_watch: 'Worth it',
    sticker_skim: 'Skim',
    sticker_skip: 'Skip',
    summary_title: 'Summary',
    arrow_word: 'so',
    todo_title: 'To do',
    quote_label: 'Quote',
  },
  ja: {
    sticker_watch: '必見',
    sticker_skim: '流し見',
    sticker_skip: 'スキップ可',
    summary_title: '要点まとめ',
    arrow_word: 'だから',
    todo_title: 'やること',
    quote_label: '発言',
  },
};

/** The style with the video's own details filled in; an unknown detail becomes empty. */
export function fillNoteStyle(style: string | undefined, values: NoteStyleValues): string {
  let text = (style || '').trim();
  if (!text) return '';
  // Copies of the earlier presets kept in settings name their labels in Chinese; those exact
  // phrases become placeholders, so the reader's own edits elsewhere stay as written.
  for (const [phrase, placeholder] of LEGACY_LABEL_PHRASES)
    text = text.split(phrase).join(placeholder);
  const labels = NOTE_STYLE_LABELS[values.language || 'zh'] || NOTE_STYLE_LABELS.zh;
  const clean = (value: string | undefined) => (value || '').replace(/[<>\n]/g, ' ').trim();
  return text
    .replace(
      /\{\{(sticker_watch|sticker_skim|sticker_skip|summary_title|arrow_word|todo_title|quote_label)\}\}/g,
      (_m, key: string) => labels[key],
    )
    .replace(/\{\{channel\}\}/g, clean(values.channel))
    .replace(/\{\{date\}\}/g, clean(values.date))
    .replace(/\{\{duration\}\}/g, clean(values.duration))
    .replace(/\{\{video_id\}\}/g, clean(values.videoId));
}

/** Today as the theme's stamps write it: 2026.11.11. */
export function stampDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
}

/**
 * The cover and three frames YouTube keeps for every video. YouTube does not say when its frames
 * were taken (one near the start may sit at 0:20 of five minutes), so none is given a time.
 */
export function noteImagesFor(url: string | undefined): NoteImage[] {
  const id = youTubeId(url);
  if (!id) return [];
  const base = `https://i.ytimg.com/vi/${id}/`;
  return [
    { url: `${base}hqdefault.jpg`, label: 'cover' },
    { url: `${base}hq1.jpg`, label: 'frame from early in the video, exact time unknown' },
    { url: `${base}hq2.jpg`, label: 'frame from the middle, exact time unknown' },
    { url: `${base}hq3.jpg`, label: 'frame from late in the video, exact time unknown' },
  ];
}

/** The same YouTube pictures in larger sizes, largest first: 1280 px wide, then 640. */
const LARGER_YOUTUBE_NAMES: Record<string, readonly string[]> = {
  hqdefault: ['maxresdefault', 'sddefault'],
  hq1: ['maxres1', 'sd1'],
  hq2: ['maxres2', 'sd2'],
  hq3: ['maxres3', 'sd3'],
};

/**
 * Swap each YouTube picture for the largest size that exists. hqdefault and hq1–3 are 480 px wide
 * and look soft across a note; most videos also have the same pictures at 1280. A size that is
 * missing, or a check that fails or takes too long, leaves the small picture, which always exists.
 * A cover that only comes small has black bars burnt in; with two or more large frames it is left out.
 */
export async function sharpestNoteImages(
  images: NoteImage[],
  exists: (url: string) => Promise<boolean>,
  timeoutMs = 4000,
): Promise<NoteImage[]> {
  const sharpen = async (image: NoteImage): Promise<NoteImage> => {
    const match = /^(https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/)(\w+)\.jpg$/.exec(image.url);
    for (const name of (match && LARGER_YOUTUBE_NAMES[match[2]]) || []) {
      const url = `${match![1]}${name}.jpg`;
      if (await exists(url).catch(() => false)) return { ...image, url };
    }
    return image;
  };
  const sharpened = await Promise.all(
    images.map(async (image) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<NoteImage>((resolve) => {
        timer = setTimeout(() => resolve(image), timeoutMs);
      });
      try {
        return await Promise.race([sharpen(image), late]);
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  const large = (image: NoteImage) => /\/maxres\w+\.jpg$/.test(image.url);
  if (sharpened.filter(large).length < 2) return sharpened;
  return sharpened.filter((image) => large(image) || !/\/(?:sd|hq)default\.jpg$/.test(image.url));
}

/** The 11-character id of a YouTube link, or null. */
export function youTubeVideoId(url: string | undefined): string | null {
  return youTubeId(url);
}

function clockOf(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

function youTubeId(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = parsed.pathname.slice(1);
    else if (host === 'youtube.com' || host === 'music.youtube.com') {
      id =
        parsed.searchParams.get('v') ||
        parsed.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1] ||
        null;
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The prompt version a request is cached under: the prompt, plus the style when there is one. */
export function promptVersionFor(style: string | undefined): string {
  const text = (style || '').trim();
  if (!text) return NOTE_PROMPT_VERSION;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${NOTE_PROMPT_VERSION}+style-${(hash >>> 0).toString(16)}`;
}

/** Times written as [12:34], [1:02:03] or a range like [00:26–00:52] become links to the (first) second. */
export function linkTimestamps(note: string, url: string | undefined): string {
  const link = timeLinker(url);
  if (!link) return note;
  // Code and diagrams stay as written: the odd parts of a split on fences are inside one.
  return note
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            // Two times written side by side ([01:41][01:46]) would read as one number once linked.
            .replace(/(\[\d{1,3}:\d{2}(?::\d{2})?\])(?=\[\d{1,3}:\d{2})/g, '$1 ')
            .replace(
              /\[(\d{1,3}):(\d{2})(?::(\d{2}))?((?:\s*[–—~〜～-]\s*\d{1,3}:\d{2}(?::\d{2})?)?)\](?!\()/g,
              (match: string, a: string, b: string, c: string | undefined, range: string) => {
                const seconds = c ? +a * 3600 + +b * 60 + +c : +a * 60 + +b;
                // Models count past the hour in minutes ([87:30]); a reader expects 1:27:30.
                const label = c || +a < 60 ? match.slice(1, -1) : `${clockOf(seconds)}${range}`;
                return `[${label}](${link(seconds)})`;
              },
            ),
    )
    .join('');
}

const TIME = String.raw`\[\d{1,3}:\d{2}(?::\d{2})?(?:\s*[–—~〜～-]\s*\d{1,3}:\d{2}(?::\d{2})?)?\](?!\()`;
const LEADING_TIME = new RegExp(
  String.raw`^(\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?)` +
    TIME +
    String.raw`\s*[:：]?\s*`,
);
const BRACKETED_TIME = new RegExp(String.raw`[ \t]*[(（]\s*` + TIME + String.raw`\s*[)）]`, 'g');
const INLINE_TIME = new RegExp(String.raw`[ \t]*` + TIME, 'g');

/**
 * For a transcript without timing: times written as [12:34] or [00:26–00:52] are dropped. A time
 * that opens a heading or list item goes with the colon after it, so the line stays a heading or
 * an item; a time in brackets goes with its brackets. Code (fenced with ``` or ~~~, also inside
 * callouts), inline code, [[links]] and links the writer made are left alone.
 */
export function dropTimestamps(note: string): string {
  let fence = '';
  return note
    .split('\n')
    .map((line) => {
      const bare = line.replace(/^\s*(?:>\s*)*/, '');
      const marker = /^(`{3,}|~{3,})/.exec(bare)?.[1];
      if (fence) {
        if (
          marker &&
          marker[0] === fence[0] &&
          marker.length >= fence.length &&
          !bare.slice(marker.length).trim()
        ) {
          fence = '';
        }
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      return line
        .split(/(`[^`\n]*`|\[\[[^\]\n]*\]\])/)
        .map((part, index) =>
          index % 2 === 1
            ? part
            : (index === 0 ? part.replace(LEADING_TIME, '$1') : part)
                .replace(BRACKETED_TIME, '')
                .replace(INLINE_TIME, ''),
        )
        .join('');
    })
    .join('\n');
}

function timeLinker(url: string | undefined): ((seconds: number) => string) | null {
  const id = youTubeId(url);
  if (id) return (s) => `https://www.youtube.com/watch?v=${id}&t=${s}`;
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (/(^|\.)bilibili\.com$/.test(parsed.hostname) && /^\/video\//.test(parsed.pathname)) {
      const page = parsed.searchParams.get('p');
      const base = `https://www.bilibili.com${parsed.pathname.replace(/\/$/, '')}`;
      return (s) => `${base}?${page ? `p=${page}&` : ''}t=${s}`;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * A table needs a blank line before it, or Obsidian shows its pipes as text; models often
 * put one right under a bold line. Code and diagrams stay as written.
 */
export function separateTables(note: string): string {
  return note
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      const lines = part.split('\n');
      const out: string[] = [];
      lines.forEach((line, i) => {
        const prev = i > 0 ? lines[i - 1] : '';
        const isRow = /^\s*\|/.test(line);
        const prevRow = /^\s*\|/.test(prev);
        if (isRow && !prevRow && prev.trim() && !/^\s*>/.test(line)) out.push('');
        if (!isRow && prevRow && line.trim() && !/^\s*>/.test(prev)) out.push('');
        out.push(line);
      });
      return out.join('\n');
    })
    .join('');
}

/**
 * Dataview runs inline code that starts with "=" (or "$=") as a query, so a copied screen text
 * such as `= same thing` shows a parsing error. A zero-width space in front keeps it plain text.
 * Fenced code is left alone; Dataview only reads inline code.
 */
export function quietInlineQueries(note: string): string {
  let inFence = false;
  return note
    .split('\n')
    .map((line) => {
      if (/^\s*(?:>\s*)*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/(^|[^`])`(\$?=)/g, '$1`\u200B$2');
    })
    .join('\n');
}

const PUNCT = /[\p{P}\p{S}]/u;
const HAIR = '\u200A';

/**
 * "**外向性（extroversion）**得分" stays bold in reading view but not in the editor, whose
 * parser follows the CommonMark rule that a closing ** after punctuation must be followed by a
 * space or punctuation. A hair space there (and before an opening ** that starts with punctuation
 * after a letter) keeps the bold in both views and is almost invisible.
 */
export function closeCjkBold(note: string): string {
  let inFence = false;
  return note
    .split('\n')
    .map((line) => {
      if (/^\s*(?:>\s*)*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      // Inline code keeps its stars.
      return line
        .split(/(`[^`]*`)/)
        .map((part, index) =>
          index % 2
            ? part
            : part.replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, (whole, inner: string, at: number) => {
                const before = part[at - 1] ?? ' ';
                const after = part[at + whole.length] ?? ' ';
                const open =
                  PUNCT.test(inner[0]) && !/\s/.test(before) && !PUNCT.test(before) ? HAIR : '';
                const close =
                  PUNCT.test(inner[inner.length - 1]) && !/\s/.test(after) && !PUNCT.test(after)
                    ? HAIR
                    : '';
                return `${open}**${inner}**${close}`;
              }),
        )
        .join('');
    })
    .join('\n');
}
