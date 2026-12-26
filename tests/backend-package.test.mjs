import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

import {
  buildCredentials,
  fillWorkflow,
  cleanOverrides,
  mergeOverrides,
  parseEnv,
  publicStatus,
  resolveConfig,
} from '../backend/init/configure.mjs';
import {
  CREDENTIALS,
  WORKFLOW_IDS,
  buildSpeechWorkflow,
  runJoinTranscriptNode,
} from '../tools/backend-workflow.mjs';
import { DEFAULT_WORKFLOW_PATH, MEDIA_RUNNER_PROGRAM } from '../tools/upgrade-workflow-v3.mjs';

const TOKEN = 'a'.repeat(48);
const FAKE_KEY = 'fixture-key-not-real';

function mainWorkflow() {
  return JSON.parse(readFileSync(DEFAULT_WORKFLOW_PATH, 'utf8'));
}

function codeOf(workflow, name) {
  const node = workflow.nodes.find((candidate) => candidate.name === name);
  assert.ok(node, `Missing node: ${name}`);
  return node.parameters.jsCode;
}

function runCode(code, items, nodes = {}) {
  const $input = { all: () => items, first: () => items[0] };
  const $ = (name) => {
    if (!(name in nodes)) return { isExecuted: false, first: () => ({ json: {} }) };
    const list = nodes[name];
    return { isExecuted: true, first: () => list[0], all: () => list, item: list[0] };
  };
  return vm.runInNewContext(`(function ($input, $) {\n${code}\n})`, { Buffer })($input, $);
}

test('.env parsing ignores comments and keeps values with symbols', () => {
  const env = parseEnv(
    [
      '# comment',
      'VS_WEBHOOK_TOKEN=abc',
      'VS_CHAT_MODEL="deepseek-flash"  ',
      "export VS_SPEECH_MODEL='FunAudioLLM/SenseVoiceSmall'",
      'VS_CHAT_API_KEY=sk-x=y # trailing note',
      'lowercase=ignored',
    ].join('\n'),
  );
  assert.deepEqual(env, {
    VS_WEBHOOK_TOKEN: 'abc',
    VS_CHAT_MODEL: 'deepseek-flash',
    VS_SPEECH_MODEL: 'FunAudioLLM/SenseVoiceSmall',
    VS_CHAT_API_KEY: 'sk-x=y',
  });
});

test('config defaults to DeepSeek and SiliconFlow and image reading reuses the speech key', () => {
  const config = resolveConfig({ VS_WEBHOOK_TOKEN: TOKEN, VS_SPEECH_API_KEY: FAKE_KEY });
  assert.equal(config.chat.base, 'https://api.deepseek.com');
  assert.equal(config.chat.model, 'deepseek-flash');
  assert.equal(config.chat.key, '');
  assert.equal(config.speech.base, 'https://api.siliconflow.cn/v1');
  assert.equal(config.speech.model, 'FunAudioLLM/SenseVoiceSmall');
  assert.equal(config.vision.base, config.speech.base);
  assert.equal(config.vision.key, FAKE_KEY);

  const status = publicStatus(config);
  assert.deepEqual(status.chat, {
    configured: false,
    model: 'deepseek-flash',
    host: 'api.deepseek.com',
  });
  assert.doesNotMatch(JSON.stringify(status), new RegExp(FAKE_KEY));
});

test('config rejects a missing token and values that could break out of the workflow', () => {
  assert.throws(() => resolveConfig({}), /VS_WEBHOOK_TOKEN/);
  assert.throws(
    () => resolveConfig({ VS_WEBHOOK_TOKEN: TOKEN, VS_CHAT_BASE_URL: 'https://x.com/"+$env' }),
    /VS_CHAT_BASE_URL/,
  );
  assert.throws(
    () => resolveConfig({ VS_WEBHOOK_TOKEN: TOKEN, VS_CHAT_MODEL: "a'); process.exit(1); ('" }),
    /VS_CHAT_MODEL/,
  );
  assert.throws(
    () => resolveConfig({ VS_WEBHOOK_TOKEN: TOKEN, VS_CHAT_API_KEY: 'two words' }),
    /VS_CHAT_API_KEY/,
  );
});

