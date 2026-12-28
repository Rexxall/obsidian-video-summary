/**
 * What the side panel offers when someone with no backend starts a link or a local file the
 * light tier cannot take: the browser extension, a pasted transcript, or setting up the backend.
 */
import type { ProcessingMode, VideoInput } from '../types';
import { youTubeVideoId } from './NoteStyle';
import { detectPlatform } from './Platform';
import { isArticleLink } from './ArticleReader';
import { type LiteDecision, linkWantsPageCapture } from './LiteRunner';
import { canonicalSourceIdentity } from './ArtifactStore';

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
  /**
   * settings.preflightCheckEnabled === false: links go straight to the backend address, the
   * default one included, without asking whether it is there. A backend there may well work.
   */
  sendsUnchecked?: boolean;
  /** This install's own records show a backend finished a job (see backendEverWorked). */
  backendWorked?: boolean;
}

/** The saved settings the facts are read from (data.json and history.json). */
export interface SavedSetupState {
  liteTierEnabled?: boolean;
  backendDirPath?: string;
  preflightCheckEnabled?: boolean;
  history?: ReadonlyArray<{ result?: string; mode?: string }>;
  webhookHistory?: ReadonlyArray<unknown>;
}

/**
 * The install's records show a backend finished a job: a backend result is kept for every job
 * the backend returned (webhookHistory), and info-only runs only ever go to the backend.
 * Light-tier runs leave neither.
 */
export function backendEverWorked(saved: SavedSetupState): boolean {
  if ((saved.webhookHistory?.length ?? 0) > 0) return true;
  const history: ReadonlyArray<{ result?: string; mode?: string } | null> = saved.history ?? [];
  return history.some((entry) => entry?.result === 'success' && entry?.mode === 'info-only');
}

/**
 * The installer wrote the backend folder and its connection, but the backend never came up: the
 * Terminal step was cancelled, the download failed, or Obsidian restarted part way. Docker runs and
 * no container answers on the port, so the settings page offers Install and start again instead
 * of controls for a backend that does not exist. A backend that ever finished a job, Docker being
 * off (nothing can be seen), someone's own container on the port, or a folder the installer did not
 * write (their own compose.yaml) all keep the installed view.
 */
export function installUnfinished(state: {
  installerFolder: string;
  backendDirPath: string;
  docker: 'missing' | 'stopped' | 'running' | undefined;
  hasContainer: boolean;
  backendWorked: boolean;
  /** The folder holds the installer's own script and compose.yaml (see folderOwnedByPlugin). */
  folderOwnedByPlugin: boolean;
  /**
   * The active connection is this folder's backend on this computer; one elsewhere, or another
   * local one, was chosen on purpose.
   */
  localConnection: boolean;
}): boolean {
  return (
    state.folderOwnedByPlugin &&
    state.localConnection &&
    !!state.installerFolder &&
    state.backendDirPath === state.installerFolder &&
    state.docker === 'running' &&
    !state.hasContainer &&
    !state.backendWorked
  );
}

export function setupFactsOf(saved: SavedSetupState, hasBackend: boolean): BackendSetupFacts {
  return {
    liteEnabled: saved.liteTierEnabled !== false,
    hasBackend,
    backendDir: saved.backendDirPath || '',
    sendsUnchecked: saved.preflightCheckEnabled === false,
    backendWorked: backendEverWorked(saved),
  };
}

/**
 * Nothing on this computer points at a backend: no connection, no backend folder, no job a backend
 * finished. Unlike backendNeverSetUp it ignores the light tier and the pre-check, which decide where
 * jobs go, not whether there is anything to start.
 */
export function nothingInstalled(facts: BackendSetupFacts): boolean {
  return !facts.hasBackend && !facts.backendDir.trim() && !facts.backendWorked;
}

/**
 * No backend was ever set up on this install. Any sign of one (a connection, a backend folder,
 * links sent unchecked to the backend address, a job a backend finished) means the person is on
 * the backend path, maybe with it off or still installing: their jobs keep going to it as before.
 * With the light tier switched off the backend is their choice.
 */
export function backendNeverSetUp(facts: BackendSetupFacts): boolean {
  return (
    facts.liteEnabled &&
    !facts.hasBackend &&
    !facts.backendDir.trim() &&
    !facts.sendsUnchecked &&
    !facts.backendWorked
  );
}

/**
 * Where a job goes: the light tier; the backend; with no backend ever set up, a transcript that
 * only lacks a summary model waits for one, and anything else is not queued ('away').
 */
export type JobRoute = 'lite' | 'backend' | 'model' | 'away';

