#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ACTIVE_AGENT_NAMES,
  BACKEND_WORKFLOW_VERSION,
  CREDENTIALS,
  NODE_NAMES,
  WORKFLOW_IDS,
  applyBackendLayout,
  buildSpeechWorkflow,
} from './backend-workflow.mjs';
import { NOTE_PROMPT_MARKER } from './note-prompt.mjs';
import { applyCanvasLayout, applyNoteStep, renameLegacyNodes } from './workflow-canvas.mjs';

const DEFAULT_WORKFLOW_PATH = fileURLToPath(
  new URL('../backend/workflows/video-summary.json', import.meta.url),
);
const DEFAULT_SPEECH_WORKFLOW_PATH = fileURLToPath(
  new URL('../backend/workflows/video-summary-speech.json', import.meta.url),
);

const ACTIVE_AI_AGENT_NAMES = ACTIVE_AGENT_NAMES;

const VIDEO_URL_SECURITY_MARKER = 'VIDEO_URL_SECURITY_V2';
const PUBLIC_WORKFLOW_VERSION = BACKEND_WORKFLOW_VERSION;
const URL_GLOBAL_LINE = "const URL = globalThis.URL || require('url').URL;";
const ALLOWED_LOCAL_FILE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.mp3',
  '.wav',
  '.m4a',
  '.mp4',
  '.webm',
];
const SAFE_LOCAL_FILE_EXPRESSION =
  '={{ (() => { const input = String($json.body.metadata.local_file || ""); const files = input.split(",").map((value) => value.trim()).filter(Boolean); const allowed = new Set([".jpg",".jpeg",".png",".webp",".pdf",".mp3",".wav",".m4a",".mp4",".webm"]); const isSafe = (file) => { const dot = file.lastIndexOf("."); const extension = dot >= 0 ? file.slice(dot).toLowerCase() : ""; return file.length <= 255 && /^[\\p{L}\\p{N}][\\p{L}\\p{N} ._-]*$/u.test(file) && allowed.has(extension); }; if (!files.length || files.some((file) => !isSafe(file))) { throw new Error("local_file must be a supported file name placed directly in the backend uploads folder"); } return files.length === 1 ? "/home/node/uploads/" + files[0] : ""; })() }}';
const TRANSCRIPT_SUBFLOW_NODE_NAMES = [
  'SubFlow: Transcript',
  'SubFlow: Transcript from Local File',
];
/** Traces of the author's own prompt (study-abroad applications, personal examples). */
const PRIVATE_PROFILE_PATTERNS = [
  /\*\*用户画像\*\*/,
  /针对[^\n]{0,80}定制/,
  /我的背景契合度/,
  /结合[^\n|]{0,80}背景分析/,
  /申请状态::/,
  /教育申请/,
  /光遗传学|内诺/,
  /第二大脑数字管家/,
  /导师特征分析/,
];

function functionBody(fn) {
  const source = fn.toString();
  return source.slice(source.indexOf('{') + 1, source.lastIndexOf('}')).trim();
}

function buildPrepareDownloadCode() {
  return functionBody(runPrepareDownloadNode).replace(
    "'__MEDIA_RUNNER_PROGRAM__'",
    JSON.stringify(MEDIA_RUNNER_PROGRAM),
  );
}

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function buildMetadataCommandExpression() {
  const prefix = `node -e ${shellQuote(MEDIA_RUNNER_PROGRAM)} metadata `;
  return `={{ (() => { const token = String($json.resolved_video_url_token || $json.video_url_token || ""); const platform = String($json.video_platform || ""); if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token) || !/^(youtube|bilibili|douyin|tiktok|xiaohongshu|x|wechat)$/.test(platform)) { throw new Error("Validated video URL token is missing or invalid"); } return ${JSON.stringify(prefix)} + token + " " + platform; })() }}`;
}

function ensureVideoValidationNode(workflow) {
  const name = 'Code: Validate Video URL';
  let node = workflow.nodes.find((candidate) => candidate.name === name);
  if (!node) {
    node = {
      parameters: { jsCode: functionBody(runValidateVideoUrlNode) },
      id: '41054a2a-a11a-42ea-a73c-e0b62dcd63e5',
      name,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [-2496, 816],
      notesInFlow: true,
      notes:
        'Security boundary: validates HTTPS and the exact supported host allowlist before any command node.',
    };
    workflow.nodes.push(node);
  } else {
    node.parameters.jsCode = functionBody(runValidateVideoUrlNode);
    node.notesInFlow = true;
    node.notes =
      'Security boundary: validates HTTPS and the exact supported host allowlist before any command node.';
  }

  const webhookConnections = workflow.connections.Webhook?.main;
  if (!Array.isArray(webhookConnections)) {
    throw new Error('Webhook main connection is missing');
  }
  const alreadyRouted = webhookConnections.some((branch) =>
    branch.some((edge) => edge.node === name),
  );
  if (!alreadyRouted) {
    workflow.connections[name] = { main: structuredClone(webhookConnections) };
    workflow.connections.Webhook.main = [[{ node: name, type: 'main', index: 0 }]];
  }
}

const LINK_GATE = {
  validate: 'Code: Validate Video URL',
  check: 'Switch: Link Check',
  expand: 'CMD: Expand Short Link',
  expanded: 'Code: Check Expanded Link',
  reject: 'Respond: Link Error',
  router: 'Switch: Input Type',
};

function linkGateRule(outputKey, leftValue) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [
        {
          id: `link-gate-${outputKey.toLowerCase().replace(/[^a-z]+/g, '-')}`,
          leftValue,
          rightValue: '',
          operator: { type: 'string', operation: 'notEmpty', singleValue: true },
        },
      ],
      combinator: 'and',
    },
    renameOutput: true,
    outputKey,
  };
}

function putNode(workflow, node) {
  const index = workflow.nodes.findIndex((candidate) => candidate.name === node.name);
  if (index >= 0) {
    workflow.nodes[index] = { ...node, id: workflow.nodes[index].id || node.id };
  } else {
    workflow.nodes.push(node);
  }
}

function buildExpandCommandExpression() {
  const prefix = `node -e ${shellQuote(SHORT_LINK_PROGRAM)} `;
  return `={{ (() => { const token = String($json.link_expansion_token || ""); if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token)) { throw new Error("Short-link token is missing or invalid"); } return ${JSON.stringify(prefix)} + token; })() }}`;
}

/**
 * Webhook → Code: Validate Video URL → Switch: Link Check, which sends a rejected link to
 * Respond: Link Error (400/422 with ok:false and a code), a short link through
 * CMD: Expand Short Link and Code: Check Expanded Link back to itself, and anything else on
 * to Switch: Input Type.
 */
function applyLinkGate(workflow) {
  putNode(workflow, {
    parameters: {
      rules: {
        values: [
          linkGateRule(
            'Rejected',
            '={{ $json.link_error ? String($json.link_error.code || "") : "" }}',
          ),
          linkGateRule('Short link', '={{ String($json.link_expansion_token || "") }}'),
        ],
      },
      options: { fallbackOutput: 'extra', renameFallbackOutput: 'Accepted' },
    },
    id: '7c1f0d52-6a3e-4b8e-9f41-2d5b8e0c1a01',
    name: LINK_GATE.check,
    type: 'n8n-nodes-base.switch',
    typeVersion: 3.2,
    position: [0, 0],
  });
  putNode(workflow, {
    parameters: { command: buildExpandCommandExpression() },
    id: '7c1f0d52-6a3e-4b8e-9f41-2d5b8e0c1a02',
    name: LINK_GATE.expand,
    type: 'n8n-nodes-base.executeCommand',
    typeVersion: 1,
    position: [0, 0],
    onError: 'continueRegularOutput',
    notesInFlow: true,
    notes:
      'Opens b23.tv, v.douyin.com, xhslink and other short links: at most 5 redirects, each to a supported site on a public address.',
  });
  const expandedCode = functionBody(runValidateVideoUrlNode).replace(
    "const linkRole = 'screen';",
    "const linkRole = 'expanded';",
  );
  if (!expandedCode.includes("const linkRole = 'expanded';")) {
    throw new Error('Could not build Code: Check Expanded Link');
  }
  putNode(workflow, {
    parameters: { jsCode: `${URL_GLOBAL_LINE}\n${expandedCode}` },
    id: '7c1f0d52-6a3e-4b8e-9f41-2d5b8e0c1a03',
    name: LINK_GATE.expanded,
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [0, 0],
    notesInFlow: true,
    notes:
      'Checks the address a short link led to with the same rules as Code: Validate Video URL.',
  });
  putNode(workflow, {
    parameters: {
      respondWith: 'json',
      responseBody: '={{ JSON.stringify($json.link_error) }}',
      options: { responseCode: '={{ Number($json.link_error_status) || 422 }}' },
    },
    id: '7c1f0d52-6a3e-4b8e-9f41-2d5b8e0c1a04',
    name: LINK_GATE.reject,
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.2,
    position: [0, 0],
  });

  const edge = (node) => [{ node, type: 'main', index: 0 }];
  workflow.connections[LINK_GATE.validate] = { main: [edge(LINK_GATE.check)] };
  workflow.connections[LINK_GATE.check] = {
    main: [edge(LINK_GATE.reject), edge(LINK_GATE.expand), edge(LINK_GATE.router)],
  };
  workflow.connections[LINK_GATE.expand] = { main: [edge(LINK_GATE.expanded)] };
  workflow.connections[LINK_GATE.expanded] = { main: [edge(LINK_GATE.check)] };
}

/**
 * Shape the webhook answer from the items that reach Respond: Result. Copied as source into
 * that node's expressions, so it uses nothing outside itself.
 *
 * An error item whose text starts with VS_NEEDS_COOKIES (a login wall and no cookies, from the
 * media runner) is answered with a 422 and one object, but only when nothing else came back:
 * no summary, note, transcript or segments. Otherwise the answer is the 200 array the workflow
 * always sent; a classified error item in it loses the prefix and gains error_code and
 * error_platform. Every other item is passed on untouched.
 */
export function shapeResultResponse(items) {
  const marker = /^VS_NEEDS_COOKIES:([a-z]+) /;
  const filled = (value) => typeof value === 'string' && value.trim() !== '';
  let wall = null;
  const shaped = items.map((json) => {
    const match = json && typeof json.error === 'string' ? json.error.match(marker) : null;
    if (!match) return json;
    const classified = {
      ...json,
      error: json.error.slice(match[0].length),
      error_code: 'needs_cookies',
      error_platform: match[1],
    };
    wall = wall || classified;
    return classified;
  });
  const produced = shaped.some(
    (json) =>
      json &&
      (filled(json.summary) ||
        filled(json.note) ||
        filled(json.video_transcript) ||
        (Array.isArray(json.video_segments) && json.video_segments.length > 0)),
  );
  if (wall && !produced) {
    return {
      status: 422,
      body: JSON.stringify({
        ok: false,
        code: 'needs_cookies',
        error: wall.error,
        platform: wall.error_platform,
      }),
    };
  }
  return { status: 200, body: JSON.stringify(shaped) };
}

/** The error line as the parent commit's Set: Error Transcript wrote it; kept as is. */
const ERROR_TRANSCRIPT_ASSIGNMENTS = [
  {
    id: 'f880959c-7970-484b-9ebc-91bf0404f4fd',
    name: 'error',
    value:
      "={{ String($json.error?.message || $json.error || $json.stderr || $json.parsing_error_details || 'Video processing failed').trim().split(/\\r?\\n/).filter(Boolean).pop() || 'Video processing failed' }}",
    type: 'string',
  },
  {
    id: '9d7a4476-c6e1-485a-b8c4-951bc6e02d36',
    name: 'video_transcript',
    value: "={{ $json.video_transcript || '' }}",
    type: 'string',
  },
];

function applyResultResponse(workflow) {
  getNode(workflow, 'Set: Error Transcript').parameters.assignments.assignments = structuredClone(
    ERROR_TRANSCRIPT_ASSIGNMENTS,
  );
  const shape = `(${shapeResultResponse.toString()})($input.all().map((item) => item.json))`;
  getNode(workflow, 'Respond: Result').parameters = {
    respondWith: 'json',
    responseBody: `={{ ${shape}.body }}`,
    options: { responseCode: `={{ ${shape}.status }}` },
  };
}

