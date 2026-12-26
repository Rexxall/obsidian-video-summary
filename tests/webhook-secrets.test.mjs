// Webhook secrets move from data.json to Obsidian's Keychain without getting lost on the way. The
// Keychain here is a Map with Obsidian's manners: it answers at once and reaches its disk later, or
// never. No real Keychain, vault, network or other program is reachable.
//
// What reading data.json does, for one webhook at its present server.
//   F  the secret in data.json            K  the secret in this device's Keychain
//   M  the mark `secretInKeychain`: true, false (emptied by hand) or absent
//   P  the mark `secretStaysInFile`: a device whose Keychain does not work needs F
//   Proven: K was read after a restart, or nothing says otherwise.
//   Unproven: a note in this device's local storage says K was written and not yet seen again after a
//   restart. The note tells whether the user typed it here or it was copied from F, and has a mark by
//   which K can be checked to be that value ("landed") or an older one the Keychain fell back to.
//
//   F  K  state                          in memory  F becomes  M, P become  why
//   -  -  M true, or known to need one   -          -          true         ask for it, send nothing
//   -  -  M false                        -          -          false        emptied by hand elsewhere
//   -  -  M absent, never needed         -          -          absent       an open server
//   x  -  any                            x          x          as they were copied into K, unproven
//   x  -  K refuses it or lost it        x          x          true, P      this device needs F
//   -  k  proven, M not false            k          -          true         clean
//   -  k  proven, M false                k          -          false        not ours to turn back on
//   -  k  written this run               k          k          absent       F is the only safe copy
//   k  k  written this run               k          k          as they were wait for a restart
//   k  k  landed after a restart         k          -          true         moved
//   k  k  proven long ago, M not true    k          -          true         moved
//   k  k  proven long ago, M true        k          k          as they were an older version entered it
//   k  k  P set by another device        k          k          as they were that device needs F
//   k  k  P set by this device           k          -          true         its Keychain works again
//   x  k  proven                         k          x          as they were keep both, say so once
//   x  k  unproven, typed, landed        k          x          as they were the same: k is the user's
//   x  k  unproven, typed, not landed    x          x          true, P      K fell back; F is newer
//   x  k  unproven, copied               x          x          as they were F was only ever followed
// Saving writes the last F and M. A value typed here goes to K and F; if K refuses it, M and P are set.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import esbuild from 'esbuild';

const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(join(tmpdir(), 'vs-webhook-secrets-'));
const outfile = join(dir, 'harness.mjs');
await esbuild.build({
  entryPoints: [join(root, 'tests/harness/data-safety.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile,
  external: ['electron'],
  alias: { obsidian: join(root, 'tests/harness/obsidian-vault-stub.ts') },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url); globalThis.window ??= globalThis;",
  },
  logLevel: 'silent',
});
const kit = await import(outfile);
test.after(() => rm(dir, { recursive: true, force: true }));

const DATA = 'plugin/data.json';
const URL_A = 'https://n8n.example.com/webhook/a';
const AI = { provider: 'anthropic', model: 'm' };
const settings = (...profiles) => ({
  ai: AI,
  activeWebhookId: 'w1',
  webhookProfiles: profiles.map((profile, index) => ({
    id: `w${index + 1}`,
    name: `W${index + 1}`,
    url: URL_A,
    headerName: 'X-Token',
    secret: '',
    ...profile,
  })),
});

/**
 * One device: its Keychain and its local storage. `disk` and `notesDisk` are what the next start of
 * Obsidian finds.
 */
function keychain({ persists = true, writes = true, absent = false } = {}) {
  const chain = { disk: new Map(), notesDisk: new Map(), persists, writes, absent };
  Object.assign(chain, { memory: new Map(), notes: new Map(), changed: () => undefined });
  chain.flush = () => {
    chain.disk = new Map(chain.memory);
    chain.notesDisk = new Map(chain.notes);
  };
  chain.start = () => {
    chain.memory = new Map(chain.disk);
    chain.notes = new Map(chain.notesDisk);
    return {
      getSecret: (id) => chain.memory.get(id) ?? null,
      setSecret: (id, secret) => {
        if (!chain.writes) {
          chain.changed();
          throw new Error('Secure storage is not available.');
        }
        assert.match(id, /^[a-z0-9-]{1,64}$/);
        chain.memory.set(id, secret);
        if (chain.persists === true) chain.disk.set(id, secret);
        chain.changed();
      },
      listSecrets: () => [...chain.memory.keys()],
      on: () => ({}),
    };
  };
  chain.loadNote = (key) => JSON.parse(chain.notes.get(key) ?? 'null');
  chain.saveNote = (key, value) => {
    if (value === null) chain.notes.delete(key);
    else chain.notes.set(key, JSON.stringify(value));
    if (chain.persists !== 'later') chain.notesDisk = new Map(chain.notes);
  };
  chain.values = () => [...chain.memory.values()].filter(Boolean);
  return chain;
}