export function routeJob(decision: LiteDecision, neverSetUp: boolean): JobRoute {
  if (decision.lite) return 'lite';
  if (!neverSetUp) return 'backend';
  return decision.why === 'no-key' ? 'model' : 'away';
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
  /** Their local file names, put back where they were typed. */
  files: string[];
  /** Run from a note (the library, a re-run, the extension): there is no box to paste into. */
  fromNote?: boolean;
  /** Info-only mode always needs the backend. */
  infoOnly?: boolean;
  /** Transcript-only mode: the light tier takes a transcript without a summary model. */
  modelFree?: boolean;
  /** Only links from sites the backend does not take either ("Unsupported video platform"). */
  unsupported?: boolean;
  /** Only ordinary web pages, not read because no summary model was ready to write them up. */
  page?: boolean;
  /** Get the extension was chosen: the card now offers to open the video for the shortcut. */
  extensionOpened?: boolean;
  /** Links kept back by Paste a transcript, one at a time: a Start for another item keeps them. */
  heldBack?: boolean;
  /** Exact field values left by Start, before the user could type something else. */
  submitted?: { input: string; files: string };
}

/** The backend takes links from the platforms it knows; any other site it turns down. */
export function backendTakesLink(url: string): boolean {
  return detectPlatform(url) !== 'other';
}

export function describeTurnedAway(
  inputs: VideoInput[],
  mode: ProcessingMode,
  options: { fromNote?: boolean; pagesUnread?: boolean } = {},
): TurnedAway {
  const urls = inputs.map((input) => (input.url || '').trim()).filter(Boolean);
  const files = inputs.flatMap((input) =>
    input.localFiles?.length ? input.localFiles : input.localFile ? [input.localFile] : [],
  );
  const away: TurnedAway = {
    count: inputs.length,
    local: inputs.some((input) => !!input.localFile || !!input.localFiles?.length),
    capture: inputs.some((input) => linkWantsPageCapture(input, true, mode)),
    youtube: urls.some((url) => !!youTubeVideoId(url)),
    urls,
    files,
  };
  if (options.fromNote) away.fromNote = true;
  if (mode === 'info-only') away.infoOnly = true;
  if (mode === 'transcript-only') away.modelFree = true;
  if (!away.local && urls.length > 0 && !urls.some(backendTakesLink)) {
    // Pages the light tier reads once a model is ready are not an unsupported site.
    if (options.pagesUnread && mode !== 'info-only' && urls.every((url) => isArticleLink(url)))
      away.page = true;
    else away.unsupported = true;
  }
  return away;
}

/** Two turned-away sets as one card: notes turned away in a row (a batch, several clicks). */
export function mergeTurnedAway(a: TurnedAway, b: TurnedAway): TurnedAway {
  // The same note clicked again is still one item.
  const seen =
    b.urls.length + b.files.length > 0 &&
    b.urls.every((url) => a.urls.includes(url)) &&
    b.files.every((file) => a.files.includes(file));
  if (seen) return a;
  const merged: TurnedAway = {
    count: a.count + b.count,
    local: a.local || b.local,
    capture: a.capture || b.capture,
    youtube: a.youtube || b.youtube,
    urls: [...a.urls, ...b.urls],
    files: [...a.files, ...b.files],
  };
  if (a.fromNote && b.fromNote) merged.fromNote = true;
  if (a.infoOnly && b.infoOnly) merged.infoOnly = true;
  if (a.modelFree && b.modelFree) merged.modelFree = true;
  if (a.unsupported && b.unsupported) merged.unsupported = true;
  if (a.page && b.page) merged.page = true;
  return merged;
}

/**
 * The extension sent one of the card's videos: that one no longer waits on the card. The card
 * goes once nothing is left on it. A capture for some other video leaves the card as it is.
 */
export function withoutCaptured(away: TurnedAway | null, url: string): TurnedAway | null {
  if (!away) return away;
  const captured = canonicalSourceIdentity({ url });
  if (!captured) return away;
  const urls = away.urls.filter((item) => canonicalSourceIdentity({ url: item }) !== captured);
  if (urls.length === away.urls.length) return away;
  if (urls.length === 0 && away.files.length === 0) return null;
  // Only links left: the card describes those links (a Vimeo link left is unsupported).
  if (away.files.length === 0) return { ...restCard(away, urls), heldBack: away.heldBack };
  return { ...away, urls, count: Math.max(1, away.count - (away.urls.length - urls.length)) };
}

