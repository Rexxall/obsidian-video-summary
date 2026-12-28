import { safeRemoteImageUrl } from '../utils/SafeExternalUrl';

const PLAIN_TAGS = new Set(
  (
    'b big br del details div em h1 h2 h3 h4 h5 h6 hr i ins kbd li mark ol p rp rt ruby s small ' +
    'span strong sub summary sup table tbody td th thead tr u ul'
  ).split(' '),
);
const FENCE = /^([ \t>*+\-\d.)]*(?:`{3,}|~{3,}))[ \t]*([^\s{`]*)[^\n`]*$/gm;
const CODE =
  /^[ \t>]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t>]*\1[ \t]*$|(?<![\\`])(`+)(?!`)[^\n]*?[^`\n]\2(?!`)/gm;
const IMAGE = /^!\[[^\][]*\]\(\s*<?([^)\s<>]+)>?(?:\s[^)]*)?\)/;
const ZERO_WIDTH = '\u200b';

/**
 * A result shown before it is written looks like the finished note, with one difference: the text
 * comes from a model and no one has accepted it yet, so opening the page must not run code blocks
 * (dataviewjs and the like), load frames, or fetch pictures from hosts videos do not use.
 */
export function notePreviewMarkdown(note: string): string {
  // Every line that could open a fence, wherever a parser thinks it is: no language, nothing to run.
  const text = note.replace(FENCE, (_line, open: string, language: string) =>
    !language || language.toLowerCase() === 'mermaid' ? `${open}${language}` : `${open}text`,
  );
  const parts: string[] = [];
  let from = 0;
  for (const match of text.matchAll(CODE)) {
    parts.push(plainMarkup(text.slice(from, match.index)), inertCode(match[0]));
    from = match.index + match[0].length;
  }
  parts.push(plainMarkup(text.slice(from)));
  return parts.join('').trim();
}

/** Reads the same. If Obsidian ends the code earlier than expected, its text still loads nothing. */
function inertCode(code: string): string {
  return code
    .replace(/<(?=[a-z/!])(?!\/?(?:br|b|i)\b)/gi, `<${ZERO_WIDTH}`)
    .replace(/!(?=\[)/g, `!${ZERO_WIDTH}`);
}

function plainMarkup(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<(\/?)([a-z][\w-]*)([^>]*)(>?)/gi,
      (tag: string, slash: string, name: string, attributes: string, close: string) => {
        if (/^(?:https?|mailto)$/i.test(name) && attributes.startsWith(':')) return tag;
        if (!close || !PLAIN_TAGS.has(name.toLowerCase())) return `&lt;${tag.slice(1)}`;
        // The theme marks are the only classes a note is written with.
        const classes = (/\sclass="([^"]*)"/i.exec(attributes)?.[1] ?? '')
          .split(/\s+/)
          .filter((item) => /^(?:ih|is)-[\w-]+$/.test(item));
        return `<${slash}${name}${classes.length && !slash ? ` class="${classes.join(' ')}"` : ''}>`;
      },
    )
    .replace(/!\[(?!\[)/g, (open: string, at: number, whole: string) => {
      const url = IMAGE.exec(whole.slice(at))?.[1];
      return url && isPreviewImage(url) ? open : '[';
    });
}

/** A picture in the vault, or one from a host videos keep their covers on. */
function isPreviewImage(url: string): boolean {
  return Boolean(safeRemoteImageUrl(url)) || !/[:&\\]|^\/\//.test(url);
}
