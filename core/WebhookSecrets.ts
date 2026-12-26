/**
 * Where a webhook's secret lives: in Obsidian's Keychain, which stays on this device, instead of
 * data.json, which syncs with the vault.
 *
 * Obsidian saves the Keychain in the background and reports a failure only to the console, so a value
 * read back right after writing proves nothing. The copy in data.json therefore stays until a later
 * start of Obsidian finds the secret in the Keychain.
 *
 * A name is bound to the profile and the server. An address changed on another device to someone
 * else's server finds no secret here, so none is sent there.
 */
import type { WebhookProfile } from '../types';
import { isLocalEndpoint } from './BackendHealth';

/** The two calls of Obsidian's SecretStorage used here. */
export interface SecretStore {
  getSecret(id: string): string | null;
  setSecret(id: string, secret: string): void;
}

interface Held {
  /** Keychain name the secret was found or saved under. */
  name: string;
  /** The secret as last read or saved; another value in the profile was typed since. */
  known: string;
  /** What data.json holds: the secret until the Keychain has proved to keep it, then nothing. */
  onDisk: string;
  /** data.json says the secret is in the Keychain of the device that saved it. */
  marked: boolean;
}

export class WebhookSecrets {
  private readonly held = new Map<string, Held>();
  /** Names saved since Obsidian started: not yet known to outlast it. */
  private readonly unproven = new Set<string>();

  constructor(private readonly store: SecretStore | undefined) {}

  /**
   * Fills in the secrets of profiles as read from data.json. `save` is true when data.json should be
   * written again; `differing` are profiles whose secret in data.json is not the one kept here.
   */
  load(profiles: WebhookProfile[]): { save: boolean; differing: WebhookProfile[] } {
    let save = false;
    const differing: WebhookProfile[] = [];
    this.held.clear();
    for (const profile of profiles) {
      const inFile = profile.secret;
      const marked = profile.secretInKeychain === true;
      const found = this.find(profile);
      if (!found) {
        this.held.set(profile.id, { name: '', known: '', onDisk: inFile, marked });
        // Takes a secret found in data.json into the Keychain.
        if (inFile) this.keep(profile);
      } else {
        const proven = !this.unproven.has(found.name);
        let held: Held;
        if (inFile && proven && (marked || inFile !== found.secret)) {
          // An older version on another device put it there and has no other place for it.
          held = { name: found.name, known: found.secret, onDisk: inFile, marked };
          if (inFile !== found.secret) differing.push(profile);
        } else {
          held = {
            name: found.name,
            known: found.secret,
            onDisk: proven ? '' : found.secret,
            marked: proven,
          };
        }
        this.held.set(profile.id, held);
        profile.secret = found.secret;
      }
      const now = this.held.get(profile.id);
      if (now && (now.onDisk !== inFile || now.marked !== marked)) save = true;
    }
    return { save, differing };
  }

  /** The profiles as data.json should hold them. Secrets typed since the last call go to the Keychain. */
  forDisk(profiles: WebhookProfile[]): WebhookProfile[] {
    return profiles.map((profile) => {
      const held = this.held.get(profile.id);
      const moved = !!held?.name && !this.names(profile).includes(held.name);
      if (!held || profile.secret !== held.known || moved) this.keep(profile);
      const { onDisk = '', marked = false } = this.held.get(profile.id) ?? {};
      const saved: WebhookProfile = { ...profile, secret: onDisk };
      delete saved.secretInKeychain;
      if (marked) saved.secretInKeychain = true;
      return saved;
    });
  }

  /** The secret this device keeps for the profile's server, after its address changed. */
  lookUp(profile: WebhookProfile): string {
    return this.find(profile)?.secret ?? '';
  }

  /** The server asks for a secret that only another device has. */
  missing(profile: WebhookProfile | undefined): boolean {
    const held = profile && this.held.get(profile.id);
    return !!held && !profile.secret && !held.known && held.marked;
  }

  /** The address is another server now: whether that one asks for a secret is not known. */
  serverChanged(profile: WebhookProfile): void {
    const held = this.held.get(profile.id);
    if (held) Object.assign(held, { name: '', known: '', onDisk: '', marked: false });
  }

  /** Takes over what was changed in Obsidian's own Keychain page; true when a profile changed. */
  refresh(profiles: WebhookProfile[]): boolean {
    let changed = false;
    for (const profile of profiles) {
      const held = this.held.get(profile.id);
      const found = this.find(profile);
      if (!held || !found || profile.secret !== held.known || found.secret === held.known) continue;
      if (held.onDisk === held.known) held.onDisk = held.marked ? '' : found.secret;
      Object.assign(held, { name: found.name, known: found.secret });
      profile.secret = found.secret;
      changed = true;
    }
    return changed;
  }

  forget(profile: WebhookProfile): void {
    for (const name of this.names(profile)) this.clear(name);
    this.held.delete(profile.id);
  }

  private keep(profile: WebhookProfile): void {
    const { secret } = profile;
    const names = this.names(profile);
    const before = this.held.get(profile.id);
    if (!secret) {
      // Emptied by hand, unless only the address changed: then the old server's secret stays.
      if (before?.known && names.includes(before.name)) for (const name of names) this.clear(name);
      this.held.set(profile.id, { name: '', known: '', onDisk: '', marked: false });
      return;
    }
    const held: Held = { name: '', known: secret, onDisk: secret, marked: false };
    // Set first: Obsidian tells of the change while it is being saved.
    this.held.set(profile.id, held);
    const [name] = names;
    if (!this.store || !name) return;
    try {
      if (this.store.getSecret(name) !== secret) {
        this.unproven.add(name);
        this.store.setSecret(name, secret);
        if (this.store.getSecret(name) !== secret) return;
      }
      held.name = name;
      if (!this.unproven.has(name)) Object.assign(held, { onDisk: '', marked: true });
    } catch {
      // No Keychain on this computer: the secret stays in data.json, as before.
    }
  }

  private clear(name: string): void {
    try {
      if (this.store?.getSecret(name)) {
        this.unproven.add(name);
        this.store.setSecret(name, '');
      }
    } catch {
      // Nothing was kept there.
    }
  }

  private find(profile: WebhookProfile): { name: string; secret: string } | null {
    for (const name of this.names(profile)) {
      try {
        const secret = this.store?.getSecret(name);
        if (secret) return { name, secret };
      } catch {
        return null;
      }
    }
    return null;
  }

  /** Keychain names for the profile's server: where to save first, then where else to look. */
  private names(profile: WebhookProfile): string[] {
    const address = (profile.url || profile.secretServer || '').trim();
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return [];
    }
    if (!url.hostname) return [];
    const host = isLocalEndpoint(address) ? 'localhost' : url.hostname.toLowerCase();
    const readable = host.replace(/[^a-z0-9]+/g, '-').slice(0, 30);
    const name = (scheme: string) =>
      `video-summary-${readable}-${hash(`${profile.id}\n${scheme}\n${host}`)}`;
    // A secret given for http may go on to https of the same host, never the other way.
    return url.protocol === 'https:' ? [name('https'), name('http')] : [name('http')];
  }
}

/** Tells names apart that read alike (cyrb53, not for security). */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