function stableSegmentId(start, end, text) {
  const startMs = Math.round(start * 1000);
  const input = `${startMs}|${Math.round(end * 1000)}|${text}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `seg-${startMs}-${(hash >>> 0).toString(36)}`;
}

/**
 * Validate all incoming link requests before they can reach an Execute Command
 * node. The normalized URL and an opaque base64url token are carried forward;
 * raw webhook input is never interpolated into a shell command.
 *
 * The same body runs twice: as `Code: Validate Video URL` right after the webhook, and as
 * `Code: Check Expanded Link` after `CMD: Expand Short Link` (linkRole is swapped to
 * 'expanded' for that copy). A link that cannot be used is not thrown: it gets `link_error`
 * (the 4xx answer body) and `link_error_status`, and `Switch: Link Check` sends it to
 * `Respond: Link Error`. A short link gets `link_expansion_token` and goes to the expander.
 */
export function runValidateVideoUrlNode($input, $) {
  const items = $input.all();
  const linkRole = 'screen';

  // VIDEO_URL_SECURITY_V2
  const hostGroups = {
    youtube: new Set([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
    ]),
    bilibili: new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv']),
    douyin: new Set([
      'douyin.com',
      'www.douyin.com',
      'v.douyin.com',
      'iesdouyin.com',
      'www.iesdouyin.com',
    ]),
    tiktok: new Set([
      'tiktok.com',
      'www.tiktok.com',
      'm.tiktok.com',
      'vm.tiktok.com',
      'vt.tiktok.com',
    ]),
    xiaohongshu: new Set([
      'xiaohongshu.com',
      'www.xiaohongshu.com',
      'xhslink.com',
      'www.xhslink.com',
      'xhslink.cn',
      'www.xhslink.cn',
      'xhs.cn',
      'www.xhs.cn',
    ]),
    x: new Set([
      'x.com',
      'www.x.com',
      'mobile.x.com',
      'twitter.com',
      'www.twitter.com',
      'mobile.twitter.com',
      'm.twitter.com',
      't.co',
    ]),
    wechat: new Set(['mp.weixin.qq.com']),
  };
  const redirectHosts = new Set([
    'b23.tv',
    'v.douyin.com',
    'vm.tiktok.com',
    'vt.tiktok.com',
    'xhslink.com',
    'www.xhslink.com',
    'xhslink.cn',
    'www.xhslink.cn',
    'xhs.cn',
    'www.xhs.cn',
    't.co',
  ]);

  function canonicalizePlatformUrl(parsed, platform, hostname) {
    if (redirectHosts.has(hostname)) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length < 1 ||
        parts.length > 3 ||
        parts.some((part) => !/^[A-Za-z0-9_-]{1,128}$/.test(part))
      ) {
        throw new Error('Video short-link path is invalid');
      }
      return `https://${hostname}/${parts.join('/')}`;
    }

    if (platform === 'youtube') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id =
        hostname === 'youtu.be'
          ? parts[0]
          : parsed.pathname === '/watch'
            ? parsed.searchParams.get('v')
            : ['shorts', 'live', 'embed'].includes(parts[0])
              ? parts[1]
              : '';
      if (!id || !/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
        throw new Error('YouTube URL does not contain a valid video id');
      }
      return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    }

    if (platform === 'bilibili') {
      const match = parsed.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i);
      if (!match) throw new Error('Bilibili URL must use a BV video path');
      const page = parsed.searchParams.get('p');
      if (page && !/^[1-9]\d{0,3}$/.test(page)) throw new Error('Bilibili page is invalid');
      return `https://www.bilibili.com/video/${match[1]}${page ? `?p=${page}` : ''}`;
    }

    if (platform === 'douyin') {
      // v.douyin.com short links land on www.iesdouyin.com/share/video/<id>/.
      const match = parsed.pathname.match(/^\/(?:share\/)?video\/(\d{8,32})(?:\/|$)/);
      if (!match) throw new Error('Douyin URL must use a video id path');
      return `https://www.douyin.com/video/${match[1]}`;
    }

    if (platform === 'tiktok') {
      const match = parsed.pathname.match(/^\/@([A-Za-z0-9._-]{1,64})\/video\/(\d{8,32})(?:\/|$)/);
      if (!match) throw new Error('TikTok URL must use an author/video id path');
      return `https://www.tiktok.com/@${match[1]}/video/${match[2]}`;
    }

    if (platform === 'xiaohongshu') {
      const match = parsed.pathname.match(
        /^\/(?:explore|discovery\/item)\/([A-Fa-f0-9]{8,64})(?:\/|$)/,
      );
      if (!match) throw new Error('Xiaohongshu URL must use an explore/item id path');
      return `https://www.xiaohongshu.com/explore/${match[1]}`;
    }

    if (platform === 'x') {
      const match = parsed.pathname.match(
        /^\/(?:[A-Za-z0-9_]{1,32}|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})(?:\/|$)/,
      );
      if (!match) throw new Error('X URL must point to one post (/status/<id>)');
      return `https://x.com/i/status/${match[1]}`;
    }

    if (platform === 'wechat') {
      const short = parsed.pathname.match(/^\/s\/([A-Za-z0-9_-]{10,64})\/?$/);
      if (short) return `https://mp.weixin.qq.com/s/${short[1]}`;
      if (parsed.pathname === '/s' || parsed.pathname === '/s/') {
        const biz = parsed.searchParams.get('__biz') || '';
        const mid = parsed.searchParams.get('mid') || '';
        const idx = parsed.searchParams.get('idx') || '';
        const sn = parsed.searchParams.get('sn') || '';
        if (
          /^[A-Za-z0-9+/=_-]{4,64}$/.test(biz) &&
          /^\d{1,20}$/.test(mid) &&
          /^\d{1,3}$/.test(idx) &&
          /^[A-Fa-f0-9]{8,64}$/.test(sn)
        ) {
          // Built by hand: n8n's Code sandbox has no URLSearchParams.
          return `https://mp.weixin.qq.com/s?__biz=${encodeURIComponent(biz)}&mid=${mid}&idx=${idx}&sn=${sn}`;
        }
      }
      throw new Error('WeChat URL must point to one article (/s/<id>)');
    }

    throw new Error('Unsupported video platform');
  }

  // Reason codes are part of the public webhook contract (backend/README.md).
  const linkErrorStatus = {
    missing_input: 400,
    invalid_link: 400,
    unsupported_link: 422,
    short_link_failed: 422,
  };

  function linkError(code, message, details = {}) {
    const error = new Error(message);
    error.linkCode = code;
    error.host = details.host || '';
    error.platform = details.platform || '';
    return error;
  }

  function validateVideoUrl(value) {
    const raw = String(value ?? '');
    if (
      !raw ||
      raw.length > 2048 ||
      [...raw].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) === 0x7f)
    ) {
      throw linkError(
        'invalid_link',
        'Video URL is empty, too long, or contains control characters',
      );
    }

    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_error) {
      throw linkError('invalid_link', 'Video URL is invalid');
    }

    const hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      throw linkError(
        'invalid_link',
        'Video URL must use HTTPS without credentials or a custom port',
        { host: hostname },
      );
    }

    const platform = Object.entries(hostGroups).find(([, hosts]) => hosts.has(hostname))?.[0];
    if (!platform) {
      throw linkError(
        'unsupported_link',
        `Video URL hostname is not allowed: ${hostname || '(empty)'}`,
        { host: hostname },
      );
    }

    try {
      return { url: canonicalizePlatformUrl(parsed, platform, hostname), platform, hostname };
    } catch (error) {
      throw linkError('unsupported_link', error instanceof Error ? error.message : String(error), {
        host: hostname,
        platform,
      });
    }
  }

  function reject(json, error) {
    const code = linkErrorStatus[error.linkCode] ? error.linkCode : 'short_link_failed';
    const answer = {
      ok: false,
      code,
      error: String(error.message || 'Video URL could not be used').slice(0, 300),
    };
    if (error.host) answer.host = String(error.host).slice(0, 253);
    if (error.platform) answer.platform = error.platform;
    delete json.validated_video_url;
    delete json.video_url_token;
    delete json.link_expansion_token;
    json.link_error = answer;
    json.link_error_status = linkErrorStatus[code];
  }

  function accept(json, validated) {
    json.body.metadata.link = validated.url;
    json.validated_video_url = validated.url;
    json.video_platform = validated.platform;
    json.video_url_token = Buffer.from(validated.url, 'utf8').toString('base64url');
  }

  if (linkRole === 'expanded') {
    // Input: what CMD: Expand Short Link printed (or its error). The request itself is the
    // item that went into the expander, read back from the first copy of this node.
    const sources = $('Code: Validate Video URL').all();
    return items.map((item, index) => {
      const source = sources[index] || sources[0];
      const json = JSON.parse(JSON.stringify(source.json));
      const shortLink = String(json.validated_video_url || '');
      delete json.link_expansion_token;
      const shortHost = (() => {
        try {
          return new URL(shortLink).hostname;
        } catch (_error) {
          return '';
        }
      })();

      let answer = null;
      try {
        answer = JSON.parse(
          String(item.json?.stdout || '')
            .trim()
            .split(/\r?\n/)
            .pop(),
        );
      } catch (_error) {
        answer = null;
      }

      try {
        if (!answer || typeof answer !== 'object') {
          const detail =
            String(item.json?.error?.message || item.json?.error || item.json?.stderr || '')
              .trim()
              .split(/\r?\n/)
              .filter(Boolean)
              .pop() || 'the expander gave no answer';
          throw linkError('short_link_failed', `Short link could not be opened: ${detail}`, {
            host: shortHost,
          });
        }
        if (answer.ok !== true) {
          throw linkError(
            String(answer.code || ''),
            String(answer.error || 'Short link could not be opened'),
            { host: String(answer.host || shortHost) },
          );
        }
        const validated = validateVideoUrl(answer.url);
        if (redirectHosts.has(validated.hostname)) {
          throw linkError('short_link_failed', 'Short link did not reach a video page', {
            host: validated.hostname,
          });
        }
        if (validated.platform !== json.video_platform) {
          throw linkError(
            'unsupported_link',
            `Short link leads to another site: ${validated.hostname}`,
            { host: validated.hostname, platform: validated.platform },
          );
        }
        // The request fields keep the link as sent (as before short links were opened here);
        // downloads and metadata read the resolved address.
        json.resolved_video_url = validated.url;
        json.resolved_video_url_token = Buffer.from(validated.url, 'utf8').toString('base64url');
      } catch (error) {
        reject(json, error);
      }
      return { json, pairedItem: { item: index } };
    });
  }

  const filled = (value) => typeof value === 'string' && value.trim() !== '';
  for (const item of items) {
    const body = item.json?.body;
    const metadata =
      body && typeof body === 'object' && body.metadata && typeof body.metadata === 'object'
        ? body.metadata
        : null;
    const hasLink = Boolean(metadata) && Object.prototype.hasOwnProperty.call(metadata, 'link');

    // The same routes Switch: Input Type knows: the health check and cookie upload (by name),
    // a local file, a finished note, a pasted transcript, a link.
    const managed = body && (body.name === 'test' || body.name === 'save-cookies');
    if (
      !managed &&
      !hasLink &&
      !(
        metadata &&
        (filled(metadata.local_file) ||
          filled(metadata.output) ||
          filled(metadata.provided_transcript))
      )
    ) {
      reject(
        item.json,
        linkError(
          'missing_input',
          'Send metadata.link, metadata.provided_transcript, metadata.local_file or metadata.output',
        ),
      );
      continue;
    }
    if (!hasLink) continue;
    if (!filled(metadata.link)) {
      reject(
        item.json,
        linkError('invalid_link', 'metadata.link must be a non-empty string when it is sent'),
      );
      continue;
    }

    try {
      const validated = validateVideoUrl(metadata.link);
      accept(item.json, validated);
      if (redirectHosts.has(validated.hostname)) {
        // Opened by CMD: Expand Short Link, then checked again by Code: Check Expanded Link.
        item.json.link_expansion_token = item.json.video_url_token;
      }
    } catch (error) {
      reject(item.json, error);
    }
  }

  return items;
}

/**
 * A fixed child program used by every media-related Execute Command node. The
 * only dynamic URL input is a base64url token. The child validates it again and
 * invokes yt-dlp with an argument array (never a constructed shell fragment).
 */
/** The end of a failed command's output (yt-dlp prints its fatal error last), up to 4000 chars. */
export function failureDetail(stderr, stdout) {
  const text = String(stderr || stdout || '').trim();
  return text.length > 4000 ? text.slice(-4000).replace(/^[^\n]*\n/, '') : text;
}

/**
 * The line to report when yt-dlp stopped at a login wall and the backend holds no cookies
 * for that platform, or '' otherwise. Only the final fatal error (the last line that starts
 * with "ERROR:") is read: warnings that mention cookies, server errors (HTTP 5xx) and network
 * timeouts are not login walls. Respond: Result turns the VS_NEEDS_COOKIES prefix into
 * code "needs_cookies". Embedded in the media runner, so it uses nothing outside itself.
 */
export function needsCookiesMessage(detail, platform, hasCookies) {
  const cookiePlatforms = ['youtube', 'bilibili', 'douyin', 'tiktok', 'xiaohongshu', 'x'];
  if (hasCookies || !cookiePlatforms.includes(platform)) return '';
  const fatal =
    String(detail || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^ERROR:/.test(line))
      .pop() || '';
  if (!fatal) return '';
  const loginWall =
    /fresh cookies|--cookies-from-browser or --cookies|cookies (?:are|is) (?:needed|required)|sign in to confirm|log ?in required|requires? (?:authentication|login|logging in)|only available (?:for|to) registered users|account cookies/i;
  const notLogin =
    /HTTP Error 5\d\d|\b5\d\d (?:Server Error|Internal|Bad Gateway|Service Unavailable|Gateway)|timed? ?out|timeout|temporar(?:y|ily)|connection (?:reset|refused|aborted)|network is unreachable|getaddrinfo|name resolution|ssl|certificate/i;
  if (!loginWall.test(fatal) || notLogin.test(fatal)) return '';
  return `VS_NEEDS_COOKIES:${platform} ${fatal.slice(0, 300)}`;
}