test('filled workflows carry models and URLs but never keys', () => {
  const config = resolveConfig({
    VS_WEBHOOK_TOKEN: TOKEN,
    VS_CHAT_BASE_URL: 'https://api.siliconflow.cn/v1/',
    VS_CHAT_MODEL: 'deepseek-ai/DeepSeek-V4.1-Flash',
    VS_CHAT_API_KEY: FAKE_KEY,
    VS_SPEECH_API_KEY: `${FAKE_KEY}-speech`,
  });
  for (const workflow of [mainWorkflow(), buildSpeechWorkflow()]) {
    const filled = JSON.stringify(fillWorkflow(workflow, config));
    assert.doesNotMatch(filled, /__VS_[A-Z_]+__|VS_BACKEND_CONFIG/);
    assert.doesNotMatch(filled, new RegExp(FAKE_KEY));
    assert.doesNotMatch(filled, new RegExp(TOKEN));
  }
  const filled = fillWorkflow(mainWorkflow(), config);
  const model = filled.nodes.find((node) => node.name === 'Model: Chat');
  assert.equal(model.parameters.model.value, 'deepseek-ai/DeepSeek-V4.1-Flash');
  const summary = filled.nodes.find((node) => node.name === 'Set: Summary');
  const artifact = summary.parameters.assignments.assignments.find(
    (item) => item.name === 'artifact',
  );
  assert.match(artifact.value, /backend: 'n8n', model: 'deepseek-ai\/DeepSeek-V4\.1-Flash'/);
  const health = filled.nodes.find((node) => node.name === 'Health: Chat Models');
  assert.equal(health.parameters.url, 'https://api.siliconflow.cn/v1/models');
  const speech = fillWorkflow(buildSpeechWorkflow(), config).nodes.find(
    (node) => node.name === 'Speech to Text',
  );
  assert.equal(speech.parameters.url, 'https://api.siliconflow.cn/v1/audio/transcriptions');
});

test('credentials use the ids the workflows reference', () => {
  const config = resolveConfig({ VS_WEBHOOK_TOKEN: TOKEN, VS_CHAT_API_KEY: FAKE_KEY });
  const credentials = buildCredentials(config);
  assert.deepEqual(
    credentials.map(({ id, type }) => ({ id, type })),
    Object.values(CREDENTIALS).map(({ id, type }) => ({ id, type })),
  );
  const webhook = credentials.find((credential) => credential.id === CREDENTIALS.webhook.id);
  assert.deepEqual(webhook.data, { name: 'X-Video-Summary-Token', value: TOKEN });
  const speech = credentials.find((credential) => credential.id === CREDENTIALS.speech.id);
  assert.equal(speech.data.value, 'Bearer not-configured');
});

/** Pull named helper functions out of the media runner and run them in a fresh context. */
function runnerFunctions(...names) {
  const source = names
    .map((name) => {
      const match = MEDIA_RUNNER_PROGRAM.match(
        new RegExp(`(async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n {2}\\}\\n`),
      );
      assert.ok(match, `${name} not found in the media runner`);
      return match[0];
    })
    .join('\n');
  return vm.runInNewContext(`${source}\n({ ${names.join(', ')} })`);
}

const SELECTOR_HELPERS = ['normalizeLanguage', 'languageBase', 'scriptLanguage'];

test('Bilibili uses the subtitle in the spoken language, never danmaku or a translation', () => {
  const { selectBilibiliSubtitle } = runnerFunctions(...SELECTOR_HELPERS, 'selectBilibiliSubtitle');
  const pick = (title, ...keys) =>
    selectBilibiliSubtitle({
      title,
      subtitles: Object.fromEntries(keys.map((key) => [key, [{ ext: 'srt' }]])),
    });
  assert.equal(pick('三遍读论文', 'danmaku', 'ai-zh', 'zh-Hans'), 'zh-Hans');
  assert.equal(pick('三遍读论文', 'danmaku', 'ai-en', 'ai-zh'), 'ai-zh');
  assert.equal(pick('How to read a paper', 'danmaku', 'ai-en', 'ai-zh'), 'ai-en');
  assert.equal(pick('三遍读论文', 'danmaku', 'ai-en'), 'ai-en', 'a lone AI track is the original');
  assert.equal(pick('', 'danmaku', 'ai-en', 'ai-ja'), '', 'unknown original: transcribe instead');
  assert.equal(pick('三遍读论文', 'danmaku'), '');
});

