import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import test from 'node:test';

import {
  DEFAULT_WORKFLOW_PATH,
  MEDIA_RUNNER_PROGRAM,
  SHORT_LINK_PROGRAM,
  VIDEO_HOST_GROUPS,
  VIDEO_SHORT_LINK_HOSTS,
  createGuardedHttp,
  createGuardedLookup,
  createRedirectRequest,
  expandShortLink,
  failureDetail,
  isPrivateAddress,
  needsCookiesMessage,
  runValidateVideoUrlNode,
  shapeResultResponse,
  upgradeWorkflow,
  validateWorkflow,
} from '../tools/upgrade-workflow-v3.mjs';
import { COOKIE_PLATFORMS } from '../tools/backend-workflow.mjs';

const workflow = upgradeWorkflow(JSON.parse(readFileSync(DEFAULT_WORKFLOW_PATH, 'utf8')));
/** What the parent commit (5aa3093) answered; see the file's `source`. */
const parent = JSON.parse(
  readFileSync(
    new URL('./fixtures/backend-responses/parent-5aa3093.json', import.meta.url),
    'utf8',
  ),
);
const node = (name) => {
  const found = workflow.nodes.find((candidate) => candidate.name === name);
  assert.ok(found, `Missing node: ${name}`);
  return found;
};
const targets = (from, kind = 'main') =>
  (workflow.connections[from]?.[kind] || []).map((branch) =>
    (branch || []).map((edge) => edge.node),
  );
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Run a Code node the way n8n's task runner does: no URL global, `$` with all()/first(). */
function runCode(name, inputItems, contexts = {}) {
  const sandbox = {
    require: (id) => (id === 'url' ? { URL } : assert.fail(`require(${id})`)),
    Buffer,
    $: (nodeName) => {
      const items = contexts[nodeName] || [];
      return { all: () => items, first: () => items[0], item: items[0] };
    },
  };
  const run = vm.runInNewContext(
    `(function ($input) {\n${node(name).parameters.jsCode}\n})`,
    sandbox,
  );
  return plain(run({ all: () => plain(inputItems) }));
}

const screenItem = (json) => runCode('Code: Validate Video URL', [{ json }])[0].json;
const request = (metadata, extra = {}) => ({
  headers: { host: '127.0.0.1:5678' },
  params: {},
  query: {},
  body: { name: 'Note', metadata, content: '', ...extra },
});
const screen = (link) => screenItem(request({ link, mode: 'summary', language: 'en' }));

/** Evaluate a `={{ … }}` parameter with n8n's $json / $input stand-ins. */
function evaluate(expression, { json = {}, items = [] } = {}) {
  assert.match(expression, /^=\{\{[\s\S]*\}\}$/);
  const body = expression.slice(3, -2).trim();
  return vm.runInNewContext(`(${body})`, {
    $json: json,
    $input: { all: () => items.map((item) => ({ json: item })) },
    JSON,
    String,
    Number,
    Array,
    Object,
  });
}

function setNodeOutput(name, json) {
  return Object.fromEntries(
    node(name).parameters.assignments.assignments.map((assignment) => [
      assignment.name,
      evaluate(assignment.value, { json }),
    ]),
  );
}

/* ------------------------------------------------------------------ the link gate */

test('an unsupported or malformed link gets link_error and a 4xx status instead of throwing', () => {
  const unsupported = screen('https://www.example.com/watch?v=1');
  assert.deepEqual(unsupported.link_error, {
    ok: false,
    code: 'unsupported_link',
    error: 'Video URL hostname is not allowed: www.example.com',
    host: 'www.example.com',
  });
  assert.equal(unsupported.link_error_status, 422);
  assert.equal(unsupported.validated_video_url, undefined);
  assert.equal(unsupported.video_url_token, undefined);

  const page = screen('https://www.douyin.com/user/example');
  assert.equal(page.link_error.code, 'unsupported_link');
  assert.equal(page.link_error.host, 'www.douyin.com');
  assert.equal(page.link_error.platform, 'douyin');
  assert.match(page.link_error.error, /Douyin URL must use a video id path/);

  for (const link of [
    'not a link',
    'http://www.youtube.com/watch?v=abc123',
    'file:///etc/passwd',
  ]) {
    const result = screen(link);
    assert.equal(result.link_error.code, 'invalid_link', link);
    assert.equal(result.link_error_status, 400, link);
  }
});