async function mediaCommandRunner() {
  const fs = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const https = await import('node:https');
  const dns = await import('node:dns');
  // Every request this program makes itself goes through the guarded client: plain HTTPS,
  // an allowed host per call, each redirect checked, and a public address bound to the socket.
  const net = createGuardedHttp({
    transport: https,
    lookup: createGuardedLookup(dns.lookup),
    port: 443,
  });

  const action = process.argv[1];
  const token = process.argv[2];
  const claimedPlatform = process.argv[3];
  const stem = process.argv[4] || '';

  const hostGroups = {
    youtube: new Set([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
    ]),
    bilibili: new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv']),
    douyin: new Set([
      'douyin.com',
      'www.douyin.com',
      'v.douyin.com',
      'iesdouyin.com',
      'www.iesdouyin.com',
    ]),
    tiktok: new Set([
      'tiktok.com',
      'www.tiktok.com',
      'm.tiktok.com',
      'vm.tiktok.com',
      'vt.tiktok.com',
    ]),
    xiaohongshu: new Set([
      'xiaohongshu.com',
      'www.xiaohongshu.com',
      'xhslink.com',
      'www.xhslink.com',
      'xhslink.cn',
      'www.xhslink.cn',
      'xhs.cn',
      'www.xhs.cn',
    ]),
    x: new Set([
      'x.com',
      'www.x.com',
      'mobile.x.com',
      'twitter.com',
      'www.twitter.com',
      'mobile.twitter.com',
      'm.twitter.com',
      't.co',
    ]),
    wechat: new Set(['mp.weixin.qq.com']),
  };
  const shortHosts = new Set([
    'b23.tv',
    'v.douyin.com',
    'vm.tiktok.com',
    'vt.tiktok.com',
    'xhslink.com',
    'www.xhslink.com',
    'xhslink.cn',
    'www.xhslink.cn',
    'xhs.cn',
    'www.xhs.cn',
    't.co',
  ]);
  let activePlatform = '';
  const cookiePaths = {
    youtube: '/home/node/cookies/youtube_cookies.txt',
    bilibili: '/home/node/cookies/bilibili_cookies.txt',
    douyin: '/home/node/cookies/douyin_cookies.txt',
    tiktok: '/home/node/cookies/tiktok_cookies.txt',
    xiaohongshu: '/home/node/cookies/xiaohongshu_cookies.txt',
    x: '/home/node/cookies/x_cookies.txt',
  };

  function canonicalizePlatformUrl(parsed, platform, hostname) {
    if (shortHosts.has(hostname)) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length < 1 ||
        parts.length > 3 ||
        parts.some((part) => !/^[A-Za-z0-9_-]{1,128}$/.test(part))
      ) {
        throw new Error('Video short-link path is invalid');
      }
      return `https://${hostname}/${parts.join('/')}`;
    }

    if (platform === 'youtube') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id =
        hostname === 'youtu.be'
          ? parts[0]
          : parsed.pathname === '/watch'
            ? parsed.searchParams.get('v')
            : ['shorts', 'live', 'embed'].includes(parts[0])
              ? parts[1]
              : '';
      if (!id || !/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
        throw new Error('YouTube URL does not contain a valid video id');
      }
      return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    }

    if (platform === 'bilibili') {
      const match = parsed.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i);
      if (!match) throw new Error('Bilibili URL must use a BV video path');
      const page = parsed.searchParams.get('p');
      if (page && !/^[1-9]\d{0,3}$/.test(page)) throw new Error('Bilibili page is invalid');
      return `https://www.bilibili.com/video/${match[1]}${page ? `?p=${page}` : ''}`;
    }

    if (platform === 'douyin') {
      // v.douyin.com short links land on www.iesdouyin.com/share/video/<id>/.
      const match = parsed.pathname.match(/^\/(?:share\/)?video\/(\d{8,32})(?:\/|$)/);
      if (!match) throw new Error('Douyin URL must use a video id path');
      return `https://www.douyin.com/video/${match[1]}`;
    }

    if (platform === 'tiktok') {
      const match = parsed.pathname.match(/^\/@([A-Za-z0-9._-]{1,64})\/video\/(\d{8,32})(?:\/|$)/);
      if (!match) throw new Error('TikTok URL must use an author/video id path');
      return `https://www.tiktok.com/@${match[1]}/video/${match[2]}`;
    }

    if (platform === 'xiaohongshu') {
      const match = parsed.pathname.match(
        /^\/(?:explore|discovery\/item)\/([A-Fa-f0-9]{8,64})(?:\/|$)/,
      );
      if (!match) throw new Error('Xiaohongshu URL must use an explore/item id path');
      return `https://www.xiaohongshu.com/explore/${match[1]}`;
    }

    if (platform === 'x') {
      const match = parsed.pathname.match(
        /^\/(?:[A-Za-z0-9_]{1,32}|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})(?:\/|$)/,
      );
      if (!match) throw new Error('X URL must point to one post (/status/<id>)');
      return `https://x.com/i/status/${match[1]}`;
    }

    if (platform === 'wechat') {
      const short = parsed.pathname.match(/^\/s\/([A-Za-z0-9_-]{10,64})\/?$/);
      if (short) return `https://mp.weixin.qq.com/s/${short[1]}`;
      if (parsed.pathname === '/s' || parsed.pathname === '/s/') {
        const biz = parsed.searchParams.get('__biz') || '';
        const mid = parsed.searchParams.get('mid') || '';
        const idx = parsed.searchParams.get('idx') || '';
        const sn = parsed.searchParams.get('sn') || '';
        if (
          /^[A-Za-z0-9+/=_-]{4,64}$/.test(biz) &&
          /^\d{1,20}$/.test(mid) &&
          /^\d{1,3}$/.test(idx) &&
          /^[A-Fa-f0-9]{8,64}$/.test(sn)
        ) {
          // Built by hand: n8n's Code sandbox has no URLSearchParams.
          return `https://mp.weixin.qq.com/s?__biz=${encodeURIComponent(biz)}&mid=${mid}&idx=${idx}&sn=${sn}`;
        }
      }
      throw new Error('WeChat URL must point to one article (/s/<id>)');
    }

    throw new Error('Unsupported video platform');
  }

  function validateVideoUrl(value, expectedPlatform = '') {
    const raw = String(value ?? '');
    if (
      !raw ||
      raw.length > 2048 ||
      [...raw].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) === 0x7f)
    ) {
      throw new Error('Video URL is empty, too long, or contains control characters');
    }
    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_error) {
      throw new Error('Video URL is invalid');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      throw new Error('Video URL must use HTTPS without credentials or a custom port');
    }
    const hostname = parsed.hostname.toLowerCase();
    const platform = Object.entries(hostGroups).find(([, hosts]) => hosts.has(hostname))?.[0];
    if (!platform || (expectedPlatform && platform !== expectedPlatform)) {
      throw new Error(`Video URL hostname is not allowed for ${expectedPlatform || 'media'}`);
    }
    return {
      url: canonicalizePlatformUrl(parsed, platform, hostname),
      platform,
      hostname,
    };
  }

  function decodeToken(value) {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(String(value || ''))) {
      throw new Error('Video URL token is invalid');
    }
    const decoded = Buffer.from(value, 'base64url').toString('utf8');
    const canonical = Buffer.from(decoded, 'utf8').toString('base64url');
    if (canonical !== value) throw new Error('Video URL token is not canonical');
    return decoded;
  }

  async function resolveRestrictedRedirects(input, platform) {
    let current = validateVideoUrl(input, platform);
    for (let count = 0; count < 5; count += 1) {
      // Canonical links are already final. Following them can loop: Bilibili redirects
      // /video/BV… to /video/BV…/, which canonicalisation turns back into the first URL.
      if (!shortHosts.has(current.hostname)) return current.url;
      const response = await net.once(current.url, {
        headers: { 'user-agent': 'Mozilla/5.0', range: 'bytes=0-0' },
        timeoutMs: 15000,
      });
      response.destroy();

      if (![301, 302, 303, 307, 308].includes(response.statusCode)) {
        throw new Error('Video short link did not resolve to a canonical platform URL');
      }
      const location = response.headers.location;
      if (!location) throw new Error('Short-link redirect did not include a location');
      current = validateVideoUrl(new URL(location, current.url).toString(), platform);
    }
    throw new Error('Short-link redirect limit exceeded');
  }

  function run(binary, args, options = {}) {
    const result = spawnSync(binary, args, {
      encoding: 'utf8',
      maxBuffer: options.maxBuffer || 16 * 1024 * 1024,
      timeout: options.timeout || 5 * 60 * 1000,
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0 && !options.allowFailure) {
      const detail = failureDetail(result.stderr, result.stdout);
      if (binary === 'yt-dlp' && activePlatform) {
        const cookiePath = cookiePaths[activePlatform];
        const hasCookies =
          Boolean(cookiePath) && fs.existsSync(cookiePath) && fs.statSync(cookiePath).size > 0;
        const loginWall = needsCookiesMessage(detail, activePlatform, hasCookies);
        if (loginWall) throw new Error(loginWall);
      }
      throw new Error(`${binary} failed with exit code ${result.status}: ${detail}`);
    }
    return result;
  }

  function platformArgs(platform) {
    const args = [];
    const cookiePath = cookiePaths[platform];
    if (cookiePath && fs.existsSync(cookiePath) && fs.statSync(cookiePath).size > 0) {
      args.push('--cookies', cookiePath);
    }
    if (platform === 'bilibili') {
      args.push(
        '--user-agent',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125 Safari/537.36',
        '--referer',
        'https://www.bilibili.com/',
        '--add-header',
        'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8',
        // Some hosts answer HTTP 567 to a request for a whole file; by ranges, they send it.
        '--http-chunk-size',
        '10M',
      );
    }
    return args;
  }

  function cleanLine(value) {
    return String(value ?? '')
      .split(String.fromCharCode(0))
      .join(' ')
      .replace(/[\r\n]+/g, ' ')
      .trim();
  }

  async function bilibiliMetadata(link) {
    let match = link.match(/BV[0-9A-Za-z]+/i);
    if (!match) throw new Error('Bilibili video id not found after restricted redirect resolution');
    const bvid = match[0];
    const endpoint = `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`;
    const response = await net.get(endpoint, {
      allowed: (host) => host === 'api.bilibili.com',
      headers: {
        'user-agent': 'Mozilla/5.0',
        referer: 'https://www.bilibili.com/',
      },
      timeoutMs: 15000,
      maxHops: 0,
    });
    if (!response.ok) throw new Error(`Bilibili metadata HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.code !== 0 || !payload.data) {
      throw new Error(payload.message || 'Bilibili metadata request failed');
    }
    const data = payload.data;
    process.stdout.write(
      [
        cleanLine(data.title),
        cleanLine(data.owner?.name),
        cleanLine(data.duration),
        cleanLine(data.pic).replace(/^http:/, 'https:'),
        'BiliBili',
      ].join('\n') + '\n',
    );
  }

  function normalizeLanguage(code) {
    return String(code || '')
      .trim()
      .replace(/_/g, '-')
      .replace(/^zh-hans$/i, 'zh-CN')
      .replace(/^zh-hant$/i, 'zh-TW');
  }

  function languageBase(code) {
    const normalized = normalizeLanguage(code).toLowerCase();
    // TikTok names tracks with three-letter codes: eng-US, cmn-Hans-CN, jpn-JP.
    if (/^(zh|cmn|zho|yue)/.test(normalized)) return 'zh';
    if (normalized.startsWith('ja') || normalized === 'jp' || normalized.startsWith('jpn'))
      return 'ja';
    if (normalized.startsWith('en')) return 'en';
    const head = normalized.split('-')[0] || '';
    const threeLetter = {
      spa: 'es',
      fra: 'fr',
      deu: 'de',
      kor: 'ko',
      rus: 'ru',
      por: 'pt',
      ita: 'it',
      vie: 'vi',
      tha: 'th',
      ind: 'id',
      ara: 'ar',
    };
    return threeLetter[head] || head;
  }

  // A rough guess at a title's language from its script, for sites that do not say which
  // subtitle track is the original.
  function scriptLanguage(text) {
    const value = String(text || '');
    if (/[\u3040-\u30ff]/.test(value)) return 'ja';
    if (/[\uac00-\ud7af]/.test(value)) return 'ko';
    if (/[\u4e00-\u9fff]/.test(value)) return 'zh';
    if (/[A-Za-z]/.test(value)) return 'en';
    return '';
  }

  // Subtitles stay in the language spoken in the video; a translation could change what was said,
  // and the summary step translates anyway. Each selector returns one exact track name, or '' to
  // send the audio to speech-to-text in its own language.

  // Bilibili: uploader subtitles before Bilibili's AI ones (which need a logged-in cookie).
  // Bilibili does not say which AI track is a translation, so among several only the one in the
  // title's language counts; a lone track is the original. Danmaku is not a transcript.
  function selectBilibiliSubtitle(info) {
    const tracks = Object.keys(info.subtitles || {})
      .filter((key) => key && key !== 'danmaku' && key !== 'live_chat')
      .sort();
    const spoken = scriptLanguage(info.title);
    const base = (key) => languageBase(key.replace(/^ai-/i, ''));
    const uploader = tracks.filter((key) => !/^ai-/i.test(key));
    const ai = tracks.filter((key) => /^ai-/i.test(key));
    return (
      uploader.find((key) => base(key) === spoken) ||
      ai.find((key) => base(key) === spoken) ||
      (uploader.length === 1 ? uploader[0] : '') ||
      (uploader.length === 0 && ai.length === 1 ? ai[0] : '')
    );
  }

  // TikTok: its page marks machine-translated captions (Source "MT") and gives the video's text
  // language; yt-dlp keeps neither, so they are read from the page. Without the page a lone track
  // is the original (translations only come next to one); with several, the audio is transcribed.
  async function tiktokCaptionInfo(link) {
    try {
      const response = await net.get(link, {
        allowed: (host) => /(^|\.)tiktok\.com$/.test(host),
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
        },
        timeoutMs: 20000,
        maxHops: 5,
      });
      if (!response.ok) {
        response.cancel();
        return null;
      }
      const html = await response.text(4 * 1024 * 1024);
      const match = html.match(
        /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/,
      );
      if (!match) return null;
      const item = JSON.parse(match[1])?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo
        ?.itemStruct;
      if (!item) return null;
      return {
        captions: Array.isArray(item.video?.subtitleInfos) ? item.video.subtitleInfos : [],
        textLanguage: String(item.textLanguage || ''),
      };
    } catch {
      return null;
    }
  }

  function selectTikTokSubtitle(info, page) {
    const tracks = [
      ...Object.keys(info.subtitles || {}),
      ...Object.keys(info.automatic_captions || {}),
    ].filter((key) => key && key !== 'live_chat');
    if (!page) return tracks.length === 1 ? tracks[0] : '';
    const original = page.captions
      .filter((caption) => String(caption?.Source || '').toUpperCase() !== 'MT')
      .map((caption) => String(caption?.LanguageCodeName || ''))
      .filter((name) => tracks.includes(name));
    const spoken = languageBase(page.textLanguage);
    return original.find((name) => spoken && languageBase(name) === spoken) || original[0] || '';
  }

  function selectSubtitleLanguages(info) {
    if (validated.platform === 'bilibili') return selectBilibiliSubtitle(info);
    const keys = (object) => Object.keys(object || {}).filter((key) => key && key !== 'live_chat');
    const manual = keys(info.subtitles);
    const automatic = keys(info.automatic_captions);
    const all = [...manual, ...automatic];
    const hints = [];
    const addHint = (value) => {
      const normalized = normalizeLanguage(value);
      if (normalized && !hints.includes(normalized)) hints.push(normalized);
    };
    [
      info.language,
      info.original_language,
      info.audio_language,
      info.default_audio_language,
      info.track_language,
    ].forEach(addHint);
    for (const format of info.formats || []) {
      if (format?.language && (format.vcodec === 'none' || format.acodec !== 'none')) {
        addHint(format.language);
      }
    }
    const patternsFor = (language) => {
      const base = languageBase(language);
      if (base === 'zh') return ['zh', 'zh-CN', 'zh-TW', 'zh-Hans', 'zh-Hant', 'zh.*'];
      if (base === 'ja') return ['ja', 'ja.*'];
      if (base === 'en') return ['en', 'en.*'];
      const normalized = normalizeLanguage(language);
      return [normalized, base ? `${base}.*` : ''].filter(Boolean);
    };
    const availableFor = (hint) =>
      all.filter(
        (key) =>
          normalizeLanguage(key).toLowerCase() === normalizeLanguage(hint).toLowerCase() ||
          languageBase(key) === languageBase(hint),
      );
    for (const hint of hints) {
      if (availableFor(hint).length > 0) return patternsFor(hint).join(',');
    }
    const allBases = [...new Set(all.map(languageBase).filter(Boolean))];
    if (allBases.length === 1) return patternsFor(allBases[0]).join(',');
    const manualBases = [...new Set(manual.map(languageBase).filter(Boolean))];
    if (manual.length > 0 && manualBases.length === 1) {
      return patternsFor(manualBases[0]).join(',');
    }
    return '';
  }

  // WeChat articles: yt-dlp has no extractor for them. The page lists the addresses of the
  // videos uploaded to it (mpvideo.qpic.cn); the audio is cut from the smallest file. Every
  // address is checked before it is fetched, and again after each redirect: HTTPS on the
  // default port, an allowed host, and a public IP.
  const WECHAT_PAGE_HOSTS = new Set(['mp.weixin.qq.com']);
  const WECHAT_MEDIA_HOST = /^mpvideo\.qpic\.cn$/;
  const WECHAT_MAX_BYTES = 600 * 1024 * 1024;
  const WECHAT_MAX_SECONDS = 4 * 60 * 60;
  const BROWSER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0 Safari/537.36';

  // WeChat pages and media through the guarded client; redirects are checked hop by hop.
  async function guardedFetch(target, allowed, timeout) {
    return net.get(target, {
      allowed,
      headers: { 'user-agent': BROWSER_AGENT, referer: 'https://mp.weixin.qq.com/' },
      timeoutMs: timeout,
      maxHops: 3,
    });
  }

  function decodeWechat(value) {
    return String(value || '')
      .replace(/\\x26/g, '&')
      .replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }

  async function wechatPage(link) {
    const response = await guardedFetch(link, (host) => WECHAT_PAGE_HOSTS.has(host), 30000);
    if (!response.ok) throw new Error(`WeChat article HTTP ${response.status}`);
    const html = await response.text(12 * 1024 * 1024);
    if (/环境异常|完成验证后即可继续访问|wappoc_appmsgcaptcha/.test(html)) {
      throw new Error('WECHAT_VERIFY: WeChat asked for a verification before showing the article');
    }
    if (/该内容已被发布者删除|此内容因违规无法查看|内容已删除/.test(html)) {
      throw new Error('WECHAT_DELETED: the article was deleted or blocked');
    }
    const meta = (property) => {
      const match = html.match(
        new RegExp(`<meta[^>]+property="${property}"[^>]+content="([^"]*)"`, 'i'),
      );
      return match ? decodeWechat(match[1]).trim() : '';
    };
    // The first uploaded video: its list of qualities, each with a size and an address. The
    // page's script also has empty copies of the list; the first one with an address counts.
    const block =
      html
        .split('mp_video_trans_info:')
        .slice(1)
        .map((part) => part.slice(0, Math.max(0, part.indexOf(']'))))
        .find((part) => /url:\s*'/.test(part)) || '';
    const formats = [];
    for (const entry of block.split('{').slice(1)) {
      const url = entry.match(/url:\s*'([^']+)'/);
      if (!url) continue;
      const number = (name) => {
        const match = entry.match(new RegExp(`${name}:\\s*'(\\d+)'`));
        return match ? Number(match[1]) : 0;
      };
      formats.push({
        url: decodeWechat(url[1]).replace(/^http:\/\//, 'https://'),
        size: number('filesize'),
        seconds: number('duration'),
        audioSeconds: number('aDuration'),
      });
    }
    formats.sort((a, b) => (a.size || Infinity) - (b.size || Infinity));
    return {
      title: meta('og:title'),
      author: meta('og:article:author'),
      cover: meta('og:image').replace(/^http:\/\//, 'https://'),
      video: formats[0] || null,
      channels: /<mp-common-videosnap\b/.test(html),
    };
  }

  function wechatNoVideo(page) {
    if (page.channels) {
      return new Error(
        'WECHAT_CHANNELS_VIDEO: the video in this article is a Channels (视频号) video, which has no download address',
      );
    }
    return new Error('WECHAT_NO_VIDEO: this WeChat article has no uploaded video');
  }

  async function wechatMetadata(link) {
    const page = await wechatPage(link);
    if (!page.video) throw wechatNoVideo(page);
    const seconds = page.video.seconds;
    const clock = seconds
      ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      : '';
    process.stdout.write(
      [cleanLine(page.title), cleanLine(page.author), clock, cleanLine(page.cover), 'WeChat'].join(
        '\n',
      ) + '\n',
    );
  }

  async function wechatAudio(link, stem) {
    const page = await wechatPage(link);
    if (!page.video) throw wechatNoVideo(page);
    if (page.video.seconds > WECHAT_MAX_SECONDS) {
      throw new Error('WECHAT_TOO_LONG: the video is longer than 4 hours');
    }
    if (page.video.seconds > 0 && page.video.audioSeconds === 0) {
      throw new Error('WECHAT_SILENT: the video in this article has no sound');
    }
    if (page.video.size > WECHAT_MAX_BYTES) {
      throw new Error('WECHAT_TOO_LARGE: the video file is larger than 600 MB');
    }
    const videoPath = `/home/node/files/${stem}.wechat.mp4`;
    const audioPath = `/home/node/files/${stem}.mp3`;
    try {
      const response = await guardedFetch(
        page.video.url,
        (host) => WECHAT_MEDIA_HOST.test(host),
        20 * 60 * 1000,
      );
      if (!response.ok || !response.body) throw new Error(`WeChat video HTTP ${response.status}`);
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > WECHAT_MAX_BYTES) {
        throw new Error('WECHAT_TOO_LARGE: the video file is larger than 600 MB');
      }
      const out = fs.createWriteStream(videoPath);
      let received = 0;
      try {
        for await (const chunk of response.body) {
          received += chunk.length;
          if (received > WECHAT_MAX_BYTES) {
            throw new Error('WECHAT_TOO_LARGE: the video file is larger than 600 MB');
          }
          if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve));
        }
      } finally {
        await new Promise((resolve) => out.end(resolve));
      }
      // Only the sound is kept; the video file goes as soon as it is cut.
      run(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          videoPath,
          '-vn',
          '-t',
          String(WECHAT_MAX_SECONDS),
          '-ac',
          '1',
          '-b:a',
          '64k',
          audioPath,
        ],
        { timeout: 20 * 60 * 1000 },
      );
    } finally {
      fs.rmSync(videoPath, { force: true });
    }
    process.stdout.write(`${audioPath}\n`);
  }

  if (!['metadata', 'audio', 'subtitles'].includes(action)) {
    throw new Error('Unsupported media action');
  }
  if (!hostGroups[claimedPlatform]) throw new Error('Claimed media platform is invalid');
  if (action !== 'metadata' && !/^[A-Za-z0-9_-]{1,96}$/.test(stem)) {
    throw new Error('Media output stem is invalid');
  }

  // Downloaded audio and subtitles are only needed during their own job; drop day-old ones.
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  for (const name of fs.readdirSync('/home/node/files')) {
    if (!/^(?:audio|subtitle)_[A-Za-z0-9_-]+\.[A-Za-z0-9.-]+$/.test(name)) continue;
    const file = `/home/node/files/${name}`;
    try {
      if (fs.statSync(file).mtimeMs < dayAgo) fs.rmSync(file, { force: true });
    } catch {
      // another job may have removed it already
    }
  }

  const decoded = decodeToken(token);
  const validated = validateVideoUrl(decoded, claimedPlatform);
  activePlatform = validated.platform;
  const link = await resolveRestrictedRedirects(validated.url, validated.platform);
  const commonArgs = [
    '--ignore-config',
    // YouTube needs a JavaScript runtime for its player challenges; node is in the image.
    '--js-runtimes',
    'node',
    '--no-playlist',
    '--socket-timeout',
    '20',
    ...platformArgs(validated.platform),
  ];

  if (validated.platform === 'wechat' && action === 'metadata') {
    await wechatMetadata(link);
    return;
  }
  if (validated.platform === 'wechat' && action === 'audio') {
    await wechatAudio(link, stem);
    return;
  }

  if (action === 'metadata') {
    if (validated.platform === 'bilibili') {
      try {
        await bilibiliMetadata(link);
        return;
      } catch {
        // The public view API answers 412 to unsigned requests at times; yt-dlp signs its own.
      }
    }
    const result = run(
      'yt-dlp',
      [
        ...commonArgs,
        '--print',
        '%(title)s',
        '--print',
        '%(uploader)s',
        '--print',
        '%(duration_string)s',
        '--print',
        '%(thumbnail)s',
        '--print',
        '%(extractor_key)s',
        link,
      ],
      { timeout: 2 * 60 * 1000 },
    );
    process.stdout.write(result.stdout);
    return;
  }

  if (action === 'audio') {
    const outputTemplate = `/home/node/files/${stem}.%(ext)s`;
    const result = run(
      'yt-dlp',
      [
        ...commonArgs,
        '-x',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '64K',
        '--force-overwrites',
        '--output',
        outputTemplate,
        link,
      ],
      { timeout: 30 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 },
    );
    process.stdout.write(result.stdout || `/home/node/files/${stem}.mp3\n`);
    return;
  }

  if (!['youtube', 'bilibili', 'tiktok'].includes(validated.platform)) {
    process.stdout.write(`__NATIVE_SUBTITLE_SKIPPED__=${validated.platform}\n`);
    return;
  }

  for (const name of fs.readdirSync('/home/node/files')) {
    if (name.startsWith(`${stem}.`) && /\.(?:srt|vtt|json3)$/i.test(name)) {
      fs.rmSync(`/home/node/files/${name}`, { force: true });
    }
  }
  const metadataResult = run(
    'yt-dlp',
    // Bilibili lists subtitles only when they are asked for; the flags write nothing here.
    [
      ...commonArgs,
      '--skip-download',
      '--write-subs',
      '--write-auto-subs',
      '--dump-single-json',
      link,
    ],
    { allowFailure: true, timeout: 2 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 },
  );
  if (metadataResult.status !== 0) {
    process.stdout.write('__NATIVE_SUBTITLE_UNCERTAIN_ORIGINAL_LANGUAGE__=1\n');
    process.stdout.write(String(metadataResult.stderr || '').slice(0, 4000));
    return;
  }

  let info;
  try {
    info = JSON.parse(metadataResult.stdout);
  } catch (_error) {
    process.stdout.write('__NATIVE_SUBTITLE_UNCERTAIN_ORIGINAL_LANGUAGE__=1\n');
    return;
  }
  const languages =
    validated.platform === 'tiktok'
      ? selectTikTokSubtitle(info, await tiktokCaptionInfo(link))
      : selectSubtitleLanguages(info);
  if (!languages) {
    process.stdout.write('__NATIVE_SUBTITLE_UNCERTAIN_ORIGINAL_LANGUAGE__=1\n');
    return;
  }
  process.stdout.write(`__NATIVE_SUBTITLE_LANGS__=${languages}\n`);

  const subtitleResult = run(
    'yt-dlp',
    [
      ...commonArgs,
      '--skip-download',
      '--write-subs',
      '--write-auto-subs',
      '--sub-langs',
      languages,
      '--sub-format',
      'srt/vtt/best',
      '--convert-subs',
      'srt',
      '--output',
      `/home/node/files/${stem}.%(ext)s`,
      link,
    ],
    { allowFailure: true, timeout: 5 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 },
  );
  const subtitleName = fs
    .readdirSync('/home/node/files')
    .filter((name) => name.startsWith(`${stem}.`) && /\.(?:srt|vtt)$/i.test(name))
    .sort()[0];
  if (!subtitleName) {
    process.stdout.write('__NATIVE_SUBTITLE_MISSING__=1\n');
    process.stdout.write(String(subtitleResult.stderr || '').slice(0, 4000));
    return;
  }
  const subtitlePath = `/home/node/files/${subtitleName}`;
  process.stdout.write(`__NATIVE_SUBTITLE_FILE__=${subtitlePath}\n`);
  process.stdout.write(fs.readFileSync(subtitlePath, 'utf8'));
}

