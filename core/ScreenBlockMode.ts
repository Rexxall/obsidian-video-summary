import { tr } from '../utils/i18n';

/**
 * How a `[!screen]` block is drawn in a note. The Markdown stays a plain callout (frame, one line,
 * copied text), so notes written earlier change with the setting and still read without the plugin.
 *
 * - `open`: the frame small on the right, the line on the left, the copied text behind a button.
 * - `row`: one line (thumbnail, time, title); a click opens it into the layout above.
 * - `film`: the same, but folded blocks are frames on a strip of film, side by side.
 */
export type ScreenBlockMode = 'open' | 'row' | 'film';

export const SCREEN_BLOCK_MODES: ScreenBlockMode[] = ['row', 'film', 'open'];

export const screenBlockMode = (value: unknown): ScreenBlockMode =>
  SCREEN_BLOCK_MODES.includes(value as ScreenBlockMode) ? (value as ScreenBlockMode) : 'row';

/** Lines of copied screen text, not counting the blank ones at either end. */
export function screenTextLines(text: string): number {
  const trimmed = text.replace(/^\s*\n|\n\s*$/g, '').trim();
  return trimmed ? trimmed.split('\n').length : 0;
}

export const screenTextLabel = (lines: number): string =>
  tr(`屏幕文字 ${lines} 行`, lines === 1 ? 'Screen text, 1 line' : `Screen text, ${lines} lines`);