test('blank, non-string and missing input answer 400 before the router; requests the plugin sends pass', () => {
  for (const link of ['', '   ', null, 42, ['https://youtu.be/abc12345'], { toString: null }]) {
    const result = screenItem(request({ link, provided_transcript: 'words' }));
    assert.equal(result.link_error?.code, 'invalid_link', JSON.stringify(link));
    assert.equal(result.link_error_status, 400);
  }

  for (const body of [{ name: 'n', metadata: {} }, { name: 'n' }, {}]) {
    const result = screenItem({ headers: {}, body });
    assert.deepEqual(result.link_error, {
      ok: false,
      code: 'missing_input',
      error:
        'Send metadata.link, metadata.provided_transcript, metadata.local_file or metadata.output',
    });
    assert.equal(result.link_error_status, 400);
  }

  // The shapes VideoSummaryAPI.buildPayload and the cookie sync send today.
  for (const body of [
    { name: 'test', metadata: { mode: 'transcript-only', language: 'zh', ai: 'm' }, content: '' },
    { name: 'save-cookies', metadata: { platform: 'douyin', cookies: '# Netscape' }, content: '' },
    { name: 'n', metadata: { mode: 'summary', provided_transcript: '[00:01] hi' }, content: '' },
    { name: 'n', metadata: { mode: 'summary', local_file: 'talk.mp3' }, content: '' },
    { name: 'n', metadata: { mode: 'summary', output: '{"summary":"s"}' }, content: '' },
    {
      name: 'n',
      metadata: { mode: 'info-only', info_only: true, link: 'https://youtu.be/abc12345' },
    },
  ]) {
    const result = screenItem({ headers: {}, body });
    assert.equal(result.link_error, undefined, JSON.stringify(body));
  }
});

test('the screened request matches the parent commit field for field, short links included', () => {
  for (const [link, before] of Object.entries(parent.screened)) {
    const after = screenItem(plain(request({ link, mode: 'summary', language: 'en' })));
    const { link_expansion_token: token, ...rest } = after;
    assert.deepEqual(rest, before, link);
    if (VIDEO_SHORT_LINK_HOSTS.includes(new URL(before.validated_video_url).hostname)) {
      assert.equal(token, before.video_url_token, link);
    } else {
      assert.equal(token, undefined, link);
    }
  }
  assert.equal(screen('https://xhslink.cn/o/AbCdEf12').video_platform, 'xiaohongshu');
});

test('every inline host list equals VIDEO_HOST_GROUPS and VIDEO_SHORT_LINK_HOSTS exactly', () => {
  const groups = (code) => {
    const match = code.match(/const hostGroups = (\{[\s\S]*?\n\s*\});/);
    assert.ok(match, 'hostGroups not found');
    const value = vm.runInNewContext(`(${match[1]})`, { Set });
    return Object.fromEntries(
      Object.entries(value).map(([key, hosts]) => [key, [...hosts].sort()]),
    );
  };
  const shorts = (code) => {
    const match = code.match(/const (?:redirectHosts|shortHosts) = new Set\((\[[\s\S]*?\])\);/);
    assert.ok(match, 'short-host set not found');
    return vm.runInNewContext(match[1]).sort();
  };
  const expectedGroups = Object.fromEntries(
    Object.entries(VIDEO_HOST_GROUPS).map(([key, hosts]) => [key, [...hosts].sort()]),
  );
  const expectedShorts = [...VIDEO_SHORT_LINK_HOSTS].sort();
  const copies = {
    'Code: Validate Video URL': node('Code: Validate Video URL').parameters.jsCode,
    'Code: Check Expanded Link': node('Code: Check Expanded Link').parameters.jsCode,
    'Code: Detect Platform & Prepare Download': node('Code: Detect Platform & Prepare Download')
      .parameters.jsCode,
    'media runner': MEDIA_RUNNER_PROGRAM,
  };
  for (const [name, source] of Object.entries(copies)) {
    // Prepare Download carries the media runner as a one-line string literal; its lists are
    // checked as the media runner.
    const code = source.replace(/const mediaRunnerProgram = ".*";/, '');
    assert.deepEqual(plain(groups(code)), expectedGroups, name);
    assert.deepEqual(plain(shorts(code)), expectedShorts, name);
  }
  const settings = JSON.parse(SHORT_LINK_PROGRAM.match(/\((\{"allowedHosts"[^}]*\})\)/)[1]);
  assert.deepEqual(
    [...settings.allowedHosts].sort(),
    Object.values(VIDEO_HOST_GROUPS).flat().sort(),
  );
  assert.deepEqual([...settings.shortHosts].sort(), expectedShorts);
  assert.ok(VIDEO_SHORT_LINK_HOSTS.includes('xhslink.cn'));
  assert.ok(COOKIE_PLATFORMS.xiaohongshu.includes('xhslink.cn'));
});