let runs = 0;
/** A data.json that syncs between devices, counting the writes. */
const shared = (value) => ({ text: JSON.stringify(value), writes: 0 });
const profileOf = (file, index = 0) => JSON.parse(file.text).webhookProfiles[index];

/** The plugin started on a device: its data.json is the shared one, its Keychain its own. */
async function start(file, chain) {
  const memory = kit.memoryVault();
  // Every start is another run of Obsidian.
  Object.defineProperty(performance, 'timeOrigin', { value: (runs += 1), configurable: true });
  if (chain) {
    const store = chain.start();
    if (!chain.absent) memory.app.secretStorage = store;
    memory.app.loadLocalStorage = chain.loadNote;
    memory.app.saveLocalStorage = chain.saveNote;
  }
  const { read, exists } = memory.adapter;
  memory.adapter.read = async (path) => (path === DATA ? file.text : read(path));
  memory.adapter.exists = async (path) => path === DATA || exists(path);
  memory.adapter.list = async () => ({ files: [], folders: [] });
  const made = Object.assign(Object.create(kit.VideoSummaryPlugin.prototype), {
    app: memory.app,
    manifest: { id: 'video-summary', dir: 'plugin', version: '0.0.0' },
    settingsWriteBlocked: false,
    historyWriteBlocked: false,
    historyOnlyInSettings: false,
    settingsCheckTimer: null,
    historySaveTimer: null,
    saveWarned: false,
    settingTab: null,
    queueHistorySave: () => undefined,
    checkSettingsSaved: () => undefined,
    initializeApiInstance: () => undefined,
    saveData: async (value) => {
      file.text = JSON.stringify(value);
      file.writes += 1;
    },
  });
  if (chain) {
    chain.changed = () => made.webhookSecrets.refresh(made.settings?.webhookProfiles ?? []);
  }
  await made.loadSettings();
  return { made, profile: () => made.settings.webhookProfiles[0] };
}

test('a plain-text secret leaves data.json only after a later start finds it in the Keychain', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const chain = keychain();
  const first = await start(file, chain);
  await first.made.saveSettings();
  assert.equal(first.profile().secret, 'S3CRET');
  assert.deepEqual(chain.values(), ['S3CRET']);
  assert.equal(profileOf(file).secret, 'S3CRET');

  const second = await start(file, chain);
  assert.equal(second.profile().secret, 'S3CRET');
  assert.doesNotMatch(file.text, /S3CRET/);
  const third = await start(file, chain);
  assert.equal(third.profile().secret, 'S3CRET');
  assert.equal(third.made.webhookSecretMissing(), false);
});

test('a Keychain that fails never costs the secret', async () => {
  // None at all (older Obsidian), one that refuses, one that never reaches its disk.
  for (const chain of [null, keychain({ writes: false }), keychain({ persists: false })]) {
    const file = shared(settings({ secret: 'S3CRET' }));
    for (let run = 0; run < 3; run++) {
      const { made, profile } = await start(file, chain);
      assert.equal(profile().secret, 'S3CRET');
      await made.saveSettings();
      assert.equal(profileOf(file).secret, 'S3CRET');
    }
  }
});

test('a secret typed in settings survives a Keychain that loses it', async () => {
  const file = shared(settings({ secret: 'old' }));
  const chain = keychain();
  await start(file, chain);
  const { made, profile } = await start(file, chain);
  assert.equal(profileOf(file).secret, '');
  chain.persists = false;
  profile().secret = 'new';
  await made.saveSettings();
  assert.equal(profileOf(file).secret, 'new');

  chain.disk.clear();
  assert.equal((await start(file, chain)).profile().secret, 'new');
});