const MEDIA_RUNNER_PROGRAM = `(async () => {
${guardedNetworkSource()}
${failureDetail.toString()}
${needsCookiesMessage.toString()}
await (${mediaCommandRunner.toString()})();
})().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });`;

/**
 * Hosts the backend takes, per platform, and the short-link hosts among them. The Code nodes
 * and the media runner keep their own copies (n8n copies each function body into its node);
 * tests/link-gate.test.mjs checks those copies agree with these lists.
 */
export const VIDEO_HOST_GROUPS = {
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'],
  bilibili: ['bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv'],
  douyin: ['douyin.com', 'www.douyin.com', 'v.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
  xiaohongshu: [
    'xiaohongshu.com',
    'www.xiaohongshu.com',
    'xhslink.com',
    'www.xhslink.com',
    'xhslink.cn',
    'www.xhslink.cn',
    'xhs.cn',
    'www.xhs.cn',
  ],
  x: [
    'x.com',
    'www.x.com',
    'mobile.x.com',
    'twitter.com',
    'www.twitter.com',
    'mobile.twitter.com',
    'm.twitter.com',
    't.co',
  ],
  wechat: ['mp.weixin.qq.com'],
};

export const VIDEO_SHORT_LINK_HOSTS = [
  'b23.tv',
  'v.douyin.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'xhslink.com',
  'www.xhslink.com',
  'xhslink.cn',
  'www.xhslink.cn',
  'xhs.cn',
  'www.xhs.cn',
  't.co',
];

const SHORT_LINK_MAX_HOPS = 5;
const SHORT_LINK_TIMEOUT_MS = 8000;

/*
 * Guarded network access, shared by CMD: Expand Short Link (SHORT_LINK_PROGRAM) and the media
 * runner (MEDIA_RUNNER_PROGRAM). The functions below are copied as source into both programs,
 * so each one uses only its arguments, other functions of this block and Node built-ins.
 * yt-dlp and ffmpeg run as their own processes and are not covered by this.
 */

/**
 * True unless the address is global unicast: parsed to bytes, then checked against the IANA
 * IPv4 and IPv6 special-purpose registries (loopback, private, link-local, CGNAT, documentation,
 * benchmarking, NAT64, 6to4, Teredo, multicast, reserved). Anything unparsable counts as private.
 */
export function isPrivateAddress(address) {
  function parseIPv4(text) {
    const parts = text.split('.');
    if (parts.length !== 4) return null;
    const bytes = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : 256));
    return bytes.every((byte) => byte <= 255) ? bytes : null;
  }
  function parseIPv6(input) {
    let text = input;
    const lastColon = text.lastIndexOf(':');
    if (text.indexOf('.', lastColon) !== -1) {
      const v4 = parseIPv4(text.slice(lastColon + 1));
      if (!v4) return null;
      const high = ((v4[0] << 8) | v4[1]).toString(16);
      const low = ((v4[2] << 8) | v4[3]).toString(16);
      text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
    }
    const halves = text.split('::');
    if (halves.length > 2) return null;
    const words = (part) => (part === '' ? [] : part.split(':'));
    const left = words(halves[0]);
    const right = halves.length === 2 ? words(halves[1]) : [];
    if ([...left, ...right].some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null;
    const known = left.length + right.length;
    if (halves.length === 1 ? known !== 8 : known > 7) return null;
    const groups = [
      ...left,
      ...(halves.length === 2 ? new Array(8 - known).fill('0') : []),
      ...right,
    ].map((word) => parseInt(word, 16));
    const bytes = [];
    for (const group of groups) bytes.push(group >> 8, group & 255);
    return bytes;
  }
  function inRange(bytes, prefix, length) {
    for (let bit = 0; bit < length; bit += 1) {
      const index = bit >> 3;
      const mask = 0x80 >> (bit & 7);
      if ((bytes[index] & mask) !== (prefix[index] & mask)) return false;
    }
    return true;
  }
  const v4Special = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.31.196.0', 24],
    ['192.52.193.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['192.175.48.0', 24],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ];
  function privateV4(bytes) {
    return v4Special.some(([prefix, length]) => inRange(bytes, parseIPv4(prefix), length));
  }
  const v6Special = [
    ['::', 96],
    ['::ffff:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001::', 23],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['3fff::', 20],
    ['5f00::', 16],
  ];

  const text = String(address || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '');
  if (!text.includes(':')) {
    const v4 = parseIPv4(text);
    return v4 ? privateV4(v4) : true;
  }
  const v6 = parseIPv6(text);
  if (!v6) return true;
  if (inRange(v6, parseIPv6('::ffff:0:0'), 96)) return privateV4(v6.slice(12));
  // Only global unicast (2000::/3) can be public; ULA, link-local, multicast and the rest are not.
  if (!inRange(v6, parseIPv6('2000::'), 3)) return true;
  return v6Special.some(([prefix, length]) => inRange(v6, parseIPv6(prefix), length));
}

/**
 * Wrap a dns.lookup-shaped function so a name that resolves to any non-public address fails
 * before a connection is opened. It is passed to the request itself (not checked beforehand),
 * so the address that is connected to is the one that was checked.
 */
export function createGuardedLookup(dnsLookup) {
  return function guardedLookup(hostname, options, callback) {
    const done = typeof options === 'function' ? options : callback;
    const settings = typeof options === 'object' && options ? options : {};
    dnsLookup(hostname, { ...settings, all: true }, (error, addresses) => {
      if (error) return done(error);
      const list = Array.isArray(addresses)
        ? addresses
        : addresses
          ? [{ address: addresses, family: String(addresses).includes(':') ? 6 : 4 }]
          : [];
      if (list.length === 0 || list.some((entry) => isPrivateAddress(entry.address))) {
        const refused = new Error(
          `Host has no public address or resolves to a private network: ${hostname}`,
        );
        refused.code = 'EPRIVATEADDRESS';
        return done(refused);
      }
      if (settings.all) return done(null, list);
      return done(null, list[0].address, list[0].family);
    });
  };
}

/**
 * GET over `transport` (node:https in the backend; tests pass node:http, a local port and a
 * stand-in lookup). Every connection resolves its name through `lookup` and opens a fresh
 * socket (agent: false), so a checked address is the address connected to.
 *
 * once(href) answers the first response as is. get(href, { allowed }) follows 301, 302, 303,
 * 307 and 308 itself, at most maxHops times, and refuses before connecting any address that is
 * not plain HTTPS on the default port or whose host `allowed` rejects. It answers a small
 * fetch-like object: status, ok, url, headers.get(), body (a stream), text(), json(), cancel().
 */
export function createGuardedHttp({ transport, lookup, port }) {
  const followed = new Set([301, 302, 303, 307, 308]);

  function once(href, { headers = {}, timeoutMs = 15000 } = {}) {
    return new Promise((resolve, reject) => {
      const target = new URL(href);
      let settled = false;
      let response = null;
      const fail = (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
        request.destroy(error);
        if (response) response.destroy(error);
      };
      const timer = setTimeout(
        () => fail(new Error(`Request timed out after ${timeoutMs} ms`)),
        timeoutMs,
      );
      const request = transport.request(
        {
          hostname: target.hostname,
          port,
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          headers: { 'accept-encoding': 'identity', ...headers },
          servername: target.hostname,
          lookup,
          agent: false,
        },
        (incoming) => {
          response = incoming;
          settled = true;
          incoming.on('close', () => clearTimeout(timer));
          incoming.on('error', () => clearTimeout(timer));
          resolve(incoming);
        },
      );
      request.on('error', (error) => {
        clearTimeout(timer);
        fail(error);
      });
      request.end();
    });
  }

  function checkTarget(target, allowed) {
    const host = target.hostname.toLowerCase();
    if (target.protocol !== 'https:' || target.username || target.password || target.port) {
      throw new Error(`Address must be plain HTTPS: ${target.protocol}//${host}`);
    }
    if (!allowed(host)) throw new Error(`Address host is not allowed: ${host}`);
  }

  function wrap(incoming, url) {
    const status = incoming.statusCode;
    return {
      status,
      ok: status >= 200 && status < 300,
      url,
      headers: {
        get(name) {
          const value = incoming.headers[String(name).toLowerCase()];
          return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value;
        },
      },
      body: incoming,
      async text(maxBytes = 16 * 1024 * 1024) {
        const chunks = [];
        let size = 0;
        for await (const chunk of incoming) {
          size += chunk.length;
          chunks.push(chunk);
          if (size >= maxBytes) {
            incoming.destroy();
            break;
          }
        }
        return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
      },
      async json() {
        return JSON.parse(await this.text());
      },
      cancel() {
        incoming.destroy();
      },
    };
  }

  async function get(href, { allowed, headers, timeoutMs, maxHops = 5 }) {
    let current = new URL(href);
    for (let hop = 0; ; hop += 1) {
      checkTarget(current, allowed);
      const incoming = await once(current.toString(), { headers, timeoutMs });
      const location = incoming.headers.location;
      if (!followed.has(incoming.statusCode) || !location) {
        return wrap(incoming, current.toString());
      }
      incoming.destroy();
      if (hop >= maxHops) throw new Error('Address redirect limit exceeded');
      current = new URL(String(location), current);
    }
  }

  return { once, get };
}

/** One GET without following redirects; resolves to { status, location }. */
export function createRedirectRequest({ transport, lookup, port, timeoutMs }) {
  const client = createGuardedHttp({ transport, lookup, port });
  return async function requestRedirect(href) {
    const response = await client.once(href, {
      timeoutMs,
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0 Safari/537.36',
        accept: 'text/html,*/*;q=0.8',
        range: 'bytes=0-0',
      },
    });
    const location = response.headers.location;
    response.destroy();
    return {
      status: response.statusCode,
      location: Array.isArray(location) ? location[0] || '' : location || '',
    };
  };
}