test('TikTok uses the original caption, never a machine translation, before transcribing', () => {
  const { selectTikTokSubtitle } = runnerFunctions(...SELECTOR_HELPERS, 'selectTikTokSubtitle');
  const info = (...keys) => ({
    subtitles: Object.fromEntries(keys.map((key) => [key, [{ ext: 'vtt' }]])),
  });
  const page = (textLanguage, ...captions) => ({
    textLanguage,
    captions: captions.map(([LanguageCodeName, Source]) => ({ LanguageCodeName, Source })),
  });
  assert.equal(
    selectTikTokSubtitle(
      info('eng-US', 'cmn-Hans-CN'),
      page('en', ['eng-US', 'ASR'], ['cmn-Hans-CN', 'MT']),
    ),
    'eng-US',
  );
  assert.equal(
    selectTikTokSubtitle(info('jpn-JP', 'eng-US'), page('ja', ['eng-US', 'MT'], ['jpn-JP', 'ASR'])),
    'jpn-JP',
  );
  assert.equal(
    selectTikTokSubtitle(info('eng-US'), page('en', ['eng-US', 'MT'])),
    '',
    'only a translation: transcribe the audio instead',
  );
  assert.equal(
    selectTikTokSubtitle(info('eng-US'), null),
    'eng-US',
    'a lone track is the original',
  );
  assert.equal(selectTikTokSubtitle(info('eng-US', 'cmn-Hans-CN'), null), '');
  assert.match(
    MEDIA_RUNNER_PROGRAM,
    /\['youtube', 'bilibili', 'tiktok'\]\.includes\(validated\.platform\)/,
  );
});

test('Bilibili media is fetched by ranges, which its hosts accept', () => {
  const platformArgs = MEDIA_RUNNER_PROGRAM.match(/function platformArgs[\s\S]*?\n {2}\}\n/)[0];
  assert.match(platformArgs, /=== 'bilibili'[\s\S]*'--http-chunk-size',\s*'10M'/);
});

test('cookie upload keeps only lines for the chosen platform and rejects other formats', () => {
  const code = codeOf(mainWorkflow(), 'Code: Prepare Cookie File');
  const upload = (platform, cookies) =>
    runCode(code, [{ json: { body: { metadata: { platform, cookies } } } }]);
  const text = [
    '# Netscape HTTP Cookie File',
    '.bilibili.com\tTRUE\t/\tTRUE\t1893456000\tSESSDATA\tfixture',
    '.example.com\tTRUE\t/\tFALSE\t1893456000\tother\tvalue',
    '#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t1893456000\tbili_jct\tfixture2',
  ].join('\n');
  const [item] = upload('bilibili', text);
  assert.equal(item.json.count, 2);
  assert.equal(item.json.fileName, '/home/node/cookies/bilibili_cookies.txt');
  const written = Buffer.from(item.binary.data.data, 'base64').toString('utf8');
  assert.doesNotMatch(written, /example\.com/);
  assert.match(written, /SESSDATA\tfixture/);

  assert.throws(() => upload('../../etc', text), /Unsupported cookie platform/);
  assert.throws(() => upload('bilibili', 'SESSDATA=abc; bili_jct=def'), /Netscape/);
  assert.throws(
    () => upload('youtube', '.bilibili.com\tTRUE\t/\tTRUE\t1\tSESSDATA\tx'),
    /No youtube cookies/,
  );
});