test('emptying a secret empties it in the Keychain too, and nothing asks for it', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const chain = keychain();
  await start(file, chain);
  const { made, profile } = await start(file, chain);
  profile().secret = '';
  assert.equal(made.webhookSecretMissing(), false);
  await made.saveSettings();
  assert.deepEqual(chain.values(), []);
  const later = await start(file, chain);
  assert.equal(later.profile().secret, '');
  assert.equal(later.made.webhookSecretMissing(), false);
});

test('another device is told to enter the secret and sends nothing without it', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const mac = keychain();
  await start(file, mac);
  await start(file, mac);

  const phone = keychain();
  const { made, profile } = await start(file, phone);
  await made.saveSettings();
  assert.equal(made.webhookSecretMissing(), true);
  assert.equal(made.hasBackend(), true);
  assert.equal(profileOf(file).secretInKeychain, true);

  profile().secret = 'S3CRET';
  await made.saveSettings();
  assert.equal(made.webhookSecretMissing(), false);
  assert.deepEqual(phone.values(), ['S3CRET']);
  assert.equal((await start(file, mac)).profile().secret, 'S3CRET');
});

test('no request leaves without the secret it needs', async () => {
  const sent = [];
  const original = kit.VideoSummaryAPI.nativeRequest;
  kit.VideoSummaryAPI.nativeRequest = async (request) => {
    sent.push(request);
    return { status: 200, text: '{"ok":true}', headers: {} };
  };
  try {
    const api = Object.create(kit.VideoSummaryAPI.prototype);
    Object.assign(api, { webhookUrl: URL_A, timeout: 1000 });
    api.setWebhookAuth({ headerName: 'X-Token', secret: '', missing: true });
    assert.equal((await api.diagnose(50)).fault, 'no-secret');
    const answer = await api.checkBackend(false);
    assert.match(answer.error, /Keychain|钥匙串/);
    assert.equal(sent.length, 0);

    // A server that never asked for one still gets its requests.
    api.setWebhookAuth({ headerName: 'X-Token', secret: '' });
    await api.checkBackend(false);
    assert.equal(sent.length, 1);
  } finally {
    kit.VideoSummaryAPI.nativeRequest = original;
  }
});

/** A version from before the Keychain: what it reads is all it knows, and it saves it back whole. */
function olderDevice(file) {
  const device = { settings: null };
  device.start = () => (device.settings = JSON.parse(file.text));
  device.save = () => {
    file.text = JSON.stringify(device.settings);
    file.writes += 1;
  };
  device.start();
  return device;
}

test('a new and an older version sharing data.json do not wipe each other', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const old = olderDevice(file);
  const chain = keychain();
  await start(file, chain);
  let mac = await start(file, chain);
  assert.equal(profileOf(file).secret, '');

  // Restarted, the older one finds nothing and saves that: the Keychain here is not touched.
  old.start();
  old.save();
  await mac.made.onExternalSettingsChange();
  assert.equal(mac.profile().secret, 'S3CRET');

  // Entered again over there, it stays for the older one however often the new one saves or starts.
  old.settings.webhookProfiles[0].secret = 'S3CRET';
  old.save();
  await mac.made.onExternalSettingsChange();
  await mac.made.saveSettings();
  mac = await start(file, chain);
  await mac.made.saveSettings();
  old.start();
  assert.equal(old.settings.webhookProfiles[0].secret, 'S3CRET');

  // Updated, that device moves it to its own Keychain and data.json is clean.
  const updated = keychain();
  await start(file, updated);
  assert.equal((await start(file, updated)).profile().secret, 'S3CRET');
  assert.doesNotMatch(file.text, /S3CRET/);
});

test('a different secret from another device replaces neither copy', async () => {
  const file = shared(settings({ secret: 'mine' }));
  const old = olderDevice(file);
  const chain = keychain();
  await start(file, chain);
  const mac = await start(file, chain);
  old.settings.webhookProfiles[0].secret = 'theirs';
  old.save();
  await mac.made.onExternalSettingsChange();
  await mac.made.saveSettings();
  assert.equal(mac.profile().secret, 'mine');
  assert.equal(profileOf(file).secret, 'theirs');
  assert.equal((await start(file, chain)).profile().secret, 'mine');

  // Typing one here settles it.
  mac.profile().secret = 'newest';
  await mac.made.saveSettings();
  assert.equal(profileOf(file).secret, 'newest');
});

