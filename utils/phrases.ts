/**
 * A sentence split so the names it quotes (a button, a menu item) can be kept on one line:
 * 「…」 and “…” with their quote marks are `keep` parts, the rest is free to wrap.
 */
export function keepTogetherParts(text: string): Array<{ text: string; keep: boolean }> {
  const parts: Array<{ text: string; keep: boolean }> = [];
  const pattern = /「[^「」]*」|“[^“”]*”/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start), keep: false });
    parts.push({ text: match[0], keep: true });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), keep: false });
  return parts;
}