test('health report explains what is configured without leaking anything secret', () => {
  const code = codeOf(mainWorkflow(), 'Code: Health Report').replace(
    '/* VS_BACKEND_CONFIG */ null',
    JSON.stringify({
      chat: { configured: true, model: 'deepseek-flash', host: 'api.deepseek.com' },
      speech: {
        configured: false,
        model: 'FunAudioLLM/SenseVoiceSmall',
        host: 'api.siliconflow.cn',
      },
      vision: { configured: false, model: 'Qwen/Qwen3-VL-8B-Instruct', host: 'api.siliconflow.cn' },
    }),
  );
  const probe = { json: { stdout: JSON.stringify({ tools: { ytDlp: '2026.10.26' } }) } };
  const [basic] = runCode(code, [probe], { 'CMD: Health Probe': [probe] });
  assert.equal(basic.json.workflow.version, '3.1.0');
  assert.equal(basic.json.backend.chat.checked, false);

  const [deep] = runCode(code, [probe], {
    'CMD: Health Probe': [probe],
    'Health: Chat Models': [
      {
        json: {
          statusCode: 200,
          body: { data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] },
        },
      },
    ],
    'Health: Speech to Text': [
      { json: { error: 'Authorization failed - please check your credentials' } },
    ],
  });
  assert.equal(deep.json.backend.chat.ok, true);
  assert.equal(deep.json.backend.chat.modelListed, true);
  assert.equal(deep.json.backend.speech.ok, false);
  assert.match(deep.json.backend.speech.error, /Authorization failed/);
});

test('speech-to-text joins chunks in order, strips model tags and keeps rough timing', () => {
  const parts = [
    {
      json: {
        path: '/home/node/files/stt-0123456789ab/part-000.mp3',
        start: 0,
        end: 600,
        workdir: '/home/node/files/stt-0123456789ab',
      },
    },
    { json: { path: '/home/node/files/stt-0123456789ab/part-001.mp3', start: 600, end: 742.5 } },
  ];
  const [result] = runJoinTranscriptNode(
    {
      all: () => [{ json: { text: '<|zh|><|NEUTRAL|>第一段。' } }, { json: { text: '第二段。' } }],
    },
    () => ({ all: () => parts }),
  );
  assert.equal(result.json.full_transcript, '第一段。\n第二段。');
  assert.equal(result.json.timing_quality, 'estimated');
  assert.equal(result.json.transcript_source, 'asr');
  assert.deepEqual(
    result.json.video_segments.map(({ start, end }) => [start, end]),
    [
      [0, 600],
      [600, 742.5],
    ],
  );
  assert.equal(result.json.workdir, '/home/node/files/stt-0123456789ab');
});

