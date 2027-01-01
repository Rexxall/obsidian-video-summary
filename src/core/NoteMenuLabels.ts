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
  const folderOf = (file: T) => (file.parent && file.parent.path !== '/' ? file.parent.path : '');
  // The nearest folder usually tells them apart; the full folder path only when it does not.
  const near = (file: T) => folderOf(file).split('/').pop() || '';
  return unique.map((file) => {
    const name = shortened(file.basename, width);
    const namesakes = unique.filter((other) => other.basename === file.basename);
    if (namesakes.length < 2 || !folderOf(file)) return { file, label: name };
    const clash = namesakes.filter((other) => near(other) === near(file)).length > 1;
    return { file, label: `${name} · ${clash ? folderOf(file) : near(file)}` };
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
  if (chars.reduce((sum, char) => sum + wide(char), 0) <= width) return name;
  const take = (from: string[], budget: number) => {
    let used = 0;
    const end = from.findIndex((char) => (used += wide(char)) > budget);
    return end < 0 ? from : from.slice(0, end);
  };
  const head = take(chars, Math.ceil((width - 1) * 0.6));
  const tail = take([...chars].reverse(), Math.floor((width - 1) * 0.4)).reverse();
  return `${head.join('')}…${tail.join('')}`;
}