test('Switch: Link Check sends rejected links to Respond: Link Error and short links to the expander', () => {
  assert.deepEqual(validateWorkflow(workflow), []);
  assert.deepEqual(targets('Webhook'), [['Code: Validate Video URL']]);
  assert.deepEqual(targets('Code: Validate Video URL'), [['Switch: Link Check']]);
  assert.deepEqual(targets('Switch: Link Check'), [
    ['Respond: Link Error'],
    ['CMD: Expand Short Link'],
    ['Switch: Input Type'],
  ]);
  assert.deepEqual(targets('CMD: Expand Short Link'), [['Code: Check Expanded Link']]);
  assert.deepEqual(targets('Code: Check Expanded Link'), [['Switch: Link Check']]);
  assert.equal(node('CMD: Expand Short Link').onError, 'continueRegularOutput');

  const rules = node('Switch: Link Check').parameters.rules.values;
  const left = (index) => rules[index].conditions.conditions[0].leftValue;
  const rejected = screen('https://www.example.com/x');
  const short = screen('https://b23.tv/AbC123');
  const accepted = screen('https://youtu.be/abc12345');
  assert.notEqual(evaluate(left(0), { json: rejected }), '');
  assert.equal(evaluate(left(1), { json: rejected }), '');
  assert.equal(evaluate(left(0), { json: short }), '');
  assert.notEqual(evaluate(left(1), { json: short }), '');
  assert.equal(evaluate(left(0), { json: accepted }), '');
  assert.equal(evaluate(left(1), { json: accepted }), '');
  assert.equal(evaluate(left(0), { json: { body: { name: 'test' } } }), '');
});

test('Respond: Link Error answers link_error_status with the link_error object as its body', () => {
  const respond = node('Respond: Link Error');
  assert.equal(respond.type, 'n8n-nodes-base.respondToWebhook');
  assert.equal(respond.parameters.respondWith, 'json');
  const json = screen('https://www.example.com/x');
  assert.equal(evaluate(respond.parameters.options.responseCode, { json }), 422);
  assert.equal(
    evaluate(respond.parameters.responseBody, { json }),
    '{"ok":false,"code":"unsupported_link","error":"Video URL hostname is not allowed: www.example.com","host":"www.example.com"}',
  );
  assert.equal(
    evaluate(respond.parameters.options.responseCode, { json: screen('not a link') }),
    400,
  );
});

test('the expand command carries only the token and a fixed program', () => {
  const command = node('CMD: Expand Short Link').parameters.command;
  assert.doesNotMatch(command, /metadata\.link/);
  const json = screen('https://v.douyin.com/iRNBho6u/');
  const built = evaluate(command, { json });
  assert.ok(built.startsWith('node -e '));
  assert.ok(built.endsWith(` ${json.link_expansion_token}`));
  assert.throws(() => evaluate(command, { json: { link_expansion_token: "a'; rm -rf /" } }));
  assert.doesNotThrow(() => new vm.Script(SHORT_LINK_PROGRAM));
});

/* ------------------------------------------------------------- after the expansion */

function checkExpanded(stdoutOrJson, link = 'https://v.douyin.com/iRNBho6u/') {
  const source = runCode('Code: Validate Video URL', [
    { json: request({ link, mode: 'summary', language: 'en' }) },
  ]);
  const item =
    typeof stdoutOrJson === 'string'
      ? { exitCode: 0, stderr: '', stdout: stdoutOrJson }
      : stdoutOrJson;
  return {
    source: source[0].json,
    result: runCode('Code: Check Expanded Link', [{ json: item }], {
      'Code: Validate Video URL': source,
    })[0],
  };
}