/**
 * Follow a short link to the page it stands for. Only short-link hosts are requested; each
 * redirect (301, 302, 303, 307 or 308) must name an allowed host on plain http(s) (followed over
 * https), at most `maxHops` requests. The final address still has to pass Code: Check Expanded
 * Link.
 */
export async function expandShortLink(start, { request, allowedHosts, shortHosts, maxHops }) {
  const followed = new Set([301, 302, 303, 307, 308]);
  const fail = (code, error, host) => ({ ok: false, code, error, host: host || '' });
  let current;
  try {
    current = new URL(String(start || ''));
  } catch (_error) {
    return fail('invalid_link', 'Short link is not a valid address', '');
  }
  if (
    current.protocol !== 'https:' ||
    current.username ||
    current.password ||
    current.port ||
    !shortHosts.has(current.hostname.toLowerCase())
  ) {
    return fail('invalid_link', 'Not a supported short link', current.hostname);
  }

  for (let hop = 0; hop < maxHops; hop += 1) {
    const host = current.hostname.toLowerCase();
    if (!shortHosts.has(host)) return { ok: true, url: current.toString() };
    let answer;
    try {
      answer = await request(current.toString());
    } catch (error) {
      return fail(
        'short_link_failed',
        `Short link could not be opened: ${error instanceof Error ? error.message : String(error)}`.slice(
          0,
          300,
        ),
        host,
      );
    }
    const status = Number(answer && answer.status);
    if (!followed.has(status) || !answer.location) {
      return fail('short_link_failed', `Short link did not redirect (HTTP ${status || 0})`, host);
    }
    let next;
    try {
      next = new URL(String(answer.location), current);
    } catch (_error) {
      return fail('short_link_failed', 'Short link redirected to an invalid address', host);
    }
    const nextHost = next.hostname.toLowerCase();
    if (
      !['http:', 'https:'].includes(next.protocol) ||
      next.username ||
      next.password ||
      (next.port && next.port !== '443' && !(next.protocol === 'http:' && next.port === '80')) ||
      !allowedHosts.has(nextHost)
    ) {
      return fail(
        'unsupported_link',
        `Short link points to an address the backend does not take: ${nextHost || next.protocol}`,
        nextHost,
      );
    }
    next.protocol = 'https:';
    next.port = '';
    current = next;
  }
  if (shortHosts.has(current.hostname.toLowerCase())) {
    return fail('short_link_failed', 'Short link made too many redirects', current.hostname);
  }
  return { ok: true, url: current.toString() };
}

/** Source of the guarded-network functions, for the programs that run in the container. */
function guardedNetworkSource() {
  return [
    isPrivateAddress,
    createGuardedLookup,
    createGuardedHttp,
    createRedirectRequest,
    expandShortLink,
  ]
    .map((fn) => fn.toString())
    .join('\n');
}