test('hearing of a change writes nothing, so devices do not answer each other for ever', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const a = await start(file, keychain());
  const b = await start(file, keychain());
  const before = file.writes;
  for (let round = 0; round < 5; round++) {
    await a.made.onExternalSettingsChange();
    await b.made.onExternalSettingsChange();
  }
  assert.equal(file.writes, before);
});

test("an address changed on another device does not take this device's secret along", async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const chain = keychain();
  await start(file, chain);
  const mac = await start(file, chain);
  const change = async (url) => {
    const data = JSON.parse(file.text);
    data.webhookProfiles[0].url = url;
    delete data.webhookProfiles[0].secretInKeychain;
    file.text = JSON.stringify(data);
    await mac.made.onExternalSettingsChange();
    return mac.profile().secret;
  };
  assert.equal(await change('https://n8n.example.org/webhook/a'), '');
  assert.equal(await change('http://n8n.example.com/webhook/a'), '');
  assert.equal(await change('https://n8n.example.com:8443/webhook/b'), 'S3CRET');
});

test('a changed address keeps to the rule: same server, or empty and back', async () => {
  const file = shared(settings({ url: 'http://127.0.0.1:5678/webhook/a', secret: 'S3CRET' }));
  const chain = keychain();
  await start(file, chain);
  let { made, profile } = await start(file, chain);
  await made.changeWebhookAddress(profile(), 'http://localhost:5679/webhook/a');
  assert.equal(profile().secret, 'S3CRET');
  await made.changeWebhookAddress(profile(), '');
  assert.doesNotMatch(file.text, /S3CRET/);
  ({ made, profile } = await start(file, chain));
  assert.equal(profile().secret, 'S3CRET');
  await made.changeWebhookAddress(profile(), 'https://other.example.org/webhook/a');
  assert.equal(profile().secret, '');
  assert.equal(made.webhookSecretMissing(), false);
  // The secret of the server left behind is still that server's.
  await made.changeWebhookAddress(profile(), 'http://127.0.0.1:5678/webhook/a');
  assert.equal(profile().secret, 'S3CRET');
});

test('two webhooks on one server keep a secret each; a deleted one takes its own along', async () => {
  const file = shared(settings({ secret: 'one' }, { secret: 'two' }));
  const chain = keychain();
  await start(file, chain);
  const { made } = await start(file, chain);
  const [first, second] = made.settings.webhookProfiles;
  assert.deepEqual([first.secret, second.secret], ['one', 'two']);
  assert.doesNotMatch(file.text, /"(one|two)"/);
  made.settings.webhookProfiles = [first];
  made.forgetWebhookSecret(second);
  await made.saveSettings();
  assert.deepEqual(chain.values(), ['one']);
});

test('a key added in the Keychain page or read late by Obsidian is taken over', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const chain = keychain();
  await start(file, chain);
  await start(file, chain);
  const [name] = chain.disk.keys();
  const phone = keychain();
  const { made, profile } = await start(file, phone);
  assert.equal(made.webhookSecretMissing(), true);
  phone.memory.set(name, 'S3CRET');
  assert.equal(made.webhookSecrets.refresh(made.settings.webhookProfiles), true);
  assert.equal(profile().secret, 'S3CRET');
  assert.equal(made.webhookSecretMissing(), false);
  await made.saveSettings();
  assert.doesNotMatch(file.text, /S3CRET/);
});

/** What an older version or a sync does to the secret in data.json. */
const putInFile = (file, change) => {
  const data = JSON.parse(file.text);
  Object.assign(data.webhookProfiles[0], change);
  file.text = JSON.stringify(data);
};

