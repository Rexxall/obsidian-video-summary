/**
 * Where a webhook's secret lives: in Obsidian's Keychain, which stays on this device, instead of
 * data.json, which syncs with the vault.
 *
 * Obsidian saves the Keychain in the background and reports a failure only to the console, so a value
 * read back right after writing proves nothing. The copy in data.json therefore stays until a later
 * start of Obsidian finds the secret in the Keychain. Until then a note in local storage says what is
 * still to be proved. Every case is listed in the table on top of tests/webhook-secrets.test.mjs.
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

/** This device's local storage, for notes that hold no secret. */
export interface NoteStore {
  load(key: string): unknown;
  save(key: string, note: object | null): void;
}

/** What this device remembers about one Keychain name. */
interface Note {
  /** Written to the Keychain and not yet seen there after a restart. */
  unproven?: {
    /** The run of Obsidian that wrote it. */
    run: string;
    /** Recognizes the value, so an older one the Keychain fell back to is told apart. */
    mark: string;
    /** Entered by the user here; otherwise copied from data.json, and data.json is followed. */
    typed: boolean;
  };
  /** The Keychain failed here, so this device asked for the secret to stay in data.json. */
  fileCopy?: boolean;
  /** The server is known to need a secret. */
  needed?: boolean;
  /** The last difference between data.json and the Keychain the user was told of. */
  told?: string;
}

interface Held {
  /** Keychain name for the server the secret was found or saved for. */
  name: string;
  /** The secret as last read or saved; another value in the profile was typed since. */
  known: string;
  /** What data.json holds: the secret until the Keychain has proved to keep it, then nothing. */
  onDisk: string;
  /**
   * In data.json, `secretInKeychain`: true when the server needs a secret, false when it was emptied
   * by hand. Next to a secret, true says that an older version entered it there.
   */
  marked: boolean | undefined;
  /** In data.json, `secretStaysInFile`: a device without a working Keychain needs it there. */
  pinned: boolean;
  /** The Keychain did not take the secret, so what it has is older. */
  refused?: boolean;
}

export class WebhookSecrets {
  private readonly held = new Map<string, Held>();
  private readonly notes = new Map<string, Note>();

  constructor(
    private readonly store: SecretStore | undefined,
    private readonly noteStore?: NoteStore,
    /** Tells a restart of Obsidian from the plugin being turned off and on. */
    private readonly run = String(performance.timeOrigin),
  ) {}

  /**
   * Fills in the secrets of profiles as read from data.json. `save` is true when data.json should be
   * written again; `differing` are profiles whose secret in data.json is not the one kept here, each
   * difference once.
   */
  load(profiles: WebhookProfile[]): { save: boolean; differing: WebhookProfile[] } {
    let save = false;
    const differing: WebhookProfile[] = [];
    this.held.clear();
    for (const profile of profiles) {
      const inFile = profile.secret;
      const { secretInKeychain: wasMarked, secretStaysInFile: wasPinned = false } = profile;
      if (this.loadOne(profile)) differing.push(profile);
      const held = this.held.get(profile.id);
      if (held?.onDisk !== inFile || held.marked !== wasMarked || held.pinned !== wasPinned) {
        save = true;
      }
    }
    return { save, differing };
  }

  /** true when the user should hear that data.json has another secret. */
  private loadOne(profile: WebhookProfile): boolean {
    const inFile = profile.secret;
    const wasMarked = profile.secretInKeychain;
    const pinned = !!inFile && !!profile.secretStaysInFile;
    const names = this.names(profile);
    const [name = ''] = names;
    const found = this.find(profile);
    const { unproven } = this.note(name);
    const thisRun = unproven?.run === this.run;
    const landed = !!found && !!unproven && isMarkOf(unproven.mark, found.secret);
    // A restart shows what the Keychain really kept.
    if (unproven && !thisRun) this.change(name, { unproven: undefined });
    if (unproven && !thisRun && !landed) this.change(name, { fileCopy: true });
    if (inFile || found || wasMarked) this.change(name, { needed: true });

    if (!found) {
      if (inFile) {
        this.held.set(profile.id, { name, known: '', onDisk: inFile, marked: wasMarked, pinned });
        this.keep(profile, false);
        return false;
      }
      if (wasMarked === false) this.change(name, { needed: undefined });
      const marked = wasMarked ?? (this.needed(names) || undefined);
      this.held.set(profile.id, { name, known: '', onDisk: '', marked, pinned: false });
      return false;
    }

    const { secret } = found;
    if (inFile && inFile !== secret && unproven && !(unproven.typed && landed)) {
      // Never proved to be kept, and data.json has something else: that is the newer one.
      this.held.set(profile.id, { name, known: '', onDisk: inFile, marked: wasMarked, pinned });
      this.keep(profile, false);
      return false;
    }
    profile.secret = secret;
    const held: Held = { name, known: secret, onDisk: inFile, marked: wasMarked, pinned };
    this.held.set(profile.id, held);
    if (inFile && inFile !== secret) {
      const difference = `${inFile}\n${secret}`;
      const { told } = this.note(name);
      if (told && isMarkOf(told, difference)) return false;
      this.change(name, { told: markOf(difference) });
      return true;
    }
    if (thisRun) {
      if (!inFile) {
        held.onDisk = secret;
        held.pinned = !!this.note(name).fileCopy;
        held.marked = held.pinned || undefined;
      }
      return false;
    }
    // Kept. The copy in data.json goes, unless it is there for another device: one without a Keychain,
    // or an older version, whose secret only the device that has just moved it takes out.
    const forOthers = pinned || (wasMarked && !unproven);
    if (inFile && forOthers && !this.note(name).fileCopy) return false;
    held.onDisk = '';
    held.pinned = false;
    if (inFile || wasMarked !== false) held.marked = true;
    this.change(name, { fileCopy: undefined });
    return false;
  }

