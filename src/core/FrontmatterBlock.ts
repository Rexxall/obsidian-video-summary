/**
 * The properties block at the top of a note and the text after it. A note saved with Windows line
 * ends (CRLF) has its block found too: missing it would put a second block above the first.
 */
export function frontmatterBlock(content: string): { yaml: string; body: string } | null {
  const match = content.match(/^---\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/);
  if (!match) return null;
  return { yaml: (match[1] ?? '').replace(/\r\n/g, '\n'), body: content.slice(match[0].length) };
}

/** Raised instead of writing a note whose properties cannot be read: they would be replaced. */
export class UnreadablePropertiesError extends Error {}
