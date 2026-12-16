(function attachVideoCaptureUtils(global) {
  // Shared single-source core (vendored from @video-summary/shared), loaded via
  // vendor/shared.global.js BEFORE this file. Platform detection + URL canonicalization
  // are delegated to it so the logic lives in exactly one place.
  const SHARED = global.VideoSummaryShared;
  if (!SHARED) {
    console.error('[VideoCapture] vendor/shared.global.js must be loaded before utils.js');
  }

  const DEFAULT_SETTINGS = Object.freeze({
    vaultName: '',
    folder: '',
    appendPath: '',
    obsidianRestProtocol: 'https',
    obsidianRestPort: 27123,
    obsidianRestToken: '',
    n8nWebhookUrl: 'http://127.0.0.1:5678/webhook/obsidian-video-summary',
    n8nToken: '',
    // Pairing code from the Obsidian plugin (Settings → Browser extension); stays on this device.
    obsidianBridge: '',
    // With a pairing code, hand videos to the plugin over 127.0.0.1 so Obsidian stays where it is.
    sendInBackground: false,
    webhookFormat: 'unified',
    defaultMode: 'summary',
    defaultLanguage: 'zh',
    quickAction: 'create-pending-note',
    autoClose: false,
    // Send the captions YouTube's player loaded on the page, so Obsidian can write the note
    // without a backend (the plugin's light tier).
    sendCaptions: true,
  });

  // A browser that installs the extension fresh (not an update) starts with the main button
  // and the shortcut handing the video to the plugin to summarize. Stored choices still win.
  const FRESH_INSTALL_DEFAULTS = Object.freeze({ quickAction: 'process-via-plugin' });

  // Unified host list from the shared source (previously a local 5-host subset).
  const VIDEO_HOST_PATTERNS = SHARED
    ? SHARED.SUPPORTED_PLATFORMS
    : ['youtube.com', 'youtu.be', 'bilibili.com', 'douyin.com', 'tiktok.com'];

  function sanitizeFilename(title) {
    const clean = (title || 'Untitled Video')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
    return clean || 'Untitled Video';
  }

  function cleanTitle(title) {
    return (
      (title || 'Untitled Video')
        .replace(/ - YouTube$/, '')
        .replace(/_哔哩哔哩_bilibili$/, '')
        // The English site, which signed-out visitors abroad are sent to.
        .replace(/_Bilibili$/, '')
        .replace(/^\(\d+\)\s*/, '')
        .replace(/\s+/g, ' ')
        .trim() || 'Untitled Video'
    );
  }

  function detectPlatform(url) {
    return SHARED.detectPlatform(url);
  }

  function isVideoUrl(url) {
    return SHARED.isVideoUrl(url);
  }

  function stripTimestamp(url) {
    return SHARED.stripTimestamp(url);
  }

  function appendTimestamp(url, seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return url;
    try {
      const parsed = new URL(url);
      if (
        parsed.hostname.includes('youtube') ||
        parsed.hostname.includes('youtu.be') ||
        parsed.hostname.includes('bilibili')
      ) {
        parsed.searchParams.set('t', String(Math.floor(seconds)));
      }
      return parsed.toString();
    } catch {
      return url;
    }
  }

  function cleanVideoUrl(url, options = {}) {
    // Delegate to the shared canonicalizer. The extension keeps the Bilibili part (?p=) and,
    // by default, the timestamp (unless keepTimestamp === false). The shared implementation
    // is the superset that also handles YouTube /shorts/ and Douyin/TikTok.
    return SHARED.canonicalizeVideoUrl(url, {
      keepP: true,
      keepTimestamp: options.keepTimestamp !== false,
    });
  }

  function formatTimestamp(seconds) {
    if (!Number.isFinite(seconds)) return '--:--';
    const safe = Math.max(0, Math.floor(seconds));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function clockText(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
  }

  /**
   * YouTube's json3 captions → one "[mm:ss] text" line per passage of about 20 seconds,
   * ending at a sentence when there is one. Automatic captions repeat a line as it
   * scrolls; exact repeats are dropped. '' when there is nothing to read.
   */
  function captionTranscriptFromJson3(text, maxSeconds = 20, minSeconds = 8) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return '';
    }
    const events = data && Array.isArray(data.events) ? data.events : [];
    const cues = [];
    for (const event of events) {
      if (!event || !Array.isArray(event.segs)) continue;
      const line = event.segs
        .map((seg) => String((seg && seg.utf8) || ''))
        .join('')
        .replace(/\s*\n\s*/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const start = Number(event.tStartMs) / 1000;
      if (!line || !Number.isFinite(start)) continue;
      const duration = Number(event.dDurationMs) / 1000;
      cues.push({ start, end: start + (Number.isFinite(duration) ? duration : 0), text: line });
    }
    const sentenceEnd = /[.!?。！？…]["'」』）)]?$/;
    const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
    const passages = [];
    let current = null;
    let last = '';
    for (const cue of cues) {
      if (cue.text === last) continue;
      last = cue.text;
      if (!current) {
        current = { ...cue };
        continue;
      }
      const atSentence = sentenceEnd.test(current.text) && cue.start - current.start >= minSeconds;
      if (cue.end - current.start > maxSeconds || atSentence) {
        passages.push(current);
        current = { ...cue };
      } else {
        const joiner = cjk.test(current.text.slice(-1)) || cjk.test(cue.text[0]) ? '' : ' ';
        current.text = `${current.text}${joiner}${cue.text}`;
        current.end = Math.max(current.end, cue.end);
      }
    }
    if (current) passages.push(current);
    return passages.map((p) => `[${clockText(p.start)}] ${p.text}`).join('\n');
  }

  /** A duration the way yt-dlp's duration_string writes it: 9:46, 1:56:20. */
  function durationString(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  /** A YAML block scalar, safe for any text. */
  function yamlBlock(value) {
    return `|-\n${String(value)
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n')}`;
  }

  function encodeObsidianParam(value) {
    return encodeURIComponent(value).replace(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16)}`,
    );
  }

  function yamlQuote(value) {
    return JSON.stringify(String(value || ''));
  }

  function buildMarkdownLink(item) {
    const timestamp = Number.isFinite(item.timestamp) ? ` ${formatTimestamp(item.timestamp)}` : '';
    return `[${cleanTitle(item.title)}${timestamp}](${item.timestampUrl || item.url})`;
  }

  function buildPendingNoteContent(item, settings) {
    const title = cleanTitle(item.title);
    const baseUrl = cleanVideoUrl(item.url, { keepTimestamp: false });
    const timestampUrl = item.timestampUrl || item.url;
    const platform = detectPlatform(baseUrl);
    const capturedAt = new Date().toISOString();
    const timestampLines = Number.isFinite(item.timestamp)
      ? `video_timestamp: ${Math.floor(item.timestamp)}\ntimestamp_link: ${yamlQuote(timestampUrl)}\n`
      : '';

    const transcriptLines = item.transcript
      ? [
          item.videoAuthor ? `video_author: ${yamlQuote(item.videoAuthor)}\n` : '',
          item.videoDuration ? `video_duration: ${yamlQuote(item.videoDuration)}\n` : '',
          item.videoCover ? `video_cover: ${yamlQuote(item.videoCover)}\n` : '',
          item.videoFrames ? `video_frames: ${yamlQuote(item.videoFrames)}\n` : '',
          `provided_transcript: ${yamlBlock(item.transcript)}\n`,
        ].join('')
      : '';

    return `---\nlink: ${yamlQuote(baseUrl)}\nstatus: pending\nsource: browser-extension\ncapture_route: ${yamlQuote(settings.quickAction || 'create-pending-note')}\nvideo_title: ${yamlQuote(title)}\nvideo_platform: ${yamlQuote(platform)}\n${timestampLines}${transcriptLines}captured_at: ${yamlQuote(capturedAt)}\n---\n# ${title}\n\n${buildMarkdownLink({ ...item, title, url: baseUrl, timestampUrl })}\n`;
  }

  function buildObsidianNewUri(vaultName, folder, item, settings) {
    const title = sanitizeFilename(cleanTitle(item.title));
    const content = buildPendingNoteContent(item, settings);
    const filePath = buildObsidianFilePath(folder, title);
    return `obsidian://new?vault=${encodeObsidianParam(vaultName)}&file=${encodeObsidianParam(filePath)}&content=${encodeObsidianParam(content)}`;
  }

  function buildObsidianFilePath(folder, title) {
    const cleanFolder = (folder || '').trim().replace(/^\/+|\/+$/g, '');
    return cleanFolder ? `${cleanFolder}/${title}` : title;
  }

  function buildObsidianAppendUri(vaultName, appendPath, item) {
    const content = `\n- ${buildMarkdownLink(item)}`;
    return `obsidian://new?vault=${encodeObsidianParam(vaultName)}&file=${encodeObsidianParam(appendPath)}&content=${encodeObsidianParam(content)}&append=true`;
  }
  // 直连 Obsidian 插件的自定义协议：一步完成"建笔记 + 触发处理"，
  // 由 video-summary 插件的 registerObsidianProtocolHandler('video-summary') 接收。
  /** What the plugin's video-summary entry reads, as [key, value] pairs (vault not included). */
  function pluginCaptureParams(item, settings, { process = true } = {}) {
    const baseUrl = cleanVideoUrl(item.url, { keepTimestamp: false });
    const timestampUrl = item.timestampUrl || '';
    const params = [
      ['url', baseUrl],
      ['title', cleanTitle(item.title)],
      ['mode', item.mode || settings.defaultMode || 'summary'],
    ];
    // Without it the plugin only files the link in its inbox. Not `action`: Obsidian
    // replaces that parameter with the handler's name.
    if (process) params.push(['process', '1']);
    if (settings.folder) params.push(['folder', settings.folder]);
    if (timestampUrl && timestampUrl !== baseUrl) params.push(['timestamp_link', timestampUrl]);
    if (item.transcript) {
      if (item.videoAuthor) params.push(['author', item.videoAuthor]);
      if (item.videoDuration) params.push(['duration', item.videoDuration]);
      if (item.videoCover) params.push(['cover', item.videoCover]);
      if (item.videoFrames) params.push(['frames', item.videoFrames]);
      params.push(['transcript', item.transcript]);
    }
    return params;
  }

  function buildObsidianProcessUri(vaultName, item, settings) {
    const params = [['vault', vaultName], ...pluginCaptureParams(item, settings)];
    return `obsidian://video-summary?${params
      .map(([key, value]) => `${key}=${encodeObsidianParam(value)}`)
      .join('&')}`;
  }

  /** The plugin's pairing code, "vsb1.<port>.<secret>"; null when it is not one. */
  function parseBridgeCode(code) {
    const match = /^vsb1\.(\d{2,5})\.([A-Za-z0-9]{16,128})$/.exec(String(code || '').trim());
    if (!match) return null;
    const port = Number(match[1]);
    return port > 0 && port < 65536 ? { port, token: match[2] } : null;
  }

  function buildUnifiedPayload(item, settings, action) {
    const title = cleanTitle(item.title);
    const baseUrl = cleanVideoUrl(item.url, { keepTimestamp: false });
    const timestampUrl = item.timestampUrl || item.url;
    const mode = item.mode || settings.defaultMode || 'summary';
    const language = item.language || settings.defaultLanguage || 'zh';

    return {
      source: 'browser-extension',
      action,
      name: title,
      metadata: {
        mode,
        language,
        link: baseUrl,
        timestamp_link: timestampUrl,
        timestamp: Number.isFinite(item.timestamp) ? Math.floor(item.timestamp) : null,
        title,
        platform: detectPlatform(baseUrl),
        folder: settings.folder || '',
        appendPath: settings.appendPath || '',
        captured_at: new Date().toISOString(),
      },
      content: '',
    };
  }

  function buildLegacyBridgePayload(item, settings, action) {
    return {
      action: action === 'append-link' ? 'append' : 'new',
      title: cleanTitle(item.title),
      url: item.timestampUrl || item.url,
      vault: settings.vaultName || '',
      folder: settings.folder || '',
      appendPath: settings.appendPath || '',
    };
  }

  /** The backend start script's connection code: `<webhook URL>#token=<token>`. */
  /**
   * The site permission a backend address needs, or null when the manifest already covers it
   * (this computer). The extension asks for it when the address is saved, not at install.
   */
  function backendOriginPattern(raw) {
    let url;
    try {
      url = new URL(String(raw || '').trim());
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.protocol}//${url.hostname}/*`;
  }

  /**
   * The sites these settings send to. Nothing is granted at install, this computer included:
   * the popup asks Chrome for these when the settings are saved, while the click counts.
   */
  function neededOrigins(settings) {
    const origins = new Set();
    if (settings.sendInBackground && parseBridgeCode(settings.obsidianBridge)) {
      origins.add('http://127.0.0.1/*');
    }
    if (settings.obsidianRestToken) {
      origins.add(`${settings.obsidianRestProtocol === 'http' ? 'http' : 'https'}://127.0.0.1/*`);
    }
    const usesBackend =
      settings.n8nToken ||
      settings.quickAction === 'send-to-n8n' ||
      settings.webhookFormat === 'legacy';
    const backend = usesBackend ? backendOriginPattern(settings.n8nWebhookUrl) : null;
    if (backend) origins.add(backend);
    return [...origins];
  }

  /**
   * The backend answers 200 with an `error` when a step such as transcription failed: that is
   * a failed send, not a sent video. Returns the message, or '' when the answer is a result.
   */
  function backendError(body) {
    const item = Array.isArray(body) ? body[0] : body;
    const error = item && typeof item === 'object' ? item.error : '';
    return typeof error === 'string' ? error.trim() : '';
  }

  /**
   * The settings a filled-in form stands for. Settings save as they are typed, so a field can be
   * half written: with `final` false (still typing) a pairing code, backend address or port that
   * is not complete yet keeps its saved value. With `final` true (the field was left) the form is
   * taken as it is, and a pairing code that does not parse gives `{ error: 'bridge' }`.
   */
  function settingsFromForm(form, current, { final = false } = {}) {
    const bridge = String(form.obsidianBridge || '').trim();
    const bridgeOk = !bridge || Boolean(parseBridgeCode(bridge));
    if (final && !bridgeOk) return { error: 'bridge' };
    const backendText = String(form.backend || '').trim();
    const code = parseConnectionCode(backendText);
    let backend = {};
    if (code) backend = { n8nWebhookUrl: code.url, n8nToken: code.token };
    else if (final && backendText) backend = { n8nWebhookUrl: backendText };
    const port = Number(form.obsidianRestPort || 27123);
    const portOk = Number.isInteger(port) && port >= 1 && port <= 65535;
    return {
      settings: {
        vaultName: String(form.vaultName || '').trim(),
        folder: String(form.folder || '').trim(),
        appendPath: String(form.appendPath || '').trim(),
        quickAction: form.quickAction,
        sendCaptions: form.sendCaptions === true,
        // Emptied while typing is a code being replaced: it is only removed once the field is left.
        obsidianBridge: bridgeOk && (bridge || final) ? bridge : current.obsidianBridge || '',
        sendInBackground: form.sendInBackground === true,
        n8nWebhookUrl: current.n8nWebhookUrl,
        n8nToken: current.n8nToken || '',
        ...backend,
        webhookFormat: form.webhookFormat,
        defaultMode: form.defaultMode,
        defaultLanguage: form.defaultLanguage,
        obsidianRestProtocol: form.obsidianRestProtocol,
        obsidianRestPort: portOk ? port : current.obsidianRestPort || 27123,
        obsidianRestToken: String(form.obsidianRestToken || '').trim(),
      },
      backendChanged: 'n8nWebhookUrl' in backend,
    };
  }

  function parseConnectionCode(raw) {
    const text = String(raw || '').trim();
    let parsed;
    try {
      parsed = new URL(text);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(parsed.protocol)) return null;
    const token = new URLSearchParams(parsed.hash.replace(/^#/, '')).get('token') || '';
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(token)) return null;
    parsed.hash = '';
    return { url: parsed.toString(), token };
  }

  /** chrome.cookies results as a Netscape cookies.txt, the format yt-dlp reads. */
  function buildNetscapeCookies(cookies) {
    const lines = ['# Netscape HTTP Cookie File'];
    for (const cookie of cookies || []) {
      if (
        !cookie ||
        !cookie.domain ||
        !cookie.name ||
        /[\t\r\n]/.test(`${cookie.name}${cookie.value}`)
      ) {
        continue;
      }
      const domain = cookie.hostOnly ? cookie.domain : `.${cookie.domain.replace(/^\./, '')}`;
      lines.push(
        [
          cookie.httpOnly ? `#HttpOnly_${domain}` : domain,
          cookie.hostOnly ? 'FALSE' : 'TRUE',
          cookie.path || '/',
          cookie.secure ? 'TRUE' : 'FALSE',
          String(Math.floor(cookie.expirationDate || 0)),
          cookie.name,
          cookie.value || '',
        ].join('\t'),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  global.VideoCaptureUtils = {
    DEFAULT_SETTINGS,
    FRESH_INSTALL_DEFAULTS,
    VIDEO_HOST_PATTERNS,
    appendTimestamp,
    buildLegacyBridgePayload,
    buildMarkdownLink,
    buildNetscapeCookies,
    buildObsidianFilePath,
    buildObsidianAppendUri,
    buildObsidianNewUri,
    buildObsidianProcessUri,
    captionTranscriptFromJson3,
    durationString,
    buildPendingNoteContent,
    buildUnifiedPayload,
    cleanTitle,
    cleanVideoUrl,
    detectPlatform,
    formatTimestamp,
    isVideoUrl,
    backendOriginPattern,
    backendError,
    neededOrigins,
    parseBridgeCode,
    parseConnectionCode,
    pluginCaptureParams,
    sanitizeFilename,
    settingsFromForm,
    stripTimestamp,
  };
})(typeof self !== 'undefined' ? self : window);