async function shortLinkMain(settings) {
  const https = await import('node:https');
  const dns = await import('node:dns');
  const token = String(process.argv[1] || '');
  let answer;
  try {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token)) throw new Error('Short-link token is invalid');
    const link = Buffer.from(token, 'base64url').toString('utf8');
    answer = await expandShortLink(link, {
      request: createRedirectRequest({
        transport: https,
        lookup: createGuardedLookup(dns.lookup),
        port: 443,
        timeoutMs: settings.timeoutMs,
      }),
      allowedHosts: new Set(settings.allowedHosts),
      shortHosts: new Set(settings.shortHosts),
      maxHops: settings.maxHops,
    });
  } catch (error) {
    answer = {
      ok: false,
      code: 'short_link_failed',
      error: String(error instanceof Error ? error.message : error).slice(0, 300),
    };
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}

const SHORT_LINK_PROGRAM = `(async () => {
${guardedNetworkSource()}
await (${shortLinkMain.toString()})(${JSON.stringify({
  allowedHosts: Object.values(VIDEO_HOST_GROUPS).flat(),
  shortHosts: VIDEO_SHORT_LINK_HOSTS,
  maxHops: SHORT_LINK_MAX_HOPS,
  timeoutMs: SHORT_LINK_TIMEOUT_MS,
})});
})().catch((error) => { process.stdout.write(JSON.stringify({ ok: false, code: 'short_link_failed', error: String((error && error.message) || error).slice(0, 300) }) + '\\n'); });`;

/**
 * Prepare fixed runner commands for the download and native-subtitle branches.
 * User-controlled URL text is represented only by a validated base64url token.
 */
export function runPrepareDownloadNode($input) {
  const items = $input.all();
  const newItems = [];
  const mediaRunnerProgram = '__MEDIA_RUNNER_PROGRAM__';

  // VIDEO_URL_SECURITY_V2
  const hostGroups = {
    youtube: new Set([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
    ]),
    bilibili: new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv']),
    douyin: new Set([
      'douyin.com',
      'www.douyin.com',
      'v.douyin.com',
      'iesdouyin.com',
      'www.iesdouyin.com',
    ]),
    tiktok: new Set([
      'tiktok.com',
      'www.tiktok.com',
      'm.tiktok.com',
      'vm.tiktok.com',
      'vt.tiktok.com',
    ]),
    xiaohongshu: new Set([
      'xiaohongshu.com',
      'www.xiaohongshu.com',
      'xhslink.com',
      'www.xhslink.com',
      'xhslink.cn',
      'www.xhslink.cn',
      'xhs.cn',
      'www.xhs.cn',
    ]),
    x: new Set([
      'x.com',
      'www.x.com',
      'mobile.x.com',
      'twitter.com',
      'www.twitter.com',
      'mobile.twitter.com',
      'm.twitter.com',
      't.co',
    ]),
    wechat: new Set(['mp.weixin.qq.com']),
  };
  const redirectHosts = new Set([
    'b23.tv',
    'v.douyin.com',
    'vm.tiktok.com',
    'vt.tiktok.com',
    'xhslink.com',
    'www.xhslink.com',
    'xhslink.cn',
    'www.xhslink.cn',
    'xhs.cn',
    'www.xhs.cn',
    't.co',
  ]);

  function canonicalizePlatformUrl(parsed, platform, hostname) {
    if (redirectHosts.has(hostname)) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length < 1 ||
        parts.length > 3 ||
        parts.some((part) => !/^[A-Za-z0-9_-]{1,128}$/.test(part))
      ) {
        throw new Error('Video short-link path is invalid');
      }
      return `https://${hostname}/${parts.join('/')}`;
    }

    if (platform === 'youtube') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id =
        hostname === 'youtu.be'
          ? parts[0]
          : parsed.pathname === '/watch'
            ? parsed.searchParams.get('v')
            : ['shorts', 'live', 'embed'].includes(parts[0])
              ? parts[1]
              : '';
      if (!id || !/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
        throw new Error('YouTube URL does not contain a valid video id');
      }
      return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    }

    if (platform === 'bilibili') {
      const match = parsed.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i);
      if (!match) throw new Error('Bilibili URL must use a BV video path');
      const page = parsed.searchParams.get('p');
      if (page && !/^[1-9]\d{0,3}$/.test(page)) throw new Error('Bilibili page is invalid');
      return `https://www.bilibili.com/video/${match[1]}${page ? `?p=${page}` : ''}`;
    }

    if (platform === 'douyin') {
      // v.douyin.com short links land on www.iesdouyin.com/share/video/<id>/.
      const match = parsed.pathname.match(/^\/(?:share\/)?video\/(\d{8,32})(?:\/|$)/);
      if (!match) throw new Error('Douyin URL must use a video id path');
      return `https://www.douyin.com/video/${match[1]}`;
    }

    if (platform === 'tiktok') {
      const match = parsed.pathname.match(/^\/@([A-Za-z0-9._-]{1,64})\/video\/(\d{8,32})(?:\/|$)/);
      if (!match) throw new Error('TikTok URL must use an author/video id path');
      return `https://www.tiktok.com/@${match[1]}/video/${match[2]}`;
    }

    if (platform === 'xiaohongshu') {
      const match = parsed.pathname.match(
        /^\/(?:explore|discovery\/item)\/([A-Fa-f0-9]{8,64})(?:\/|$)/,
      );
      if (!match) throw new Error('Xiaohongshu URL must use an explore/item id path');
      return `https://www.xiaohongshu.com/explore/${match[1]}`;
    }

    if (platform === 'x') {
      const match = parsed.pathname.match(
        /^\/(?:[A-Za-z0-9_]{1,32}|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})(?:\/|$)/,
      );
      if (!match) throw new Error('X URL must point to one post (/status/<id>)');
      return `https://x.com/i/status/${match[1]}`;
    }

    if (platform === 'wechat') {
      const short = parsed.pathname.match(/^\/s\/([A-Za-z0-9_-]{10,64})\/?$/);
      if (short) return `https://mp.weixin.qq.com/s/${short[1]}`;
      if (parsed.pathname === '/s' || parsed.pathname === '/s/') {
        const biz = parsed.searchParams.get('__biz') || '';
        const mid = parsed.searchParams.get('mid') || '';
        const idx = parsed.searchParams.get('idx') || '';
        const sn = parsed.searchParams.get('sn') || '';
        if (
          /^[A-Za-z0-9+/=_-]{4,64}$/.test(biz) &&
          /^\d{1,20}$/.test(mid) &&
          /^\d{1,3}$/.test(idx) &&
          /^[A-Fa-f0-9]{8,64}$/.test(sn)
        ) {
          // Built by hand: n8n's Code sandbox has no URLSearchParams.
          return `https://mp.weixin.qq.com/s?__biz=${encodeURIComponent(biz)}&mid=${mid}&idx=${idx}&sn=${sn}`;
        }
      }
      throw new Error('WeChat URL must point to one article (/s/<id>)');
    }

    throw new Error('Unsupported video platform');
  }

  function validateVideoUrl(value) {
    const raw = String(value ?? '');
    if (
      !raw ||
      raw.length > 2048 ||
      [...raw].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) === 0x7f)
    ) {
      throw new Error('Video URL is empty, too long, or contains control characters');
    }
    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_error) {
      throw new Error('Video URL is invalid');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      throw new Error('Video URL must use HTTPS without credentials or a custom port');
    }
    const hostname = parsed.hostname.toLowerCase();
    const platform = Object.entries(hostGroups).find(([, hosts]) => hosts.has(hostname))?.[0];
    if (!platform) throw new Error(`Video URL hostname is not allowed: ${hostname}`);
    return { url: canonicalizePlatformUrl(parsed, platform, hostname), platform };
  }

  function shellQuote(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function buildCommand(action, token, platform, stem) {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token)) throw new Error('Invalid URL token');
    if (!/^[a-z]+$/.test(platform)) throw new Error('Invalid platform token');
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(stem)) throw new Error('Invalid media stem');
    return ['node', '-e', shellQuote(mediaRunnerProgram), action, token, platform, stem].join(' ');
  }

  for (const item of items) {
    const validated = validateVideoUrl(item.json.video_link);
    const token = Buffer.from(validated.url, 'utf8').toString('base64url');
    const videoId = `${Date.now()}${Math.random().toString(36).slice(2, 15)}`;
    const audioStem = `audio_${videoId}`;
    const subtitleStem = `subtitle_${videoId}`;

    item.json.video_link = validated.url;
    item.json.platform = validated.platform;
    item.json.video_url_token = token;
    item.json.ytdlp_command = buildCommand('audio', token, validated.platform, audioStem);
    item.json.native_subtitle_command = buildCommand(
      'subtitles',
      token,
      validated.platform,
      subtitleStem,
    );
    item.json.expected_audio_file_path = `/home/node/files/${audioStem}.mp3`;
    item.json.video_id_for_filename = videoId;
    newItems.push(item);
  }

  return newItems;
}

/**
 * This function body is copied verbatim into the n8n Code node. Keep it
 * dependency-free so the same implementation can run in both n8n and tests.
 */
export function runNativeSubtitleNode($input, $) {
  const items = $input.all();

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'");
  }

  function cleanCueText(lines) {
    const cleaned = [];
    for (const line of lines) {
      const text = decodeEntities(line)
        .replace(/<[^>]+>/g, '')
        .replace(/\{\\[^}]+\}/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text || cleaned[cleaned.length - 1] === text) continue;
      cleaned.push(text);
    }
    return cleaned.join(' ').trim();
  }

  function parseTimestamp(value) {
    const parts = String(value || '')
      .replace(',', '.')
      .split(':')
      .map(Number);
    if (parts.some((part) => !Number.isFinite(part))) return null;
    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
    return null;
  }

  function makeSegmentId(start, end, text) {
    const startMs = Math.round(start * 1000);
    const input = `${startMs}|${Math.round(end * 1000)}|${text}`;
    let hash = 2166136261;
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `seg-${startMs}-${(hash >>> 0).toString(36)}`;
  }

  function formatTimestamp(seconds) {
    const wholeSeconds = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(wholeSeconds / 3600);
    const minutes = Math.floor((wholeSeconds % 3600) / 60);
    const remainingSeconds = wholeSeconds % 60;
    if (hours > 0) {
      return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
  }

  function parseTimedSubtitles(raw) {
    const normalized = String(raw || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r/g, '');
    const marker = normalized.match(/^__NATIVE_SUBTITLE_FILE__=(.+)$/m);
    if (!marker || marker.index === undefined) return [];

    const markerEnd = normalized.indexOf('\n', marker.index);
    const subtitleText = markerEnd >= 0 ? normalized.slice(markerEnd + 1) : '';
    const blocks = subtitleText.split(/\n{2,}/);
    const segments = [];
    const timePattern =
      /((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})\s+-->\s+((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})/;

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines.length === 0 || /^NOTE(?:\s|$)/i.test(lines[0])) continue;

      const timingIndex = lines.findIndex((line) => timePattern.test(line));
      if (timingIndex < 0) continue;
      const timingMatch = lines[timingIndex].match(timePattern);
      if (!timingMatch) continue;

      const start = parseTimestamp(timingMatch[1]);
      const end = parseTimestamp(timingMatch[2]);
      const text = cleanCueText(lines.slice(timingIndex + 1));
      if (start === null || end === null || end < start || !text) continue;

      segments.push({
        id: makeSegmentId(start, end, text),
        start,
        end,
        text,
        source: 'speech',
        timing_quality: 'exact',
      });
    }
    return segments;
  }

  for (const item of items) {
    let base = {};
    try {
      base = $('Code: Detect Platform & Prepare Download').item.json || {};
    } catch (_error) {
      base = {};
    }

    const stdout = item.json.stdout || '';
    const fileMatch = String(stdout).match(/^__NATIVE_SUBTITLE_FILE__=(.+)$/m);
    const languageMatch = String(stdout).match(/^__NATIVE_SUBTITLE_LANGS__=(.+)$/m);
    const segments = parseTimedSubtitles(stdout);
    const transcript = segments
      .map((segment) => `[${formatTimestamp(segment.start)}] ${segment.text}`)
      .join('\n');
    const hasTimedTranscript = segments.length > 0;

    item.json = {
      ...base,
      ...item.json,
      native_subtitle_file: fileMatch ? fileMatch[1].trim() : '',
      native_subtitle_langs: languageMatch ? languageMatch[1].trim() : '',
      transcript_source: hasTimedTranscript ? 'native_subtitle' : 'asr_fallback',
      timing_quality: hasTimedTranscript ? 'exact' : 'none',
      video_segments: hasTimedTranscript ? segments : [],
      video_transcript: hasTimedTranscript ? transcript : '',
    };
  }

  return items;
}

/**
 * Build upload paths without allowing an incoming webhook body to escape the
 * mounted /home/node/uploads directory. This body is embedded into n8n.
 */
export function runSplitLocalFilesNode($input) {
  const items = $input.all();
  const newItems = [];
  const allowedExtensions = new Set([
    '.jpg',
    '.jpeg',
    '.png',
    '.webp',
    '.pdf',
    '.mp3',
    '.wav',
    '.m4a',
    '.mp4',
    '.webm',
  ]);

  function safeUploadPath(value) {
    const fileName = String(value || '').trim();
    const dot = fileName.lastIndexOf('.');
    const extension = dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
    if (
      !fileName ||
      fileName.length > 255 ||
      !/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(fileName) ||
      !allowedExtensions.has(extension)
    ) {
      throw new Error(
        'local_file must be a supported file name placed directly in the backend uploads folder',
      );
    }
    return `/home/node/uploads/${fileName}`;
  }

  for (const item of items) {
    const rawLocalFile = item.json.body.metadata.local_file;
    if (!rawLocalFile) continue;
    const files = String(rawLocalFile)
      .split(',')
      .map((file) => file.trim())
      .filter(Boolean);
    for (const file of files) {
      const newItem = { json: JSON.parse(JSON.stringify(item.json)) };
      newItem.json.audio_file_path_for_subflow = safeUploadPath(file);
      newItems.push(newItem);
    }
  }
  return newItems;
}

