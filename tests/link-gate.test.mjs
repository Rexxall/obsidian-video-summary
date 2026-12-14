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
  createGuardedLookup,
  createRedirectRequest,
  expandShortLink,
  isPrivateAddress,
  needsCookiesMessage,
  runValidateVideoUrlNode,
  upgradeWorkflow,
  validateWorkflow,
} from '../tools/upgrade-workflow-v3.mjs';
import { COOKIE_PLATFORMS } from '../tools/backend-workflow.mjs';

const workflow = upgradeWorkflow(JSON.parse(readFileSync(DEFAULT_WORKFLOW_PATH, 'utf8')));
const node = (name) => {
  const found = workflow.nodes.find((candidate) => candidate.name === name);
  assert.ok(found, `Missing node: ${name}`);
  return found;
};
const targets = (from, kind = 'main') =>
  (workflow.connections[from]?.[kind] || []).map((branch) =>
    (branch || []).map((edge) => edge.node),
  );

const screen = (link) =>
  runValidateVideoUrlNode({ all: () => [{ json: { body: { metadata: { link } } } }] })[0].json;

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
  // Plain objects from this realm, so deepEqual compares values only.
  return JSON.parse(JSON.stringify(run({ all: () => inputItems })));
}

/** Evaluate a `={{ … }}` parameter with n8n's $json / $input stand-ins. */
function evaluate(expression, { json = {}, items = [] } = {}) {
  assert.match(expression, /^=\{\{[\s\S]*\}\}$/);
  const body = expression.slice(3, -2).trim();
  return vm.runInNewContext(`(${body})`, {
    $json: json,
    $input: { all: () => items.map((item) => ({ json: item })) },
    JSON,
    String,
  });
}

/* ------------------------------------------------------------------ the link gate */

test('a link the backend cannot take is marked for a 4xx answer, not thrown', () => {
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

  const accepted = screen('https://www.youtube.com/watch?v=abc123');
  assert.equal(accepted.link_error, undefined);
  assert.equal(accepted.validated_video_url, 'https://www.youtube.com/watch?v=abc123');
});

test('short links wait for expansion instead of being passed on as they are', () => {
  for (const link of [
    'https://b23.tv/AbC123',
    'https://v.douyin.com/iRNBho6u/',
    'https://xhslink.com/o/AbCdEf12',
    'https://xhslink.cn/o/AbCdEf12',
  ]) {
    const result = screen(link);
    assert.equal(result.link_error, undefined, link);
    assert.equal(result.validated_video_url, undefined, link);
    assert.equal(result.video_url_token, undefined, link);
    assert.equal(
      Buffer.from(result.link_expansion_token, 'base64url').toString('utf8'),
      link.replace(/\/$/, ''),
    );
  }
  assert.equal(screen('https://xhslink.cn/o/AbCdEf12').video_platform, 'xiaohongshu');
});

test('every copy of the host lists knows xhslink.cn, and the gate agrees with the expander', () => {
  assert.ok(VIDEO_HOST_GROUPS.xiaohongshu.includes('xhslink.cn'));
  assert.ok(VIDEO_SHORT_LINK_HOSTS.includes('xhslink.cn'));
  assert.ok(COOKIE_PLATFORMS.xiaohongshu.includes('xhslink.cn'));
  for (const name of ['Code: Validate Video URL', 'Code: Detect Platform & Prepare Download']) {
    assert.match(node(name).parameters.jsCode, /'xhslink\.cn'/, name);
  }
  assert.match(MEDIA_RUNNER_PROGRAM, /'xhslink\.cn'/);
  for (const host of VIDEO_SHORT_LINK_HOSTS) {
    assert.ok(screen(`https://${host}/AbC123`).link_expansion_token, host);
  }
  for (const [platform, hosts] of Object.entries(VIDEO_HOST_GROUPS)) {
    for (const host of hosts) {
      const result = screen(`https://${host}/x`);
      assert.ok(
        !result.link_error || result.link_error.platform === platform,
        `${host}: ${JSON.stringify(result.link_error)}`,
      );
    }
  }
});

