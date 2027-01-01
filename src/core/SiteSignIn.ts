/**
 * Signing in to video sites inside Obsidian. The sign-in lives in the web viewer's own storage, where
 * the players in the side panel find it; the plugin looks
 * only at whether a sign-in is there, and never keeps or sends it.
 */
import type { App } from 'obsidian';

import { desktopRequire } from '../utils/desktop';
import { safeExternalHttpUrl } from '../utils/SafeExternalUrl';

export interface SignInSite {
  name: string;
  /** Opened to sign in, or to look when already signed in. */
  url: string;
  /** A cookie this site sets only for someone signed in. */
  cookie?: { url: string; name: string };
}

export const PLAYER_SITES: SignInSite[] = [
  {
    name: 'YouTube',
    url: 'https://www.youtube.com/account',
    cookie: { url: 'https://www.youtube.com', name: 'SAPISID' },
  },
  {
    name: 'Bilibili',
    url: 'https://passport.bilibili.com/login',
    cookie: { url: 'https://www.bilibili.com', name: 'DedeUserID' },
  },
];

interface Remote {
  session: {
    fromPartition(name: string): {
      cookies: { get(filter: { url: string; name: string }): Promise<unknown[]> };
    };
  };
}

/** Where Obsidian's web viewer keeps its sign-ins; undefined where it has none. */
export const signInPartition = (app: App) =>
  (app as { getWebviewPartition?: () => string }).getWebviewPartition?.();

/** Whether that cookie is there, looked up on this computer; undefined when it cannot be told. */
export async function isSignedIn(app: App, { cookie }: SignInSite): Promise<boolean | undefined> {
  const partition = signInPartition(app);
  const remote = (desktopRequire('electron') as { remote?: Remote } | undefined)?.remote;
  if (!cookie || !partition || !remote) return undefined;
  const found = await remote.session.fromPartition(partition).cookies.get(cookie);
  return found.length > 0;
}

/** Opens the address in Obsidian's web viewer; false when that core plugin is off. */
export async function openInWebViewer(app: App, url: string): Promise<boolean> {
  const { internalPlugins } = app as {
    internalPlugins?: { getEnabledPluginById(id: string): unknown };
  };
  if (!internalPlugins?.getEnabledPluginById('webviewer')) return false;
  await app.workspace
    .getLeaf('tab')
    .setViewState({ type: 'webviewer', active: true, state: { url, navigate: true } });
  return true;
}

/** What someone typed as a site ("x.com", a whole link), as the address of its front page. */
export function siteAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  const url = safeExternalHttpUrl(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  return url ? `${new URL(url).origin}/` : null;
}
