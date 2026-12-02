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
      return { file, label: file.basename };
    const clash = (nearCounts.get(`${file.basename}\u0000${near(file)}`) ?? 0) > 1;
    return { file, label: `${file.basename} · ${clash ? folderOf(file) : near(file)}` };
  });
}