/**
 * This body is parameterized with the retry switch node name and then embedded
 * into both active n8n parser nodes.
 */
export function runAiParserNode($input, $, switchNodeName) {
  const switchContextNode = switchNodeName;
  const items = $input.all();
  const MAX_AI_RETRIES = 3;

  function nodeJson(name) {
    try {
      return $(name).item.json || {};
    } catch (_error) {
      return {};
    }
  }

  function describeModelError(text) {
    if (
      /Authorization failed|\b401\b|invalid[^.]{0,40}api[ _-]?key|incorrect api key|unauthori[sz]ed/i.test(
        text,
      )
    ) {
      return '模型密钥无效或没有填写。检查后端 .env 里的 VS_CHAT_API_KEY，改完重新运行启动脚本。';
    }
    if (/\b402\b|payment required|insufficient[_ ]?(balance|quota)|余额不足|quota/i.test(text)) {
      return '模型服务商账户余额不足或额度用完，请到服务商控制台充值或换一个密钥。';
    }
    if (/model[^.]{0,40}(not exist|not found|does not exist|invalid)|\b404\b/i.test(text)) {
      return '服务商找不到这个模型名。检查 .env 里的 VS_CHAT_MODEL，名称以服务商文档为准。';
    }
    return '';
  }

  const finalTranscriptContext = nodeJson('Set: Final Transcript for AI');
  const retryContext = nodeJson(switchContextNode);

  for (const item of items) {
    const originalVideoTranscript =
      item.json.video_transcript ||
      finalTranscriptContext.video_transcript ||
      retryContext.video_transcript ||
      '';
    const videoSegments = Array.isArray(item.json.video_segments)
      ? item.json.video_segments
      : Array.isArray(finalTranscriptContext.video_segments)
        ? finalTranscriptContext.video_segments
        : Array.isArray(retryContext.video_segments)
          ? retryContext.video_segments
          : [];
    const timingQuality =
      item.json.timing_quality ||
      finalTranscriptContext.timing_quality ||
      retryContext.timing_quality ||
      'none';
    const transcriptSource =
      item.json.transcript_source ||
      finalTranscriptContext.transcript_source ||
      retryContext.transcript_source ||
      'unknown';

    const priorRetryCount = item.json.ai_retry_count ?? retryContext.ai_retry_count ?? 0;
    item.json.ai_retry_count = Number.isFinite(Number(priorRetryCount))
      ? Number(priorRetryCount)
      : 0;
    item.json.trigger_ai_retry = false;
    item.json.max_ai_retries_for_prompt = MAX_AI_RETRIES;
    item.json.parsing_error_details = null;

    let parsedDataForNextNode = {
      summary: 'Error: AI output processing did not complete as expected.',
      note: 'Error: AI output processing did not complete as expected.',
    };

    if (item.json.error) {
      const upstream = String(item.json.error);
      const fatal = describeModelError(upstream);
      if (fatal) {
        // A wrong key or model name fails the same way every time; say so instead of retrying.
        item.json.parsing_error_details = `模型调用失败：${fatal}`;
        parsedDataForNextNode = {
          summary: `Error: 模型调用失败。${fatal}`,
          note: `Error: 模型调用失败。${fatal}\n\n服务商原话：${upstream.slice(0, 300)}`,
        };
        delete item.json.error;
      } else if (item.json.ai_retry_count < MAX_AI_RETRIES) {
        item.json.ai_retry_count += 1;
        item.json.trigger_ai_retry = true;
        item.json.parsing_error_details = `上游错误，第${item.json.ai_retry_count}次重试: ${upstream}`;
        delete item.json.error;
      } else {
        item.json.parsing_error_details = `上游错误，已达最大重试次数: ${upstream}`;
        parsedDataForNextNode = {
          summary: `Error: 模型多次调用失败。${upstream.slice(0, 300)}`,
          note: `Error: 模型多次调用失败。${upstream.slice(0, 300)}`,
        };
      }
    } else {
      const rawOutput = item.json.output;
      let parsedJson = null;

      if (rawOutput && typeof rawOutput === 'object' && !Array.isArray(rawOutput)) {
        parsedJson = rawOutput;
      } else if (typeof rawOutput === 'string') {
        let textToParse = rawOutput
          .replace(/<think>[\s\S]*?<\/think>/gs, '')
          .replace(/^>\s*思考中\s*\.*([\r\n]+|$)/m, '')
          .trim();
        const fencedJsonMatch = textToParse.match(/^```(?:json)?\s*([\s\S]+?)\s*```$/i);
        if (fencedJsonMatch && fencedJsonMatch[1]) {
          textToParse = fencedJsonMatch[1].trim();
        }
        try {
          parsedJson = JSON.parse(textToParse);
        } catch (error) {
          item.json.parsing_error_details = `JSON解析失败: ${error instanceof Error ? error.message : String(error)}`;
        }
      } else {
        item.json.parsing_error_details = 'AI输出不是对象、字符串或缺失';
      }

      if (
        parsedJson &&
        typeof parsedJson.summary === 'string' &&
        typeof parsedJson.note === 'string'
      ) {
        // Preserve the complete rich object. Downstream normalization validates
        // optional fields; this parser must not discard them.
        parsedDataForNextNode = parsedJson;
        item.json.ai_retry_count = 0;
      } else if (!item.json.parsing_error_details) {
        item.json.parsing_error_details = '解析的JSON缺少必要的summary和note字段';
      }

      if (item.json.parsing_error_details) {
        if (item.json.ai_retry_count < MAX_AI_RETRIES) {
          item.json.ai_retry_count += 1;
          item.json.trigger_ai_retry = true;
          item.json.parsing_error_details = `${item.json.parsing_error_details}，第${item.json.ai_retry_count}次重试`;
        } else {
          item.json.parsing_error_details = `${item.json.parsing_error_details}，已达最大重试次数`;
        }
      }
    }

    item.json.output = parsedDataForNextNode;
    item.json.video_transcript = originalVideoTranscript;
    item.json.video_segments = videoSegments;
    item.json.timing_quality = timingQuality;
    item.json.transcript_source = transcriptSource;
  }

  return items;
}

export function executeNodeCode(code, inputItems, nodeContexts = {}) {
  const $input = { all: () => inputItems };
  const $ = (name) => ({
    item: {
      json: nodeContexts[name] || {},
    },
  });
  const run = vm.runInThisContext(`(function ($input, $) {\n${code}\n})`);
  return run($input, $);
}

function buildAiParserCode(switchNodeName) {
  return functionBody(runAiParserNode).replace(
    'const switchContextNode = switchNodeName;',
    `const switchContextNode = ${JSON.stringify(switchNodeName)};`,
  );
}

function getNode(workflow, name) {
  const node = workflow.nodes.find((candidate) => candidate.name === name);
  if (!node) {
    throw new Error(`Workflow node not found: ${name}`);
  }
  return node;
}

function upsertAssignment(node, assignment) {
  const assignments = node.parameters.assignments?.assignments;
  if (!Array.isArray(assignments)) {
    throw new Error(`Node has no assignment list: ${node.name}`);
  }
  const index = assignments.findIndex((candidate) => candidate.name === assignment.name);
  if (index >= 0) {
    assignments[index] = {
      ...assignments[index],
      ...assignment,
    };
  } else {
    assignments.push(assignment);
  }
}

export function upgradeWorkflow(workflow) {
  const upgraded = structuredClone(workflow);
  renameLegacyNodes(upgraded);

  upgraded.version = PUBLIC_WORKFLOW_VERSION;
  if (!upgraded.meta?.videoSummaryWorkflow) {
    throw new Error('Public workflow metadata is missing');
  }
  applyBackendLayout(upgraded);
  upgraded.version = PUBLIC_WORKFLOW_VERSION;

  ensureVideoValidationNode(upgraded);
  applyLinkGate(upgraded);
  applyResultResponse(upgraded);

  const videoLinkInput = getNode(upgraded, 'Set: Video Link from Input');
  const videoLinkAssignment = videoLinkInput.parameters.assignments.assignments.find(
    (assignment) => assignment.name === 'video_link',
  );
  if (!videoLinkAssignment) throw new Error('Video link assignment is missing');
  videoLinkAssignment.value = '={{ $json.resolved_video_url || $json.validated_video_url }}';

  getNode(upgraded, 'Code: Detect Platform & Prepare Download').parameters.jsCode =
    buildPrepareDownloadCode();
  getNode(upgraded, 'CMD: Get Video Metadata').parameters.command =
    buildMetadataCommandExpression();

  const parseMetadata = getNode(upgraded, 'Code: Parse Metadata');
  // The answer's `link` is the link as sent (canonicalised), as before short links were opened.
  parseMetadata.parameters.jsCode = parseMetadata.parameters.jsCode
    .replace(
      "const link = $('Webhook').item.json.body.metadata.link;",
      "const link = $('Code: Validate Video URL').item.json.validated_video_url;",
    )
    .replace(
      "const link = $('Switch: Input Type').item.json.validated_video_url;",
      "const link = $('Code: Validate Video URL').item.json.validated_video_url;",
    );

  const localAudioPath = getNode(upgraded, 'Set: Local Audio File Path');
  upsertAssignment(localAudioPath, {
    id: 'd9313039-9566-4dd6-8971-fe28da940b33',
    name: 'audio_file_path_for_subflow',
    value: SAFE_LOCAL_FILE_EXPRESSION,
    type: 'string',
  });
  getNode(upgraded, 'Code: Split Files').parameters.jsCode = functionBody(runSplitLocalFilesNode);

  getNode(upgraded, 'Code: Parse Native Subtitles').parameters.jsCode =
    functionBody(runNativeSubtitleNode);

  const finalTranscript = getNode(upgraded, 'Set: Final Transcript for AI');
  finalTranscript.parameters.includeOtherFields = true;
  upsertAssignment(finalTranscript, {
    id: 'v3-video-transcript',
    name: 'video_transcript',
    value: '={{ $json.video_transcript || $json.full_transcript || "" }}',
    type: 'string',
  });
  upsertAssignment(finalTranscript, {
    id: 'v3-video-segments',
    name: 'video_segments',
    value:
      '={{ Array.isArray($json.video_segments) ? $json.video_segments : (Array.isArray($json.segments) ? $json.segments : []) }}',
    type: 'array',
  });
  upsertAssignment(finalTranscript, {
    id: 'v3-timing-quality',
    name: 'timing_quality',
    value:
      '={{ $json.timing_quality || ((Array.isArray($json.video_segments) && $json.video_segments.length) || (Array.isArray($json.segments) && $json.segments.length) ? "aligned" : "none") }}',
    type: 'string',
  });
  upsertAssignment(finalTranscript, {
    id: 'v3-transcript-source',
    name: 'transcript_source',
    value:
      '={{ $json.transcript_source || ($json.full_transcript ? "asr" : ($json.video_transcript ? "provided_transcript" : "none")) }}',
    type: 'string',
  });

  getNode(upgraded, 'Code: Parse Note JSON').parameters.jsCode =
    buildAiParserCode('Switch: Retry Note?');

  const summary = getNode(upgraded, 'Set: Summary');
  summary.parameters.includeOtherFields = false;
  upsertAssignment(summary, {
    id: 'v3-summary-video-transcript',
    name: 'video_transcript',
    value: "={{ $('Set: Final Transcript for AI').item.json.video_transcript || '' }}",
    type: 'string',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-video-segments',
    name: 'video_segments',
    value:
      "={{ Array.isArray($('Set: Final Transcript for AI').item.json.video_segments) ? $('Set: Final Transcript for AI').item.json.video_segments : [] }}",
    type: 'array',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-timing-quality',
    name: 'timing_quality',
    value: "={{ $('Set: Final Transcript for AI').item.json.timing_quality || 'none' }}",
    type: 'string',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-transcript-source',
    name: 'transcript_source',
    value: "={{ $('Set: Final Transcript for AI').item.json.transcript_source || 'unknown' }}",
    type: 'string',
  });
  upsertAssignment(summary, {
    id: 'v5-summary-note-title',
    name: 'note_title',
    value: '={{ typeof $json.output.note_title === "string" ? $json.output.note_title : "" }}',
    type: 'string',
  });
  upsertAssignment(summary, {
    id: 'v5-summary-tldr',
    name: 'tldr',
    value: '={{ typeof $json.output.tldr === "string" ? $json.output.tldr : "" }}',
    type: 'string',
  });
  // The model this backend ran, filled in from .env when the backend is set up, so a note
  // records what wrote it rather than the plugin's "backend default" setting.
  upsertAssignment(summary, {
    id: 'v5-summary-artifact',
    name: 'artifact',
    value: "={{ ({ backend: 'n8n', model: '__VS_CHAT_MODEL__' }) }}",
    type: 'object',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-content-type',
    name: 'content_type',
    value: '={{ $json.output.content_type || "" }}',
    type: 'string',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-evidence-claims',
    name: 'evidence_claims',
    value: '={{ Array.isArray($json.output.evidence_claims) ? $json.output.evidence_claims : [] }}',
    type: 'array',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-attention',
    name: 'attention',
    value:
      '={{ $json.output.attention && typeof $json.output.attention === "object" ? $json.output.attention : {} }}',
    type: 'object',
  });
  upsertAssignment(summary, {
    id: 'v3-summary-learning',
    name: 'learning',
    value:
      '={{ $json.output.learning && typeof $json.output.learning === "object" ? $json.output.learning : {} }}',
    type: 'object',
  });

  applyNoteStep(upgraded);

  // n8n 2.x Code nodes run in a sandbox without the URL global; the url builtin is allowed in
  // compose.yaml (NODE_FUNCTION_ALLOW_BUILTIN=url).
  for (const name of ['Code: Validate Video URL', 'Code: Detect Platform & Prepare Download']) {
    const node = getNode(upgraded, name);
    if (!node.parameters.jsCode.startsWith(URL_GLOBAL_LINE)) {
      node.parameters.jsCode = `${URL_GLOBAL_LINE}\n${node.parameters.jsCode}`;
    }
  }

  applyCanvasLayout(upgraded);
  return upgraded;
}