test('before its first restart a device follows a secret changed elsewhere, down to the last letter', async () => {
  const file = shared(settings({ secret: 'old' }));
  const chain = keychain();
  let { made, profile } = await start(file, chain);
  for (const typed of ['n', 'ne', 'new']) {
    putInFile(file, { secret: typed });
    await made.onExternalSettingsChange();
    await made.saveSettings();
    assert.equal(profileOf(file).secret, typed);
    assert.equal(profile().secret, typed);
  }
  // The same when it was changed while this device was off.
  putInFile(file, { secret: 'newer' });
  ({ made, profile } = await start(file, chain));
  await made.saveSettings();
  assert.equal(profile().secret, 'newer');
  assert.equal(profileOf(file).secret, 'newer');
});

test('a value typed here is not given up for one from another device, and neither is that one', async () => {
  const file = shared(settings({ secret: 'old' }));
  const chain = keychain();
  await start(file, chain);
  let { made, profile } = await start(file, chain);
  profile().secret = 'typed';
  await made.saveSettings();
  putInFile(file, { secret: 'old' });
  await made.onExternalSettingsChange();
  await made.saveSettings();
  assert.equal(profile().secret, 'typed');
  assert.equal(profileOf(file).secret, 'old');
  ({ made, profile } = await start(file, chain));
  assert.equal(profile().secret, 'typed');
});

test('a device without a working Keychain keeps its secret in data.json beside one that has one', async () => {
  for (const broken of [
    keychain({ absent: true }),
    keychain({ writes: false }),
    keychain({ persists: false }),
  ]) {
    const file = shared(settings({ secret: 'S3CRET' }));
    const good = keychain();
    await start(file, good);
    for (let round = 0; round < 3; round++) {
      const { made, profile } = await start(file, broken);
      // The first time a Keychain forgets is found out only at the next start.
      if (profile().secret === '' && round <= 1) {
        assert.equal(made.webhookSecretMissing(), true);
        profile().secret = 'S3CRET';
      }
      assert.equal(profile().secret, 'S3CRET');
      await made.saveSettings();
      if (round === 0 && !broken.absent && broken.writes) await start(file, broken);
      const other = await start(file, good);
      await other.made.saveSettings();
      assert.equal(other.profile().secret, 'S3CRET');
    }
    assert.equal(profileOf(file).secret, 'S3CRET');
    assert.equal(profileOf(file).secretInKeychain, true);
    assert.equal(profileOf(file).secretStaysInFile, true);
  }
});

test('a device that joins later leaves the secret another one needs in data.json', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const broken = keychain({ absent: true });
  await start(file, broken);
  const joined = keychain();
  for (let round = 0; round < 3; round++) await start(file, joined);
  assert.deepEqual(joined.values(), ['S3CRET']);
  assert.equal((await start(file, broken)).profile().secret, 'S3CRET');
});

test('a Keychain that works again takes the secret out of data.json', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const chain = keychain({ writes: false });
  await start(file, chain);
  chain.writes = true;
  await start(file, chain);
  const { profile } = await start(file, chain);
  assert.equal(profile().secret, 'S3CRET');
  assert.doesNotMatch(file.text, /S3CRET/);
});

test('a new secret the Keychain did not keep is not replaced by the one it still has', async () => {
  for (const failure of ['quits before it is saved', 'refuses it']) {
    const file = shared(settings({ secret: 'old' }));
    const chain = keychain();
    await start(file, chain);
    let { made, profile } = await start(file, chain);
    if (failure === 'refuses it') chain.writes = false;
    else chain.persists = false;
    profile().secret = 'new';
    await made.saveSettings();
    await made.saveSettings();
    assert.equal(profile().secret, 'new', failure);
    assert.equal(profileOf(file).secret, 'new', failure);
    await made.onExternalSettingsChange();
    assert.equal(profile().secret, 'new', failure);
    ({ made, profile } = await start(file, chain));
    await made.saveSettings();
    assert.equal(profile().secret, 'new', failure);
    assert.equal(profileOf(file).secret, 'new', failure);
  }
});

test('reloading the plugin does not count as a restart of Obsidian', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const chain = keychain();
  const { made } = await start(file, chain);
  const run = performance.timeOrigin;
  made.secretsOfWebhooks = undefined;
  await made.loadSettings();
  assert.equal(performance.timeOrigin, run);
  assert.equal(profileOf(file).secret, 'S3CRET');
});

