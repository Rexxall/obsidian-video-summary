/**
 * A sentence split so the names it quotes (a button, a menu item) can be kept on one line:
 * 「…」 and “…” with their quote marks are `keep` parts, the rest is free to wrap.
 */
export function keepTogetherParts(text: string): Array<{ text: string; keep: boolean }> {
  return text
    .split(/(「[^「」]*」|“[^“”]*”)/)
    .map((part, index) => ({ text: part, keep: index % 2 === 1 }))
    .filter((part) => part.text);
}
