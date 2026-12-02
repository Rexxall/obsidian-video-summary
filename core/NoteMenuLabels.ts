interface NoteFileLike {
  path: string;
  basename: string;
  parent: { path: string } | null;
}

/**
 * One menu entry per note file, named by the note; when two notes share a name, their folder is
 * added so the entries can be told apart.
 */
export function noteMenuEntries<T extends NoteFileLike>(
  files: T[],
  width = 48,
): Array<{ file: T; label: string }> {
  const unique = files.filter(
    (file, index) => files.findIndex((other) => other.path === file.path) === index,
  );
  const counts = new Map<string, number>();
  for (const file of unique) counts.set(file.basename, (counts.get(file.basename) ?? 0) + 1);
  const folderOf = (file: T) => (file.parent && file.parent.path !== '/' ? file.parent.path : '');
  // The nearest folder usually tells them apart; the full folder path only when it does not.
  const near = (file: T) => folderOf(file).split('/').pop() || '';
  const nearCounts = new Map<string, number>();
  for (const file of unique) {
    const key = `${file.basename}\u0000${near(file)}`;
    nearCounts.set(key, (nearCounts.get(key) ?? 0) + 1);
  }
  return unique.map((file) => {
    if ((counts.get(file.basename) ?? 0) < 2 || !folderOf(file))
      return { file, label: shortened(file.basename, width) };
    const clash = (nearCounts.get(`${file.basename}\u0000${near(file)}`) ?? 0) > 1;
    return {
      file,
      label: `${shortened(file.basename, width)} · ${clash ? folderOf(file) : near(file)}`,
    };
  });
}

/**
 * A long note name cut in the middle, so a menu entry fits the window and the folder after it
 * still shows; the start and the end usually tell notes apart. Full-width characters count double.
 */
export function shortened(name: string, width = 48): string {
  const chars = Array.from(name);
  const wide = (char: string) =>
    /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6]/.test(char)
      ? 2
      : 1;
  const total = chars.reduce((sum, char) => sum + wide(char), 0);
  if (total <= width) return name;
  const take = (from: string[], budget: number) => {
    const kept: string[] = [];
    let used = 0;
    for (const char of from) {
      if (used + wide(char) > budget) break;
      kept.push(char);
      used += wide(char);
    }
    return kept;
  };
  const head = take(chars, Math.ceil((width - 1) * 0.6));
  const tail = take([...chars].reverse(), Math.floor((width - 1) * 0.4)).reverse();
  return `${head.join('')}…${tail.join('')}`;
}