test('speech workflow commands only accept container paths and its own working folders', () => {
  const workflow = buildSpeechWorkflow();
  assert.equal(workflow.id, WORKFLOW_IDS.speech);
  const split = workflow.nodes.find((node) => node.name === 'CMD: Split Audio').parameters.command;
  const clean = workflow.nodes.find((node) => node.name === 'CMD: Clean Up').parameters.command;
  const evaluate = (expression, json) =>
    vm.runInNewContext(expression.replace(/^=\{\{|\}\}$/g, ''), { $json: json });
  assert.throws(() => evaluate(split, { audio_file_path: '/etc/passwd' }), /inside the container/);
  const command = evaluate(split, { audio_file_path: "/home/node/uploads/课程 01 (it's).mp3" });
  assert.match(command, / [A-Za-z0-9._~%-]+$/);
  assert.doesNotMatch(command.split(' ').pop(), /['()]/);
  assert.throws(
    () => evaluate(clean, { workdir: '/home/node/files' }),
    /Unexpected working folder/,
  );
  assert.match(
    evaluate(clean, { workdir: '/home/node/files/stt-0123456789ab' }),
    /stt-0123456789ab$/,
  );
});

test('start scripts parse, keep Windows-readable encoding and never echo keys', async () => {
  const { spawnSync } = await import('node:child_process');
  const { statSync } = await import('node:fs');
  const sh = new URL('../backend/vs-backend.sh', import.meta.url);
  assert.equal(spawnSync('bash', ['-n', sh.pathname]).status, 0);
  assert.ok(statSync(sh).mode & 0o111, 'vs-backend.sh must be executable');
  assert.ok(statSync(new URL('../backend/start-mac.command', import.meta.url)).mode & 0o111);

  const ps1 = readFileSync(new URL('../backend/vs-backend.ps1', import.meta.url));
  assert.deepEqual([...ps1.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'PowerShell 5.1 needs a UTF-8 BOM');
  const cmd = readFileSync(new URL('../backend/start-windows.cmd', import.meta.url), 'utf8');
  assert.match(cmd, /\r\n/, 'cmd files need CRLF line endings');

  const script = readFileSync(sh, 'utf8');
  assert.match(script, /read -rs value/, 'keys are read without echo');
  assert.doesNotMatch(script, /echo[^\n]*API_KEY/);
});

test('the backend pulls the prebuilt image for this version and builds only as a fallback', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const { version } = JSON.parse(read('../package.json'));
  const compose = read('../backend/compose.yaml');
  assert.ok(
    compose.includes(`image: \${VS_IMAGE:-ghcr.io/rexxall/video-summary-backend:${version}}`),
    'compose pulls the image published for this plugin version',
  );
  assert.match(compose, /^\s+build:\n\s+context: \./m, 'compose can still build locally');

  const pinned = /node:\d+\.\d+\.\d+-alpine\d+\.\d+@sha256:[0-9a-f]{64}/;
  assert.match(read('../backend/Dockerfile'), pinned, 'Dockerfile base image is pinned');
  assert.match(compose, pinned, 'compose base image is pinned');
  assert.match(read('../backend/Dockerfile'), /ARG N8N_VERSION=\d+\.\d+\.\d+\n/);

  for (const script of [read('../backend/vs-backend.sh'), read('../backend/vs-backend.ps1')]) {
    assert.match(script, /pull n8n/, 'start scripts try the prebuilt image first');
    assert.match(script, /build (--pull )?n8n|build "\$@" n8n/, 'and build when the pull fails');
    assert.match(script, /up -d --no-build/);
    assert.doesNotMatch(script, /__IMAGE_SIZE__/, 'image size is filled in');
  }

  const release = read('../.github/workflows/release.yml');
  assert.match(release, /arch: amd64\n\s+runner: ubuntu-24\.04\n/);
  assert.match(release, /arch: arm64\n\s+runner: ubuntu-24\.04-arm\n/);
  assert.doesNotMatch(release, /setup-qemu/, 'no emulated build: it crashed at random');
  assert.match(release, /provenance: mode=max/);
  assert.match(release, /actions\/attest-build-provenance/);
  assert.match(release, /needs: backend-image/);
});

test('the model and keys the plugin hands over win over .env, and .env stays the fallback', () => {
  const env = {
    VS_WEBHOOK_TOKEN: TOKEN,
    VS_CHAT_API_KEY: 'env-chat-key',
    VS_CHAT_MODEL: 'qwen-plus',
    VS_SPEECH_API_KEY: 'env-speech-key',
  };
  // Nothing handed over: exactly the .env backend.
  assert.deepEqual(resolveConfig(mergeOverrides(env, {})), resolveConfig(env));

  const config = resolveConfig(
    mergeOverrides(env, {
      chat: { key: 'plugin-chat-key', base: 'https://api.deepseek.com', model: 'deepseek-flash' },
      speech: { key: '' },
    }),
  );
  assert.equal(config.chat.key, 'plugin-chat-key');
  assert.equal(config.chat.model, 'deepseek-flash');
  assert.equal(config.speech.key, 'env-speech-key', 'an empty value leaves .env in charge');

  // Only base, model and key per service are ever stored; anything else is dropped.
  assert.deepEqual(
    cleanOverrides({
      chat: { key: ' k ', extra: 'x', model: 42 },
      token: 'nope',
      VS_WEBHOOK_TOKEN: 'nope',
      speech: 'not an object',
    }),
    { chat: { key: 'k' } },
  );
  // A handed-over value goes through the same checks as .env.
  assert.throws(
    () => resolveConfig(mergeOverrides(env, { chat: { model: "a'); process.exit(1); ('" } })),
    /VS_CHAT_MODEL/,
  );
});

test('apply never prints a key: not when it stores it, not when it rejects the input', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'vs-apply-'));
  const CHAT_KEY = 'sk-chat-SECRET-0123456789abcdef';
  const SPEECH_KEY = 'sk-speech-SECRET-fedcba9876543210';
  try {
    writeFileSync(join(dir, 'config.env'), `VS_WEBHOOK_TOKEN=${TOKEN}\n`);
    const apply = (input) =>
      spawnSync(
        process.execPath,
        [new URL('../backend/init/configure.mjs', import.meta.url).pathname, 'apply'],
        {
          input: JSON.stringify(input),
          encoding: 'utf8',
          env: {
            ...process.env,
            VS_CONFIG_FILE: join(dir, 'config.env'),
            VS_STATE_DIR: join(dir, 'state'),
          },
        },
      );

    // Everything the container log would receive is stdout plus stderr.
    const stored = apply({
      chat: { key: CHAT_KEY, base: 'https://api.deepseek.com', model: 'deepseek-flash' },
      speech: { key: SPEECH_KEY },
    });
    assert.equal(stored.status, 0, stored.stderr);
    const printed = stored.stdout + stored.stderr;
    assert.equal(printed.includes(CHAT_KEY), false);
    assert.equal(printed.includes(SPEECH_KEY), false);
    assert.doesNotMatch(printed, /SECRET/);
    assert.deepEqual(JSON.parse(stored.stdout).chat, {
      configured: true,
      model: 'deepseek-flash',
      host: 'api.deepseek.com',
    });
    const file = join(dir, 'state', 'overrides.json');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).chat.key, CHAT_KEY);
    assert.equal(
      statSync(file).mode & 0o777,
      0o600,
      'only the container user can read the stored keys',
    );

    // A rejected model name, a rejected key and unreadable input: the message names the field, not the value.
    for (const bad of [
      { chat: { key: CHAT_KEY, model: 'bad model name' } },
      { chat: { key: `${CHAT_KEY} with spaces` } },
    ]) {
      const rejected = apply(bad);
      assert.equal(rejected.status, 1);
      assert.doesNotMatch(rejected.stdout + rejected.stderr, /SECRET/);
      assert.match(rejected.stderr, /VS_CHAT_(MODEL|API_KEY)/);
    }
    const garbled = spawnSync(
      process.execPath,
      [new URL('../backend/init/configure.mjs', import.meta.url).pathname, 'apply'],
      {
        input: `{"chat":{"key":"${CHAT_KEY}"`,
        encoding: 'utf8',
        env: {
          ...process.env,
          VS_CONFIG_FILE: join(dir, 'config.env'),
          VS_STATE_DIR: join(dir, 'state'),
        },
      },
    );
    assert.equal(garbled.status, 1);
    assert.doesNotMatch(garbled.stdout + garbled.stderr, /SECRET/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nothing the start-up import logs can contain a key', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../backend/init/configure.mjs', import.meta.url), 'utf8');
  // Every log line is built from publicStatus (model and host) or from fixed text.
  const logged = [...source.matchAll(/\blog\(([^;]*)\);/g)].map((match) => match[1]);
  assert.ok(logged.length >= 3);
  for (const argument of logged) assert.doesNotMatch(argument, /\.key\b|apiKey|token|secret/i);
  assert.doesNotMatch(source, /console\.(log|error|warn)/);
  const status = publicStatus(
    resolveConfig({
      VS_WEBHOOK_TOKEN: TOKEN,
      VS_CHAT_API_KEY: 'sk-chat-SECRET',
      VS_SPEECH_API_KEY: 'sk-speech-SECRET',
    }),
  );
  assert.doesNotMatch(JSON.stringify(status), /SECRET/);
});

test('reasoning models get no temperature, other models keep it', () => {
  const base = { VS_WEBHOOK_TOKEN: TOKEN, VS_CHAT_API_KEY: FAKE_KEY };
  const temperature = (model) =>
    fillWorkflow(mainWorkflow(), resolveConfig({ ...base, VS_CHAT_MODEL: model })).nodes.find(
      (node) => node.name === 'Model: Chat',
    ).parameters.options.temperature;
  assert.equal(temperature('deepseek-flash'), 0.4);
  assert.equal(temperature('gpt-6.1-sol'), undefined);
});