test('Code: Check Expanded Link adds the checked target as resolved_* and keeps the request fields', () => {
  const { source, result } = checkExpanded(
    JSON.stringify({
      ok: true,
      url: 'https://www.iesdouyin.com/share/video/7311234567890123456/?region=CN&mid=1',
    }),
  );
  assert.deepEqual(result.pairedItem, { item: 0 });
  const { json } = result;
  const { link_expansion_token: _token, ...before } = source;
  const { resolved_video_url: resolved, resolved_video_url_token: resolvedToken, ...kept } = json;
  assert.deepEqual(kept, before, 'request fields are what the parent commit sent on');
  assert.equal(json.body.metadata.link, 'https://v.douyin.com/iRNBho6u');
  assert.equal(resolved, 'https://www.douyin.com/video/7311234567890123456');
  assert.equal(Buffer.from(resolvedToken, 'base64url').toString('utf8'), resolved);

  const xhs = checkExpanded(
    JSON.stringify({
      ok: true,
      url: 'https://www.xiaohongshu.com/discovery/item/64abcdef0123456789abcdef?xsec_token=x',
    }),
    'https://xhslink.cn/o/AbCdEf12',
  ).result.json;
  assert.equal(
    xhs.resolved_video_url,
    'https://www.xiaohongshu.com/explore/64abcdef0123456789abcdef',
  );

  // Downstream reads the resolved address for the download and the metadata.
  assert.match(
    node('Set: Video Link from Input').parameters.assignments.assignments[0].value,
    /resolved_video_url/,
  );
  const metadataCommand = evaluate(node('CMD: Get Video Metadata').parameters.command, {
    json: { ...json, video_platform: 'douyin' },
  });
  assert.ok(metadataCommand.endsWith(` ${resolvedToken} douyin`));
});

test('the metadata link in a success answer is the parent commit link, not the expanded one', () => {
  for (const [link, before] of Object.entries(parent.parsedMetadata)) {
    const screened = runCode('Code: Validate Video URL', [
      { json: request({ link, mode: 'summary', language: 'en' }) },
    ]);
    const [after] = runCode('Code: Parse Metadata', [{ json: { stdout: parent.metadataStdout } }], {
      'Code: Validate Video URL': screened,
    });
    assert.deepEqual(after.json, before, link);
  }
});

test('an expansion that fails, lands elsewhere or stays short is answered with its reason', () => {
  const failed = checkExpanded(
    JSON.stringify({
      ok: false,
      code: 'short_link_failed',
      error: 'Short link did not redirect (HTTP 404)',
      host: 'v.douyin.com',
    }),
  ).result.json;
  assert.deepEqual(failed.link_error, {
    ok: false,
    code: 'short_link_failed',
    error: 'Short link did not redirect (HTTP 404)',
    host: 'v.douyin.com',
  });
  assert.equal(failed.link_error_status, 422);
  assert.equal(failed.validated_video_url, undefined);
  assert.equal(failed.resolved_video_url, undefined);

  const crashed = checkExpanded({ error: { message: 'Command failed\nspawn E2BIG' } }).result.json;
  assert.equal(crashed.link_error.code, 'short_link_failed');
  assert.match(crashed.link_error.error, /spawn E2BIG/);

  const elsewhere = checkExpanded(
    JSON.stringify({ ok: true, url: 'https://www.douyin.com/user/someone' }),
  ).result.json;
  assert.equal(elsewhere.link_error.code, 'unsupported_link');

  const otherPlatform = checkExpanded(
    JSON.stringify({ ok: true, url: 'https://www.youtube.com/watch?v=abc123' }),
  ).result.json;
  assert.equal(otherPlatform.link_error.code, 'unsupported_link');

  const stillShort = checkExpanded(JSON.stringify({ ok: true, url: 'https://v.douyin.com/again' }))
    .result.json;
  assert.equal(stillShort.link_error.code, 'short_link_failed');

  const unknownCode = checkExpanded(JSON.stringify({ ok: false, code: 'x'.repeat(40) })).result
    .json;
  assert.equal(unknownCode.link_error.code, 'short_link_failed');
});

/* ------------------------------------------------------------------- the expander */

const ALLOWED = new Set(Object.values(VIDEO_HOST_GROUPS).flat());
const SHORT = new Set(VIDEO_SHORT_LINK_HOSTS);

function fakeRequest(routes) {
  const calls = [];
  const request = async (href) => {
    calls.push(href);
    const answer = routes[href];
    if (answer instanceof Error) throw answer;
    if (!answer) throw new Error(`unexpected request: ${href}`);
    return answer;
  };
  return { request, calls };
}

const expand = (url, routes, extra = {}) => {
  const fake = fakeRequest(routes);
  return expandShortLink(url, {
    request: fake.request,
    allowedHosts: ALLOWED,
    shortHosts: SHORT,
    maxHops: 5,
    ...extra,
  }).then((result) => ({ result, calls: fake.calls }));
};