test('the gate routes rejected links to their own answer and short links to the expander', () => {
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

test('a rejected link answers with its status code and ok:false, code and error', () => {
  const respond = node('Respond: Link Error');
  assert.equal(respond.type, 'n8n-nodes-base.respondToWebhook');
  assert.equal(respond.parameters.respondWith, 'json');
  const json = screen('https://www.example.com/x');
  assert.equal(evaluate(respond.parameters.options.responseCode, { json }), 422);
  assert.equal(
    evaluate(respond.parameters.responseBody, { json }),
    '{"ok":false,"code":"unsupported_link","error":"Video URL hostname is not allowed: www.example.com","host":"www.example.com"}',
  );
  const invalid = screen('not a link');
  assert.equal(evaluate(respond.parameters.options.responseCode, { json: invalid }), 400);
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
  const source = runValidateVideoUrlNode({
    all: () => [
      { json: { headers: {}, body: { name: 'n', metadata: { link, mode: 'summary' } } } },
    ],
  });
  const item =
    typeof stdoutOrJson === 'string'
      ? { exitCode: 0, stderr: '', stdout: stdoutOrJson }
      : stdoutOrJson;
  const [result] = runCode('Code: Check Expanded Link', [{ json: item }], {
    'Code: Validate Video URL': source,
  });
  return result;
}

test('an expanded link is checked again and carried on as the validated link', () => {
  const result = checkExpanded(
    JSON.stringify({
      ok: true,
      url: 'https://www.iesdouyin.com/share/video/7311234567890123456/?region=CN&mid=1',
    }),
  );
  assert.deepEqual(result.pairedItem, { item: 0 });
  const { json } = result;
  assert.equal(json.link_error, undefined);
  assert.equal(json.link_expansion_token, undefined);
  assert.equal(json.validated_video_url, 'https://www.douyin.com/video/7311234567890123456');
  assert.equal(json.body.metadata.link, json.validated_video_url);
  assert.equal(json.body.metadata.mode, 'summary');
  assert.equal(json.video_platform, 'douyin');
  assert.equal(
    Buffer.from(json.video_url_token, 'base64url').toString('utf8'),
    json.validated_video_url,
  );
  assert.equal(json.expanded_from, 'https://v.douyin.com/iRNBho6u');

  const xhs = checkExpanded(
    JSON.stringify({
      ok: true,
      url: 'https://www.xiaohongshu.com/discovery/item/64abcdef0123456789abcdef?xsec_token=x',
    }),
    'https://xhslink.cn/o/AbCdEf12',
  ).json;
  assert.equal(
    xhs.validated_video_url,
    'https://www.xiaohongshu.com/explore/64abcdef0123456789abcdef',
  );
});

test('an expansion that fails is answered with its reason, never with the short link', () => {
  const failed = checkExpanded(
    JSON.stringify({
      ok: false,
      code: 'short_link_failed',
      error: 'Short link did not redirect (HTTP 404)',
      host: 'v.douyin.com',
    }),
  ).json;
  assert.deepEqual(failed.link_error, {
    ok: false,
    code: 'short_link_failed',
    error: 'Short link did not redirect (HTTP 404)',
    host: 'v.douyin.com',
  });
  assert.equal(failed.link_error_status, 422);
  assert.equal(failed.validated_video_url, undefined);

  const crashed = checkExpanded({ error: { message: 'Command failed\nspawn E2BIG' } }).json;
  assert.equal(crashed.link_error.code, 'short_link_failed');
  assert.match(crashed.link_error.error, /spawn E2BIG/);

  const elsewhere = checkExpanded(
    JSON.stringify({ ok: true, url: 'https://www.douyin.com/user/someone' }),
  ).json;
  assert.equal(elsewhere.link_error.code, 'unsupported_link');

  const stillShort = checkExpanded(JSON.stringify({ ok: true, url: 'https://b23.tv/again' })).json;
  assert.equal(stillShort.link_error.code, 'short_link_failed');

  const unknownCode = checkExpanded(JSON.stringify({ ok: false, code: 'x'.repeat(40) })).json;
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

  // A relative hop and an http:// hop on an allowed host are followed over HTTPS.
  const chain = await expand('https://xhslink.cn/o/AbCdEf12', {
    'https://xhslink.cn/o/AbCdEf12': { status: 301, location: '/o/Next' },
    'https://xhslink.cn/o/Next': {
      status: 307,
      location: 'http://xhslink.com/a/Final',
    },
    'https://xhslink.com/a/Final': {
      status: 302,
      location: 'https://www.xiaohongshu.com/discovery/item/64abcdef0123456789abcdef',
    },
  });
  assert.equal(chain.result.ok, true);
  assert.equal(
    chain.result.url,
    'https://www.xiaohongshu.com/discovery/item/64abcdef0123456789abcdef',
  );
  assert.equal(chain.calls.length, 3);
});

test('the expander never leaves the allowed hosts, public web and five hops', async () => {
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

  // Not a short link at all: nothing is requested.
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
  assert.equal(looped.result.ok, false);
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

test('private and special addresses are refused when a short-link host is resolved', async () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '203.0.113.9',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:192.168.1.1',
    '::ffff:7f00:1',
    'not-an-address',
  ]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) {
    assert.equal(isPrivateAddress(address), false, address);
  }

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
  await assert.rejects(lookup([], {}), /private|no address/i);
  assert.deepEqual(await lookup(['8.8.8.8'], {}), { address: '8.8.8.8', family: 4 });
  assert.deepEqual(await lookup(['8.8.8.8', '2606:4700::1111'], { all: true }), {
    address: [
      { address: '8.8.8.8', family: 4 },
      { address: '2606:4700::1111', family: 6 },
    ],
    family: undefined,
  });
});

test('the real request reads one redirect through the guarded lookup and gives up on time', async () => {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push({ host: request.headers.host, url: request.url, method: request.method });
    if (request.url === '/slow') return; // never answers
    response.writeHead(302, { location: 'https://www.bilibili.com/video/BV1xx411c7mD' });
    response.end('moved');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const lookups = [];
  // Stands in for DNS: every name points at the local test server.
  const lookup = (hostname, options, callback) => {
    lookups.push(hostname);
    if (options && options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else callback(null, '127.0.0.1', 4);
  };
  try {
    const request = createRedirectRequest({ transport: http, lookup, port, timeoutMs: 500 });
    const answer = await request('https://b23.tv/AbC123?x=1');
    assert.deepEqual(answer, {
      status: 302,
      location: 'https://www.bilibili.com/video/BV1xx411c7mD',
    });
    assert.deepEqual(lookups, ['b23.tv']);
    assert.equal(seen[0].url, '/AbC123?x=1');
    assert.equal(seen[0].method, 'GET');
    assert.match(seen[0].host, /^b23\.tv/);

    const started = Date.now();
    await assert.rejects(request('https://b23.tv/slow'), /timed out/);
    assert.ok(Date.now() - started < 3000);

    // The production lookup refuses the local server before any connection is made.
    const guarded = createRedirectRequest({
      transport: http,
      lookup: createGuardedLookup(lookup),
      port,
      timeoutMs: 500,
    });
    const before = seen.length;
    await assert.rejects(guarded('https://b23.tv/AbC123'), /private/);
    assert.equal(seen.length, before);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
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

test('a login wall with no saved cookies is named needs_cookies; with cookies it is not', () => {
  const douyin = [
    'WARNING: [Douyin] something minor',
    'ERROR: [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
  ].join('\n');
  assert.equal(
    needsCookiesMessage(douyin, 'douyin', false),
    'VS_NEEDS_COOKIES:douyin [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
  );
  assert.equal(needsCookiesMessage(douyin, 'douyin', true), '');
  assert.match(
    needsCookiesMessage(
      "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.",
      'youtube',
      false,
    ),
    /^VS_NEEDS_COOKIES:youtube \[youtube\] abc: Sign in to confirm/,
  );
  assert.equal(
    needsCookiesMessage('ERROR: [youtube] abc: Video unavailable', 'youtube', false),
    '',
  );
  assert.equal(needsCookiesMessage(douyin, 'wechat', false), '');
  assert.match(MEDIA_RUNNER_PROGRAM, /VS_NEEDS_COOKIES/);
});

test('needs_cookies answers 422 with one error object; other results keep their old body', () => {
  const errorNode = node('Set: Error Transcript');
  const assignments = Object.fromEntries(
    errorNode.parameters.assignments.assignments.map((assignment) => [
      assignment.name,
      assignment.value,
    ]),
  );
  const failure = {
    error: {
      message:
        'Command failed: node -e …\nVS_NEEDS_COOKIES:douyin [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
    },
  };
  const errorItem = Object.fromEntries(
    Object.entries(assignments).map(([name, value]) => [name, evaluate(value, { json: failure })]),
  );
  assert.equal(
    errorItem.error,
    '[Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed',
  );
  assert.equal(errorItem.error_code, 'needs_cookies');
  assert.equal(errorItem.error_platform, 'douyin');

  const plain = Object.fromEntries(
    Object.entries(assignments).map(([name, value]) => [
      name,
      evaluate(value, { json: { stderr: 'ERROR: [youtube] x: Video unavailable' } }),
    ]),
  );
  assert.equal(plain.error, 'ERROR: [youtube] x: Video unavailable');
  assert.equal(plain.error_code, '');

  const respond = node('Respond: Result');
  assert.equal(respond.parameters.respondWith, 'json');
  const code = respond.parameters.options.responseCode;
  const body = respond.parameters.responseBody;

  assert.equal(evaluate(code, { items: [errorItem] }), 422);
  assert.equal(
    evaluate(body, { items: [errorItem] }),
    '{"ok":false,"code":"needs_cookies","error":"[Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed","platform":"douyin"}',
  );

  // Success and ordinary errors: 200 and the same array allIncomingItems sent before.
  const success = [
    { summary: 'S', note: 'N', video_transcript: '[00:01] x' },
    { video_title: 'T', platform: 'youtube', link: 'https://www.youtube.com/watch?v=abc123' },
  ];
  assert.equal(evaluate(code, { items: success }), 200);
  assert.equal(evaluate(body, { items: success }), JSON.stringify(success));
  assert.equal(evaluate(code, { items: [plain] }), 200);
  assert.equal(evaluate(body, { items: [plain] }), JSON.stringify([plain]));
});
