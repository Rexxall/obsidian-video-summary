// Webhook secrets move from data.json to Obsidian's Keychain without getting lost on the way. The
// Keychain here is a Map with Obsidian's manners: it answers at once and reaches its disk later, or
// never. No real Keychain, vault, network or other program is reachable.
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

/** One device's Keychain; `disk` is what the next start of Obsidian finds. */
function keychain({ persists = true, writes = true } = {}) {
  const chain = { disk: new Map(), persists, writes, memory: new Map() };
  chain.start = () => {
    chain.memory = new Map(chain.disk);
    return {
      getSecret: (id) => chain.memory.get(id) ?? null,
      setSecret: (id, secret) => {
        if (!chain.writes) throw new Error('Secure storage is not available.');
        assert.match(id, /^[a-z0-9-]{1,64}$/);
        chain.memory.set(id, secret);
        if (chain.persists) chain.disk.set(id, secret);
      },
      listSecrets: () => [...chain.memory.keys()],
      on: () => ({}),
    };
  };
  chain.values = () => [...chain.memory.values()].filter(Boolean);
  return chain;
}

/** A data.json that syncs between devices, counting the writes. */
const shared = (value) => ({ text: JSON.stringify(value), writes: 0 });
const profileOf = (file, index = 0) => JSON.parse(file.text).webhookProfiles[index];

/** The plugin started on a device: its data.json is the shared one, its Keychain its own. */
async function start(file, chain) {
  const memory = kit.memoryVault();
  if (chain) memory.app.secretStorage = chain.start();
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