/**
 * What Paste a transcript on the card sets up. One pasted transcript fills one note, so with
 * several links only the first stays in the box and the others stay on the card; a local file
 * leaves its field, because a file in it would be taken before the transcript.
 */
export function pastePlan(away: TurnedAway): {
  link: string | null;
  rest: TurnedAway | null;
  clearFiles: boolean;
} {
  if (away.urls.length > 0 && !away.local) {
    const rest = away.urls.slice(1);
    return {
      link: away.urls[0],
      // The card for the links left describes those links (a Vimeo link left is unsupported,
      // whatever the first one was), in the same mode.
      rest: rest.length > 0 ? { ...restCard(away, rest), heldBack: true } : null,
      clearFiles: false,
    };
  }
  return { link: null, rest: null, clearFiles: true };
}

/** The card after a Start: links held back for a transcript stay until they are sent themselves. */
export function awayAfterSubmit(
  away: TurnedAway | null,
  submittedUrls: readonly string[],
): TurnedAway | null {
  if (!away?.heldBack) return null;
  return submittedUrls.reduce<TurnedAway | null>((left, url) => withoutCaptured(left, url), away);
}

/** A card for the links left of a turned-away set, in the same mode. */
function restCard(away: TurnedAway, urls: string[]): TurnedAway {
  const card = describeTurnedAway(
    urls.map((url) => ({ url })),
    away.infoOnly ? 'info-only' : away.modelFree ? 'transcript-only' : 'summary',
    { fromNote: away.fromNote, pagesUnread: away.page },
  );
  if (away.extensionOpened) card.extensionOpened = true;
  return card;
}

/** The local file field is one line: names separated by commas, each once. */
export function localFilesField(away: TurnedAway | null): string {
  return [...new Set(away?.files ?? [])].join(', ');
}

export type NoBackendAction = 'model' | 'extension' | 'paste' | 'backend';

/**
 * At most three, the most direct first. The extension leads wherever it can send the video: a
 * capture without a summary model waits for one and a click on Start, so Choose a model follows it.
 * A pasted transcript needs the model first, so there choosing it comes first and the paste path
 * waits until the card is drawn again. A note run
 * again has no box to paste into, so only the extension is offered there. A site the backend
 * does not take is offered only the paste box.
 */
export function noBackendActions(away: TurnedAway, modelReady: boolean): NoBackendAction[] {
  // A page only waited for a model; with one chosen, Start again reads it.
  if (away.page) return ['model'];
  // A site the backend does not take: setting one up would not help, only a pasted transcript.
  if (away.unsupported) {
    if (away.fromNote || away.infoOnly) return [];
    return modelReady ? ['paste'] : ['model', 'paste'];
  }
  if (away.infoOnly) return ['backend'];
  const paths: NoBackendAction[] = away.fromNote
    ? away.capture
      ? ['extension']
      : []
    : away.capture
      ? ['extension', 'paste']
      : ['paste'];
  if (paths.length === 0) return ['backend'];
  if (!modelReady) {
    return paths[0] === 'extension'
      ? ['extension', 'model', 'backend']
      : ['model', paths[0], 'backend'];
  }
  return [...paths, 'backend'];
}

/** Whether the card for these offers Choose a model while no model is ready. */
export function asksForModel(away: TurnedAway): boolean {
  return noBackendActions(away, away.modelFree === true).includes('model');
}

/**
 * How far to scroll so a card shows whole below a sticky bar and above whatever floats over the
 * bottom of the view (Obsidian's status bar): 0 when it already does. A card taller than the
 * room left puts its title right under the bar. Positions are relative to the top of the
 * scrolling view.
 */
export function revealOffset(
  card: { top: number; bottom: number },
  viewHeight: number,
  barHeight: number,
  bottomInset = 0,
  gap = 8,
): number {
  const bottom = viewHeight - Math.max(0, bottomInset);
  const room = bottom - barHeight;
  if (card.top >= barHeight && card.bottom <= bottom) return 0;
  if (card.top < barHeight || card.bottom - card.top + 2 * gap > room) {
    return card.top - barHeight - gap;
  }
  return card.bottom - bottom + gap;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** How much of the view's bottom a floating element (the status bar) covers, measured now. */
export function overlayInset(view: Box, overlay: Box | null): number {
  if (!overlay || overlay.right <= overlay.left || overlay.bottom <= overlay.top) return 0;
  const across = overlay.left < view.right && overlay.right > view.left;
  if (!across || overlay.top >= view.bottom || overlay.bottom <= view.top) return 0;
  return Math.min(view.bottom - view.top, view.bottom - Math.max(overlay.top, view.top));
}