function hasConnection(workflow, from, to, kind = 'main') {
  const branches = workflow.connections[from]?.[kind] || [];
  return branches.some((branch) => branch.some((edge) => edge.node === to));
}

export function validateWorkflow(workflow) {
  const errors = [];

  try {
    const serializedWorkflow = JSON.stringify(workflow);
    if (
      workflow.version !== PUBLIC_WORKFLOW_VERSION ||
      workflow.meta?.videoSummaryWorkflow?.version !== PUBLIC_WORKFLOW_VERSION
    ) {
      errors.push(`Public workflow version must be ${PUBLIC_WORKFLOW_VERSION}.`);
    }
    const healthReport = getNode(workflow, NODE_NAMES.healthReport).parameters.jsCode;
    if (!healthReport.includes(`"version":"${PUBLIC_WORKFLOW_VERSION}"`)) {
      errors.push(`Health report version must be ${PUBLIC_WORKFLOW_VERSION}.`);
    }
    if (!hasConnection(workflow, NODE_NAMES.healthReport, NODE_NAMES.testResponse)) {
      errors.push('Health report does not answer the test request.');
    }
    for (const pattern of PRIVATE_PROFILE_PATTERNS) {
      if (pattern.test(serializedWorkflow)) {
        errors.push(`Workflow contains a private profile pattern: ${pattern.source}`);
      }
    }

    if (serializedWorkflow.includes('--no-check-certificate')) {
      errors.push('Workflow disables TLS certificate verification.');
    }

    const urlValidation = getNode(workflow, 'Code: Validate Video URL');
    if (!urlValidation.parameters.jsCode.includes(VIDEO_URL_SECURITY_MARKER)) {
      errors.push('Video URL validation boundary is missing.');
    }
    if (!hasConnection(workflow, 'Webhook', 'Code: Validate Video URL')) {
      errors.push('Webhook does not pass through video URL validation.');
    }
    for (const [from, to] of [
      [LINK_GATE.validate, LINK_GATE.check],
      [LINK_GATE.check, LINK_GATE.reject],
      [LINK_GATE.check, LINK_GATE.expand],
      [LINK_GATE.check, LINK_GATE.router],
      [LINK_GATE.expand, LINK_GATE.expanded],
      [LINK_GATE.expanded, LINK_GATE.check],
    ]) {
      if (!hasConnection(workflow, from, to)) {
        errors.push(`Link gate edge is missing: ${from} -> ${to}.`);
      }
    }
    if (hasConnection(workflow, LINK_GATE.validate, LINK_GATE.router)) {
      errors.push('Video URL validation skips the link gate.');
    }
    const expandedCheck = getNode(workflow, LINK_GATE.expanded).parameters.jsCode;
    if (
      !expandedCheck.includes(VIDEO_URL_SECURITY_MARKER) ||
      !expandedCheck.includes("const linkRole = 'expanded';")
    ) {
      errors.push('Expanded short links are not checked by the video URL rules.');
    }
    const expandCommand = getNode(workflow, LINK_GATE.expand).parameters.command;
    if (
      !expandCommand.includes('$json.link_expansion_token') ||
      /metadata\.link/.test(expandCommand)
    ) {
      errors.push('Short-link expansion does not use the validated token.');
    }

    const webhook = getNode(workflow, 'Webhook');
    if (
      webhook.parameters.authentication !== 'headerAuth' ||
      webhook.credentials?.httpHeaderAuth?.id !== CREDENTIALS.webhook.id
    ) {
      errors.push('Webhook must require the packaged Header Auth credential.');
    }
    if (!/127\.0\.0\.1/.test(webhook.notes || '')) {
      errors.push('Webhook does not document its local-only boundary.');
    }

    for (const node of workflow.nodes) {
      for (const [type, reference] of Object.entries(node.credentials || {})) {
        const known = Object.values(CREDENTIALS).some(
          (credential) => credential.id === reference.id && credential.type === type,
        );
        if (!known) errors.push(`${node.name} uses a credential outside the packaged set.`);
      }
    }
    if (
      /YOUR_GEMINI_API_KEY|[?&]key=|Bearer\s+[A-Za-z0-9]|sk-[A-Za-z0-9]{8}/i.test(
        serializedWorkflow,
      )
    ) {
      errors.push('Workflow contains an inline API key.');
    }
    const modelNodes = workflow.nodes.filter((node) => /\.lmChat/.test(node.type));
    if (modelNodes.length !== 1 || modelNodes[0].name !== NODE_NAMES.model) {
      errors.push('Every AI step must share the single packaged chat model.');
    }

    for (const node of workflow.nodes.filter(
      (candidate) => candidate.type === 'n8n-nodes-base.executeCommand',
    )) {
      const command = String(node.parameters.command || '');
      if (/metadata\.link|\$\('Webhook'\).*link/.test(command)) {
        errors.push(`${node.name} interpolates the raw webhook link into a command.`);
      }
      if (command.includes('--no-check-certificate')) {
        errors.push(`${node.name} disables TLS certificate verification.`);
      }
    }

    const metadataCommand = getNode(workflow, 'CMD: Get Video Metadata').parameters.command;
    if (
      !metadataCommand.includes('$json.video_url_token') ||
      !metadataCommand.includes('spawnSync') ||
      metadataCommand.includes('metadata.link')
    ) {
      errors.push('Metadata command does not use the validated token and argument-array runner.');
    }

    const downloadPreparation = getNode(workflow, 'Code: Detect Platform & Prepare Download')
      .parameters.jsCode;
    if (
      !downloadPreparation.includes(VIDEO_URL_SECURITY_MARKER) ||
      !downloadPreparation.includes("toString('base64url')") ||
      downloadPreparation.includes('--no-check-certificate')
    ) {
      errors.push('Download preparation does not use the hardened URL token runner.');
    }

    const nativeParser = getNode(workflow, 'Code: Parse Native Subtitles');
    if (!nativeParser.parameters.jsCode.includes("timing_quality: 'exact'")) {
      errors.push('Native subtitle parser does not emit exact timing quality.');
    }
    if (!nativeParser.parameters.jsCode.includes('video_segments')) {
      errors.push('Native subtitle parser does not emit video_segments.');
    }

    const finalTranscript = getNode(workflow, 'Set: Final Transcript for AI');
    const finalNames = new Set(
      finalTranscript.parameters.assignments.assignments.map((item) => item.name),
    );
    for (const field of [
      'video_transcript',
      'video_segments',
      'timing_quality',
      'transcript_source',
    ]) {
      if (!finalNames.has(field)) {
        errors.push(`Final Transcript is missing ${field}.`);
      }
    }

    for (const parserName of ['Code: Parse Note JSON']) {
      const parser = getNode(workflow, parserName);
      if (!parser.parameters.jsCode.includes('parsedDataForNextNode = parsedJson')) {
        errors.push(`${parserName} does not preserve the complete rich output.`);
      }
      for (const field of ['video_segments', 'timing_quality', 'transcript_source']) {
        if (!parser.parameters.jsCode.includes(`item.json.${field}`)) {
          errors.push(`${parserName} does not restore ${field}.`);
        }
      }
    }

    const summary = getNode(workflow, 'Set: Summary');
    const summaryNames = new Set(
      summary.parameters.assignments.assignments.map((item) => item.name),
    );
    for (const field of [
      'video_transcript',
      'video_segments',
      'timing_quality',
      'transcript_source',
      'content_type',
      'note_title',
      'tldr',
      'artifact',
      'evidence_claims',
      'attention',
      'learning',
    ]) {
      if (!summaryNames.has(field)) {
        errors.push(`Summary is missing ${field}.`);
      }
    }

    for (const name of ACTIVE_AI_AGENT_NAMES) {
      const agent = getNode(workflow, name);
      if (
        !agent.parameters.text.startsWith('={{') ||
        !agent.parameters.text.includes(NOTE_PROMPT_MARKER)
      ) {
        errors.push(`${name} must build its prompt with the note-prompt expression.`);
      }
      if (!agent.parameters.text.includes('does not receive video frames')) {
        errors.push(`${name} does not disclose the visual-understanding limit.`);
      }
    }
    if (!hasConnection(workflow, 'Switch: Retry Note?', ACTIVE_AI_AGENT_NAMES[0])) {
      errors.push('A failed parse does not loop back to the AI step.');
    }

    for (const name of TRANSCRIPT_SUBFLOW_NODE_NAMES) {
      const workflowId = getNode(workflow, name).parameters.workflowId;
      if (workflowId?.value !== WORKFLOW_IDS.speech || workflowId?.mode !== 'id') {
        errors.push(`${name} does not call the bundled speech-to-text workflow.`);
      }
    }

    const localAudioPath = getNode(workflow, 'Set: Local Audio File Path');
    const localAudioAssignment = localAudioPath.parameters.assignments.assignments.find(
      (assignment) => assignment.name === 'audio_file_path_for_subflow',
    );
    if (localAudioAssignment?.value !== SAFE_LOCAL_FILE_EXPRESSION) {
      errors.push('Local audio path does not enforce the uploads-directory boundary.');
    }
    const splitFiles = getNode(workflow, 'Code: Split Files');
    if (
      !splitFiles.parameters.jsCode.includes('safeUploadPath') ||
      !splitFiles.parameters.jsCode.includes('allowedExtensions') ||
      !splitFiles.parameters.jsCode.includes('\\p{L}') ||
      !splitFiles.parameters.jsCode.includes('backend uploads folder')
    ) {
      errors.push('Local files do not enforce the uploads-root basename boundary.');
    }
    for (const extension of ALLOWED_LOCAL_FILE_EXTENSIONS) {
      if (!splitFiles.parameters.jsCode.includes(`'${extension}'`)) {
        errors.push(`Local-file allowlist is missing ${extension}.`);
      }
    }

    if (
      workflow.nodes.some(
        (node) => node.name === 'Analyze video' || /googleGemini/i.test(node.type),
      )
    ) {
      errors.push('Gemini-only nodes must not remain in the packaged workflow.');
    }

    const requiredEdges = [
      ['Code: Parse Native Subtitles', 'Switch: Native Transcript Found'],
      ['Merge: Transcript Sources', 'Set: Final Transcript for AI'],
      ['Set: Final Transcript for AI', 'Switch: Operation Mode'],
      ['Set: Summary', 'Merge: Result'],
    ];
    for (const [from, to] of requiredEdges) {
      if (!hasConnection(workflow, from, to)) {
        errors.push(`Required workflow edge is missing: ${from} -> ${to}.`);
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  return errors;
}

function parseArgs(argv) {
  const args = {
    check: false,
    workflowPath: DEFAULT_WORKFLOW_PATH,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--check') {
      args.check = true;
    } else if (value === '--workflow') {
      args.workflowPath = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${value}`);
    }
  }
  return args;
}

export function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const originalText = readFileSync(args.workflowPath, 'utf8');
  const workflow = JSON.parse(originalText);
  const upgraded = upgradeWorkflow(workflow);
  const errors = validateWorkflow(upgraded);
  if (errors.length > 0) {
    throw new Error(`Workflow v3 validation failed:\n- ${errors.join('\n- ')}`);
  }

  const outputs = [
    [args.workflowPath, originalText, `${JSON.stringify(upgraded, null, 2)}\n`],
    [
      DEFAULT_SPEECH_WORKFLOW_PATH,
      existsSync(DEFAULT_SPEECH_WORKFLOW_PATH)
        ? readFileSync(DEFAULT_SPEECH_WORKFLOW_PATH, 'utf8')
        : '',
      `${JSON.stringify(buildSpeechWorkflow(), null, 2)}\n`,
    ],
  ];
  if (args.check) {
    for (const [path, current, expected] of outputs) {
      if (current !== expected) {
        throw new Error(
          `${path} is not current or not deterministically formatted. Run tools/upgrade-workflow-v3.mjs.`,
        );
      }
    }
    process.stdout.write('Workflow check passed.\n');
    return;
  }

  for (const [path, current, expected] of outputs) {
    if (current !== expected) {
      writeFileSync(path, expected, 'utf8');
      process.stdout.write(`Updated workflow: ${path}\n`);
    } else {
      process.stdout.write(`Workflow already current: ${path}\n`);
    }
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export {
  DEFAULT_SPEECH_WORKFLOW_PATH,
  DEFAULT_WORKFLOW_PATH,
  MEDIA_RUNNER_PROGRAM,
  NOTE_PROMPT_MARKER,
  PUBLIC_WORKFLOW_VERSION,
  SHORT_LINK_PROGRAM,
  VIDEO_URL_SECURITY_MARKER,
  stableSegmentId,
};
