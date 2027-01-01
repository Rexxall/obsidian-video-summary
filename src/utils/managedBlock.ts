/** One complete block in a note: `from` is where its start marker begins, `to` is after its end. */
interface BlockRange {
  from: number;
  to: number;
}

/**
 * The complete blocks between two marker lines. An end marker belongs to the closest start marker
 * before it: when someone deletes one marker, the text after the leftover one is theirs, and must
 * never be read as part of a block that begins or ends further down.
 */
export function findManagedBlocks(text: string, start: string, end: string): BlockRange[] {
  const blocks: BlockRange[] = [];
  let searched = 0;
  for (;;) {
    const endAt = text.indexOf(end, searched);
    if (endAt < 0) return blocks;
    const from = text.lastIndexOf(start, endAt);
    const to = endAt + end.length;
    if (from >= searched) blocks.push({ from, to });
    searched = to;
  }
}

/** Replaces every complete block; null when the text has none. */
export function replaceManagedBlocks(
  text: string,
  start: string,
  end: string,
  replacement: string,
): string | null {
  const blocks = findManagedBlocks(text, start, end);
  if (!blocks.length) return null;
  // From the last one back, so the places of the earlier blocks stay right.
  return blocks.reduceRight(
    (next, { from, to }) => next.slice(0, from) + replacement + next.slice(to),
    text,
  );
}