test('short links follow redirects across supported hosts to the final page', async () => {
  const { result, calls } = await expand('https://b23.tv/AbC123', {
    'https://b23.tv/AbC123': {
      status: 302,
      location: 'https://www.bilibili.com/video/BV1xx411c7mD/?share_source=copy',
    },
  });
  assert.deepEqual(result, {
    ok: true,
    url: 'https://www.bilibili.com/video/BV1xx411c7mD/?share_source=copy',
  });
  assert.deepEqual(calls, ['https://b23.tv/AbC123']);

  const chain = await expand('https://xhslink.cn/o/AbCdEf12', {
    'https://xhslink.cn/o/AbCdEf12': { status: 301, location: '/o/Next' },
    'https://xhslink.cn/o/Next': { status: 307, location: 'http://xhslink.com/a/Final' },
    'https://xhslink.com/a/Final': {
      status: 308,
      location: 'https://www.xiaohongshu.com/discovery/item/64abcdef0123456789abcdef',
    },
  });
  assert.equal(chain.result.ok, true);
  assert.equal(chain.calls.length, 3);
});

test('only 301, 302, 303, 307 and 308 are followed; other 3xx answers short_link_failed', async () => {
  for (const status of [300, 304, 305, 306, 399]) {
    const { result } = await expand('https://b23.tv/AbC123', {
      'https://b23.tv/AbC123': {
        status,
        location: 'https://www.bilibili.com/video/BV1xx411c7mD',
      },
    });
    assert.equal(result.ok, false, String(status));
    assert.equal(result.code, 'short_link_failed', String(status));
  }
  for (const status of [301, 302, 303, 307, 308]) {
    const { result } = await expand('https://b23.tv/AbC123', {
      'https://b23.tv/AbC123': {
        status,
        location: 'https://www.bilibili.com/video/BV1xx411c7mD',
      },
    });
    assert.equal(result.ok, true, String(status));
  }
});

test('the expander never requests a host outside the lists, a non-web scheme or a sixth hop', async () => {
  for (const location of [
    'https://evil.example/steal',
    'https://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'https://[::1]/',
    'https://www.bilibili.com.evil.example/video/BV1xx411c7mD',
    'https://user:pass@www.bilibili.com/video/BV1xx411c7mD',
    'https://www.bilibili.com:8443/video/BV1xx411c7mD',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://www.bilibili.com/x',
  ]) {
    const { result, calls } = await expand('https://b23.tv/AbC123', {
      'https://b23.tv/AbC123': { status: 302, location },
    });
    assert.equal(result.ok, false, location);
    assert.equal(result.code, 'unsupported_link', location);
    assert.deepEqual(calls, ['https://b23.tv/AbC123'], `${location} was not requested`);
  }

  for (const start of [
    'https://www.example.com/x',
    'http://b23.tv/AbC123',
    'https://127.0.0.1/x',
    'https://b23.tv:8443/x',
  ]) {
    const { result, calls } = await expand(start, {});
    assert.equal(result.ok, false, start);
    assert.deepEqual(calls, [], start);
  }

  const loop = {};
  for (let index = 0; index < 10; index += 1) {
    loop[`https://b23.tv/hop${index}`] = {
      status: 302,
      location: `https://b23.tv/hop${index + 1}`,
    };
  }
  const looped = await expand('https://b23.tv/hop0', loop);
  assert.equal(looped.result.code, 'short_link_failed');
  assert.match(looped.result.error, /too many redirects/i);
  assert.equal(looped.calls.length, 5);

  const notFound = await expand('https://v.douyin.com/gone/', {
    'https://v.douyin.com/gone/': { status: 404, location: '' },
  });
  assert.deepEqual(notFound.result, {
    ok: false,
    code: 'short_link_failed',
    error: 'Short link did not redirect (HTTP 404)',
    host: 'v.douyin.com',
  });

  const offline = await expand('https://v.douyin.com/x/', {
    'https://v.douyin.com/x/': new Error('getaddrinfo ENOTFOUND v.douyin.com'),
  });
  assert.equal(offline.result.code, 'short_link_failed');
  assert.match(offline.result.error, /ENOTFOUND/);
});

test('isPrivateAddress parses addresses and refuses every special-purpose range, in any spelling', () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '192.0.0.8',
    '192.0.2.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.9',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    '[::1]',
    'fe80::1%en0',
    'fd00::1',
    'fc00::1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
    '::ffff:192.168.1.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '::ffff:127.0.0.1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::1',
    '100::1',
    '2001::1',
    '2001:2::1',
    '2001:db8::1',
    '2002:c0a8:101::1',
    '3fff::1',
    '5f00::1',
    '4000::1',
    'not-an-address',
    '1.2.3',
    '1.2.3.256',
    '1::2::3',
  ]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700::1111', '2a00:1450:4001:80b::200e']) {
    assert.equal(isPrivateAddress(address), false, address);
  }
});

