/** Which command-line program on this computer looks at the video. */
export type VisualEngine = 'agy' | 'codex' | 'agy-codex';
export type ScreenReader = 'agy' | 'codex';

export const VISUAL_ENGINES: readonly VisualEngine[] = ['agy', 'codex', 'agy-codex'];
export const CODEX_VISUAL_MODEL = 'gpt-6.3-astra';

export function visualEngine(value: unknown): VisualEngine {
  return VISUAL_ENGINES.find((engine) => engine === value) ?? 'agy';
}

/** The programs to try, in order. */
export function readersFor(engine: VisualEngine): ScreenReader[] {
  if (engine === 'agy-codex') return ['agy', 'codex'];
  return [engine];
}

/** Who read the screen, as written into the note. */
export function readerName(reader: ScreenReader, agyModel: string): string {
  return reader === 'codex' ? `Codex (${CODEX_VISUAL_MODEL})` : `agy (${agyModel})`;
}

/**
 * Codex's arguments; the prompt goes to stdin, since `-i` takes every word after it as a file.
 * It may read this folder and change nothing, and keeps no session of the run.
 */
export function codexArgs(images: string[] = []): string[] {
  return [
    'exec',
    '-m',
    CODEX_VISUAL_MODEL,
    '-c',
    'model_reasoning_effort="medium"',
    '-c',
    'approval_policy="never"',
    '-s',
    'read-only',
    '--skip-git-repo-check',
    '--ephemeral',
    ...images.flatMap((image) => ['-i', image]),
    '--',
    '-',
  ];
}