test('an address changed and changed back still asks for the secret', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const mac = keychain();
  await start(file, mac);
  await start(file, mac);
  const phone = keychain();
  for (const restart of [false, true]) {
    let { made, profile } = await start(file, phone);
    assert.equal(made.webhookSecretMissing(), true);
    await made.changeWebhookAddress(profile(), 'https://other.example.org/webhook/a');
    assert.equal(made.webhookSecretMissing(), false);
    if (restart) ({ made, profile } = await start(file, phone));
    await made.changeWebhookAddress(profile(), URL_A);
    assert.equal(made.webhookSecretMissing(), true);
    assert.equal(profileOf(file).secretInKeychain, true);
  }
  // Emptied by hand on a device that has it, nobody asks any more.
  const { made, profile } = await start(file, mac);
  profile().secret = '';
  await made.saveSettings();
  assert.equal((await start(file, phone)).made.webhookSecretMissing(), false);
});

test('https changed to http and back finds the secret again, or asks for it', async () => {
  const file = shared(settings({ secret: 'S3CRET' }));
  const mac = keychain();
  await start(file, mac);
  await start(file, mac);
  const plain = URL_A.replace('https:', 'http:');
  for (const [chain, secret] of [
    [mac, 'S3CRET'],
    [keychain(), ''],
  ]) {
    const { made, profile } = await start(file, chain);
    await made.changeWebhookAddress(profile(), plain);
    assert.equal(profile().secret, '');
    await made.changeWebhookAddress(profile(), URL_A);
    assert.equal(profile().secret, secret);
    assert.equal(made.webhookSecretMissing(), !secret);
  }
});

test('a difference is told once', async () => {
  const file = shared(settings({ secret: 'mine' }));
  const chain = keychain();
  await start(file, chain);
  await start(file, chain);
  const told = [];
  const original = kit.VideoSummaryPlugin.prototype.tellSecretsDiffer;
  kit.VideoSummaryPlugin.prototype.tellSecretsDiffer = (profiles) => told.push(profiles.length);
  try {
    putInFile(file, { secret: 'theirs' });
    for (let round = 0; round < 3; round++) {
      const { made } = await start(file, chain);
      await made.onExternalSettingsChange();
    }
    assert.deepEqual(told, [1]);
    putInFile(file, { secret: 'theirs again' });
    await start(file, chain);
    assert.deepEqual(told, [1, 1]);
  } finally {
    kit.VideoSummaryPlugin.prototype.tellSecretsDiffer = original;
  }
});

test('no secret, mark of one or part of one is kept in local storage', async () => {
  const chain = keychain();
  await start(shared(settings({ secret: 'S3CRET-VALUE' })), chain);
  assert.ok(chain.notes.size > 0);
  assert.doesNotMatch(JSON.stringify([...chain.notes]), /S3CRET|VALUE/);
});