test('createGuardedLookup refuses a name with any private address and returns all when asked', async () => {
  const resolveTo = (addresses) => (_host, _options, callback) =>
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );
  const lookup = (addresses, options) =>
    new Promise((resolve, reject) =>
      createGuardedLookup(resolveTo(addresses))('b23.tv', options, (error, address, family) =>
        error ? reject(error) : resolve({ address, family }),
      ),
    );
  await assert.rejects(lookup(['8.8.8.8', '10.0.0.1'], {}), /private/);
  await assert.rejects(lookup(['8.8.8.8', '0:0:0:0:0:ffff:7f00:1'], {}), /private/);
  await assert.rejects(lookup([], {}), /no public address/i);
  assert.deepEqual(await lookup(['8.8.8.8'], {}), { address: '8.8.8.8', family: 4 });
  assert.deepEqual(await lookup(['8.8.8.8', '2606:4700::1111'], { all: true }), {
    address: [
      { address: '8.8.8.8', family: 4 },
      { address: '2606:4700::1111', family: 6 },
    ],
    family: undefined,
  });
});

/** A local HTTP server and a stand-in DNS that points every name at it. */
async function withServer(handler, run) {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push({ host: request.headers.host, url: request.url, method: request.method });
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const lookups = [];
  const lookup = (hostname, options, callback) => {
    lookups.push(hostname);
    if (options && options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else callback(null, '127.0.0.1', 4);
  };
  try {
    await run({ port, lookup, seen, lookups });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('createRedirectRequest reads one redirect through the given lookup and gives up on time', async () => {
  await withServer(
    (request, response) => {
      if (request.url === '/slow') return;
      response.writeHead(302, { location: 'https://www.bilibili.com/video/BV1xx411c7mD' });
      response.end('moved');
    },
    async ({ port, lookup, seen, lookups }) => {
      const requestRedirect = createRedirectRequest({
        transport: http,
        lookup,
        port,
        timeoutMs: 500,
      });
      assert.deepEqual(await requestRedirect('https://b23.tv/AbC123?x=1'), {
        status: 302,
        location: 'https://www.bilibili.com/video/BV1xx411c7mD',
      });
      assert.deepEqual(lookups, ['b23.tv']);
      assert.equal(seen[0].url, '/AbC123?x=1');
      assert.match(seen[0].host, /^b23\.tv/);

      const started = Date.now();
      await assert.rejects(requestRedirect('https://b23.tv/slow'), /timed out/);
      assert.ok(Date.now() - started < 3000);

      const guarded = createRedirectRequest({
        transport: http,
        lookup: createGuardedLookup(lookup),
        port,
        timeoutMs: 500,
      });
      const before = seen.length;
      await assert.rejects(guarded('https://b23.tv/AbC123'), /private/);
      assert.equal(seen.length, before, 'no connection was made');
    },
  );
});

test('createGuardedHttp follows only allowed hosts hop by hop and checks each address it connects to', async () => {
  await withServer(
    (request, response) => {
      const routes = {
        '/start': [302, 'https://www.tiktok.com/@a/video/1234567890'],
        '/@a/video/1234567890': [200, null],
        '/away': [302, 'https://evil.example/x'],
        '/scheme': [302, 'file:///etc/passwd'],
        '/notmod': [304, 'https://www.tiktok.com/@a/video/1234567890'],
        '/loop': [302, 'https://www.tiktok.com/loop'],
      };
      const [status, location] = routes[request.url] || [404, null];
      response.writeHead(status, location ? { location } : { 'content-type': 'text/plain' });
      response.end(status === 200 ? 'page body' : '');
    },
    async ({ port, lookup, seen, lookups }) => {
      const tiktok = (host) => /(^|\.)tiktok\.com$/.test(host);
      const net = createGuardedHttp({ transport: http, lookup, port });
      const page = await net.get('https://www.tiktok.com/start', {
        allowed: tiktok,
        timeoutMs: 1000,
        maxHops: 3,
      });
      assert.equal(page.status, 200);
      assert.equal(page.ok, true);
      assert.equal(page.url, 'https://www.tiktok.com/@a/video/1234567890');
      assert.equal(page.headers.get('content-type'), 'text/plain');
      assert.equal(await page.text(), 'page body');
      assert.deepEqual(lookups, ['www.tiktok.com', 'www.tiktok.com']);

      const before = seen.length;
      await assert.rejects(
        net.get('https://www.tiktok.com/away', { allowed: tiktok, timeoutMs: 1000, maxHops: 3 }),
        /not allowed: evil\.example/,
      );
      await assert.rejects(
        net.get('https://www.tiktok.com/scheme', { allowed: tiktok, timeoutMs: 1000, maxHops: 3 }),
        /plain HTTPS/,
      );
      assert.equal(seen.length, before + 2, 'the redirect targets were never requested');

      const notModified = await net.get('https://www.tiktok.com/notmod', {
        allowed: tiktok,
        timeoutMs: 1000,
        maxHops: 3,
      });
      assert.equal(notModified.status, 304, '304 is returned, not followed');

      await assert.rejects(
        net.get('https://www.tiktok.com/loop', { allowed: tiktok, timeoutMs: 1000, maxHops: 2 }),
        /redirect limit/,
      );
      await assert.rejects(
        net.get('https://evil.example/', { allowed: tiktok, timeoutMs: 1000, maxHops: 2 }),
        /not allowed/,
      );

      const guarded = createGuardedHttp({
        transport: http,
        lookup: createGuardedLookup(lookup),
        port,
      });
      const count = seen.length;
      await assert.rejects(
        guarded.get('https://www.tiktok.com/start', { allowed: tiktok, timeoutMs: 1000 }),
        /private/,
      );
      assert.equal(seen.length, count);
    },
  );
});

test('the media runner makes no request of its own: every fetch goes through the guarded client', () => {
  assert.doesNotMatch(MEDIA_RUNNER_PROGRAM, /\bfetch\(/);
  assert.doesNotMatch(MEDIA_RUNNER_PROGRAM, /assertPublicHost/);
  for (const name of ['createGuardedHttp', 'createGuardedLookup', 'isPrivateAddress']) {
    assert.equal(MEDIA_RUNNER_PROGRAM.split(`function ${name}(`).length - 1, 1, name);
  }
  assert.doesNotThrow(() => new vm.Script(MEDIA_RUNNER_PROGRAM));
});

test('the packaged expander program answers JSON and refuses non-short links offline', () => {
  const runProgram = (token) =>
    spawnSync(process.execPath, ['-e', SHORT_LINK_PROGRAM, token], {
      encoding: 'utf8',
      timeout: 20000,
    });
  for (const [token, code] of [
    [Buffer.from('https://www.example.com/x').toString('base64url'), 'invalid_link'],
    [Buffer.from('https://127.0.0.1/x').toString('base64url'), 'invalid_link'],
    ['not*a*token', 'short_link_failed'],
  ]) {
    const result = runProgram(token);
    assert.equal(result.status, 0, result.stderr);
    const answer = JSON.parse(result.stdout);
    assert.equal(answer.ok, false);
    assert.equal(answer.code, code, token);
  }
});

/* ----------------------------------------------------------------- needs_cookies */

test('needs_cookies is read from the final ERROR line only, never from warnings, 5xx or timeouts', () => {
  const douyin = [
    'WARNING: [Douyin] something minor',
    'ERROR: [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
  ].join('\n');
  assert.equal(
    needsCookiesMessage(douyin, 'douyin', false),
    'VS_NEEDS_COOKIES:douyin ERROR: [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
  );
  assert.equal(needsCookiesMessage(douyin, 'douyin', true), '');
  assert.equal(needsCookiesMessage(douyin, 'wechat', false), '');
  assert.match(
    needsCookiesMessage(
      "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.",
      'youtube',
      false,
    ),
    /^VS_NEEDS_COOKIES:youtube ERROR: \[youtube\] abc: Sign in to confirm/,
  );
  for (const stderr of [
    'WARNING: Use --cookies-from-browser or --cookies for authentication.\nERROR: unable to download video data: HTTP Error 503: Service Unavailable',
    'ERROR: [youtube] abc: Sign in to confirm. HTTP Error 502: Bad Gateway',
    'ERROR: [douyin] 1: Read timed out. Fresh cookies are needed',
    'WARNING: Fresh cookies (not necessarily logged in) are needed',
    'ERROR: [youtube] abc: Video unavailable',
  ]) {
    assert.equal(needsCookiesMessage(stderr, 'youtube', false), '', stderr);
  }
  const long = `${'WARNING: chatter\n'.repeat(400)}ERROR: [Douyin] 1: Fresh cookies (not necessarily logged in) are needed`;
  assert.ok(long.length > 4000);
  assert.match(needsCookiesMessage(failureDetail(long, ''), 'douyin', false), /^VS_NEEDS_COOKIES/);
});

test('failureDetail keeps the end of stderr, where yt-dlp prints the fatal error', () => {
  const text = `${'x'.repeat(5000)}\nERROR: the real reason`;
  const detail = failureDetail(text, '');
  assert.ok(detail.length <= 4000);
  assert.ok(detail.endsWith('ERROR: the real reason'));
  assert.equal(failureDetail('', ' out '), 'out');
  assert.match(MEDIA_RUNNER_PROGRAM, /failureDetail\(result\.stderr, result\.stdout\)/);
});

test('Set: Error Transcript and Respond: Result answer ordinary errors exactly as the parent commit', () => {
  assert.deepEqual(
    node('Set: Error Transcript').parameters.assignments.assignments.map(({ name }) => name),
    ['error', 'video_transcript'],
  );
  const respond = node('Respond: Result').parameters;
  const answer = (items) => ({
    status: evaluate(respond.options.responseCode, { items }),
    body: evaluate(respond.responseBody, { items }),
  });
  for (const [key, input] of Object.entries(parent.errorInputs)) {
    if (key === 'douyinLoginWall') continue;
    const item = setNodeOutput('Set: Error Transcript', input);
    assert.deepEqual(item, parent.errorItems[key], key);
    assert.deepEqual(answer([item]), {
      status: 200,
      body: JSON.stringify([parent.errorItems[key]]),
    });
  }
  const success = [
    { summary: 'S', note: 'N', video_transcript: '[00:01] x', video_segments: [] },
    parent.parsedMetadata['https://b23.tv/AbC123'],
  ];
  assert.deepEqual(answer(success), { status: 200, body: JSON.stringify(success) });
  assert.deepEqual(answer([]), { status: 200, body: '[]' });
});

test('a failed transcription answers 200 with the error instead of failing the execution', () => {
  const respond = node('Respond: Result').parameters;
  for (const [name, mergeInput] of [
    ['SubFlow: Transcript', 3],
    ['SubFlow: Transcript from Local File', 1],
  ]) {
    assert.equal(node(name).onError, 'continueErrorOutput', name);
    assert.deepEqual(
      workflow.connections[name].main,
      [
        [{ node: 'Merge: Transcript Sources', type: 'main', index: mergeInput }],
        [{ node: 'Set: Error Transcript', type: 'main', index: 0 }],
      ],
      name,
    );
  }
  assert.deepEqual(targets('Set: Error Transcript'), [['Merge: Result']]);
  const item = setNodeOutput('Set: Error Transcript', {
    error: 'Authorization failed - please check your credentials',
  });
  assert.deepEqual(item, {
    error: 'Authorization failed - please check your credentials',
    video_transcript: '',
  });
  assert.equal(evaluate(respond.options.responseCode, { items: [item] }), 200);
});

test('needs_cookies is a 422 only when nothing else came back; a summary keeps the 200 array', () => {
  const wall = setNodeOutput('Set: Error Transcript', {
    error: {
      message:
        'Command failed: node -e …\nVS_NEEDS_COOKIES:douyin ERROR: [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
    },
  });
  const respond = node('Respond: Result').parameters;
  const answer = (items) => ({
    status: evaluate(respond.options.responseCode, { items }),
    body: evaluate(respond.responseBody, { items }),
  });

  assert.deepEqual(answer([wall]), {
    status: 422,
    body: '{"ok":false,"code":"needs_cookies","error":"ERROR: [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed","platform":"douyin"}',
  });

  // The parent commit's item for the same failure, plus the two classification fields.
  const classified = {
    ...parent.errorItems.douyinLoginWall,
    error_code: 'needs_cookies',
    error_platform: 'douyin',
  };
  const summary = { summary: 'S', note: 'N', video_transcript: '[00:01] x' };
  assert.deepEqual(answer([summary, wall]), {
    status: 200,
    body: JSON.stringify([summary, classified]),
  });
  const transcriptOnly = { video_transcript: '[00:01] pasted', video_segments: [] };
  assert.equal(answer([transcriptOnly, wall]).status, 200);

  assert.deepEqual(shapeResultResponse([summary]), {
    status: 200,
    body: JSON.stringify([summary]),
  });
});
