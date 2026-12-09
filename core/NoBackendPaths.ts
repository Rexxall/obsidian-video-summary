/**
 * What the side panel offers when someone with no backend starts a link or a local file the
 * light tier cannot take: the browser extension, a pasted transcript, or setting up the backend.
 */
import type { ProcessingMode, VideoInput } from '../types';
import { youTubeVideoId } from './NoteStyle';
import { linkWantsPageCapture } from './LiteRunner';

/** Video Summary Capture in the Chrome Web Store (Chrome, Edge, Brave and other Chromium browsers). */
export const CAPTURE_STORE_URL =
  'https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn';

export interface BackendSetupFacts {
  /** settings.liteTierEnabled !== false */
  liteEnabled: boolean;
  /** plugin.hasBackend(): a connection code, or an address changed from the default. */
  hasBackend: boolean;
  /** settings.backendDirPath: a backend folder the installer wrote or the plugin adopted. */
  backendDir: string;
}

/**
 * No backend was ever set up on this install. Either sign of one (a connection, or a backend
 * folder) means the person is on the backend path, maybe with it off or still installing: their
 * jobs keep waiting for it as before. With the light tier switched off the backend is their choice.
 */
export function backendNeverSetUp(facts: BackendSetupFacts): boolean {
  return facts.liteEnabled && !facts.hasBackend && !facts.backendDir.trim();
}

/** The inputs that were not queued because they need a backend. */
export interface TurnedAway {
  count: number;
  /** A local file among them. */
  local: boolean;
  /** A YouTube or Bilibili video: the extension can send it from its page with the captions. */
  capture: boolean;
  /** A YouTube video: YouTube shows its own transcript. */
  youtube: boolean;
  /** Their links, put back in the input. */
  urls: string[];
  /** Info-only mode always needs the backend. */
  infoOnly?: boolean;
  /** Transcript-only mode: the light tier takes a transcript without a summary model. */
  modelFree?: boolean;
}

export function describeTurnedAway(inputs: VideoInput[], mode: ProcessingMode): TurnedAway {
  const urls = inputs.map((input) => (input.url || '').trim()).filter(Boolean);
  const away: TurnedAway = {
    count: inputs.length,
    local: inputs.some((input) => !!input.localFile || !!input.localFiles?.length),
    capture: inputs.some((input) => linkWantsPageCapture(input, true, mode)),
    youtube: urls.some((url) => !!youTubeVideoId(url)),
    urls,
  };
  if (mode === 'info-only') away.infoOnly = true;
  if (mode === 'transcript-only') away.modelFree = true;
  return away;
}

export type NoBackendAction = 'model' | 'extension' | 'paste' | 'backend';

/**
 * At most three, the most direct first. Both no-backend paths need a summary model, so without
 * one choosing it comes first and the paste path waits until the card is drawn again.
 */
export function noBackendActions(away: TurnedAway, modelReady: boolean): NoBackendAction[] {
  if (away.infoOnly) return ['backend'];
  const paths: NoBackendAction[] = away.capture ? ['extension', 'paste'] : ['paste'];
  if (!modelReady) return ['model', paths[0], 'backend'];
  return [...paths, 'backend'];
}