test('random devices: the last secret entered is never gone, none goes to another server', async () => {
  const SERVERS = ['https://one.example.com/webhook/a', 'https://two.example.org/webhook/a'];
  const kinds = [
    { persists: 'later' },
    { persists: 'later' },
    { absent: true },
    { writes: false, persists: 'later' },
    { persists: false },
  ];
  const coverage = {};
  const count = (what) => (coverage[what] = (coverage[what] ?? 0) + 1);
  for (let seed = 1; seed <= 400; seed++) {
    let state = seed * 7919;
    const random = (limit) => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 8) % limit;
    };
    const log = [];
    const context = () => `seed ${seed}\n${log.join('\n')}\n${file.text}`;
    const file = shared(settings({ url: SERVERS[0], secret: 'v0' }));
    const owner = new Map([['v0', SERVERS[0]]]);
    /** The last secret entered; `clobbered`: a device that had not seen it saved over data.json. */
    let last = { value: 'v0', device: null, clobbered: false };
    let version = 0;
    const devices = Array.from({ length: 2 + random(2) }, (_, index) => ({
      name: `d${index}`,
      chain: keychain(kinds[random(kinds.length)]),
      seen: 0,
      // Servers it knows to need a secret, and those it still knows after a crash.
      demanded: new Set(),
      remembered: new Set(),
    }));
    const older = { name: 'older', settings: null, seen: 0 };
    const address = () => profileOf(file).url;
    const wrote = (device, before) => {
      if (file.text === before) return;
      if (device.seen !== version && last && !holds(file.text)) last.clobbered = true;
      device.seen = version += 1;
    };
    const holds = (text) => !!last && JSON.parse(text).webhookProfiles[0].secret === last.value;
    const boot = async (device) => {
      const before = file.text;
      device.seen = version;
      device.live = await start(file, device.chain);
      wrote(device, before);
    };
    const hear = async (device) => {
      if (device.seen === version) return;
      device.seen = version;
      await device.live.made.onExternalSettingsChange();
    };
    const check = (device) => {
      if (!device.live) return;
      const { made, profile } = device.live;
      const { url, secret } = profile();
      if (secret) {
        assert.equal(owner.get(secret), url, `${device.name} sends ${secret}\n${context()}`);
        device.demanded.add(url);
      } else if (made.webhookSecretMissing(profile())) {
        device.demanded.add(url);
        count('asked');
      } else {
        assert.ok(!device.demanded.has(url), `${device.name} sends unsigned\n${context()}`);
      }
    };
    for (let step = 0; step < 40; step++) {
      const device = devices[random(devices.length)];
      const action = random(12);
      const before = file.text;
      if (action === 0) {
        // Changes on the older version: entering a secret, or saving what it read long ago.
        if (!older.settings || random(2)) {
          older.settings = JSON.parse(file.text);
          older.seen = version;
        }
        const profile = older.settings.webhookProfiles[0];
        if (random(2)) {
          profile.secret = `v${owner.size}`;
          owner.set(profile.secret, profile.url);
          last = { value: profile.secret, device: null, clobbered: false };
          older.seen = version;
          count('typed on the older version');
        }
        log.push(`older saves ${profile.secret || '-'} for ${profile.url}`);
        file.text = JSON.stringify(older.settings);
        wrote(older, before);
      } else if (!device.live) {
        log.push(`${device.name} starts`);
        await boot(device);
      } else if (action === 1) {
        log.push(`${device.name} quits`);
        device.live = null;
        if (device.chain.persists === 'later') device.demanded = new Set(device.remembered);
        count('quit');
      } else if (action === 2) {
        log.push(`${device.name} Keychain reaches its disk`);
        if (device.chain.persists === 'later') {
          device.chain.flush();
          device.remembered = new Set(device.demanded);
        }
      } else if (action <= 5) {
        await hear(device);
        const profile = device.live.profile();
        if (!profile.url) continue;
        profile.secret = `v${owner.size}`;
        owner.set(profile.secret, profile.url);
        last = { value: profile.secret, device, clobbered: false };
        log.push(`${device.name} types ${profile.secret} for ${profile.url}`);
        await device.live.made.saveSettings();
        wrote(device, before);
        count('typed');
      } else if (action === 6) {
        await hear(device);
        const profile = device.live.profile();
        const url = SERVERS[SERVERS[0] === profile.url ? 1 : 0];
        log.push(`${device.name} moves to ${url}`);
        // As before the Keychain: a changed address gives up the secret of the server left.
        last = null;
        await device.live.made.changeWebhookAddress(profile, url);
        wrote(device, before);
        count('moved');
      } else if (action === 7) {
        // Saves without having heard of the latest change: sync is not instant.
        log.push(`${device.name} saves, ${device.seen === version ? 'up to date' : 'behind'}`);
        await device.live.made.saveSettings();
        wrote(device, before);
      } else {
        log.push(`${device.name} hears`);
        await hear(device);
        if (random(2)) await device.live.made.saveSettings();
        wrote(device, before);
      }
      devices.forEach(check);
      if (!last) continue;
      const kept = (chain) => [...chain.disk.values()].includes(last.value);
      // Overwritten in data.json before its own device could keep it, it is lost as any setting is.
      if (last.clobbered && !(last.device && kept(last.device.chain))) {
        count('overwritten unseen');
        last = null;
        continue;
      }
      const somewhere =
        holds(file.text) || devices.some(({ chain }) => !chain.absent && kept(chain));
      assert.ok(somewhere, `${last.value} is gone\n${context()}`);
      count('held');
      assert.ok(address());
    }
  }
  for (const what of ['asked', 'quit', 'typed', 'typed on the older version', 'moved', 'held']) {
    assert.ok(coverage[what] > 200, `${what}: ${coverage[what]}`);
  }
});