  /** The profiles as data.json should hold them. Secrets typed since the last call go to the Keychain. */
  forDisk(profiles: WebhookProfile[]): WebhookProfile[] {
    return profiles.map((profile) => {
      const held = this.held.get(profile.id);
      const moved = !!held?.name && !this.names(profile).includes(held.name);
      if (!held || profile.secret !== held.known || moved) this.keep(profile, true);
      const { onDisk = '', marked, pinned } = this.held.get(profile.id) ?? {};
      const saved: WebhookProfile = { ...profile, secret: onDisk };
      delete saved.secretInKeychain;
      delete saved.secretStaysInFile;
      if (pinned) saved.secretStaysInFile = true;
      if (marked !== undefined) saved.secretInKeychain = marked;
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
    return !!held && !profile.secret && !held.known && held.marked === true;
  }

  /** The address is another server now; one known here to need a secret still does. */
  serverChanged(profile: WebhookProfile): void {
    const marked = this.needed(this.names(profile)) || undefined;
    this.held.set(profile.id, { name: '', known: '', onDisk: '', marked, pinned: false });
  }

  /** Takes over what was changed in Obsidian's own Keychain page; true when a profile changed. */
  refresh(profiles: WebhookProfile[]): boolean {
    let changed = false;
    for (const profile of profiles) {
      const held = this.held.get(profile.id);
      const found = this.find(profile);
      if (!held || !found || held.refused) continue;
      if (profile.secret !== held.known || found.secret === held.known) continue;
      if (held.onDisk && held.onDisk === held.known) held.onDisk = found.secret;
      if (this.note(held.name).unproven) this.wrote(held.name, found.secret, true);
      held.known = found.secret;
      profile.secret = found.secret;
      changed = true;
    }
    return changed;
  }

  forget(profile: WebhookProfile): void {
    for (const name of this.names(profile)) this.clear(name);
    this.held.delete(profile.id);
  }

  /** Saves the profile's secret; `typed` here, or else copied from data.json. */
  private keep(profile: WebhookProfile, typed: boolean): void {
    const { secret } = profile;
    const names = this.names(profile);
    const [name = ''] = names;
    const before = this.held.get(profile.id);
    if (!secret) {
      // Emptied by hand, unless only the address changed: then the old server's secret stays.
      const emptied = !!before?.known && names.includes(before.name);
      if (emptied) for (const each of names) this.clear(each);
      const marked = emptied ? false : this.needed(names) || undefined;
      this.held.set(profile.id, { name, known: '', onDisk: '', marked, pinned: false });
      return;
    }
    const wanted = !!before?.pinned && !!before.onDisk;
    const held: Held = {
      name,
      known: secret,
      onDisk: secret,
      marked: typed ? wanted || undefined : before?.marked,
      pinned: wanted,
      // Until it is there: Obsidian tells of the change while it is being saved.
      refused: true,
    };
    this.held.set(profile.id, held);
    if (!name) return;
    this.change(name, { needed: true });
    if (this.store) {
      try {
        if (this.store.getSecret(name) !== secret) {
          this.wrote(name, secret, typed);
          this.store.setSecret(name, secret);
        }
        held.refused = this.store.getSecret(name) !== secret;
      } catch {
        // No Keychain on this computer: the secret stays in data.json, as before.
      }
    }
    if (held.refused) {
      if (!wanted) this.change(name, { fileCopy: true });
      held.marked = true;
      held.pinned = true;
      return;
    }
    const { unproven, fileCopy } = this.note(name);
    if (unproven) {
      if (typed) this.wrote(name, secret, true);
      if (fileCopy) held.marked = held.pinned = true;
    } else {
      if (!wanted) held.onDisk = '';
      held.marked = true;
    }
  }

  private clear(name: string): void {
    this.notes.set(name, {});
    this.noteStore?.save(name, null);
    try {
      if (this.store?.getSecret(name)) this.store.setSecret(name, '');
    } catch {
      // Nothing was kept there.
    }
  }

  private wrote(name: string, secret: string, typed: boolean): void {
    this.change(name, { unproven: { run: this.run, mark: markOf(secret), typed } });
  }

  private needed(names: string[]): boolean {
    return names.some((name) => this.note(name).needed);
  }

  private note(name: string): Note {
    let note = this.notes.get(name);
    if (!note) {
      const stored = name ? this.noteStore?.load(name) : null;
      note = stored && typeof stored === 'object' ? stored : {};
      this.notes.set(name, note);
    }
    return note;
  }

  private change(name: string, change: { [Key in keyof Note]: Note[Key] | undefined }): void {
    if (!name) return;
    const before = JSON.stringify(this.note(name));
    const note = JSON.parse(JSON.stringify({ ...this.note(name), ...change })) as Note;
    this.notes.set(name, note);
    if (JSON.stringify(note) !== before) this.noteStore?.save(name, note);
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

/**
 * Recognizes a value without telling it: four characters of a salted hash fit one value in a million,
 * so they single out no secret.
 */
function markOf(value: string, salt = Math.random().toString(36).slice(2, 8)): string {
  return `${salt}:${hash(`${salt}\n${value}`).slice(-4)}`;
}

function isMarkOf(mark: string, value: string): boolean {
  return markOf(value, mark.split(':')[0]) === mark;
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
