/** The yt-dlp arguments that fetch a video's picture and sound for screen reading. */
export function pictureDownloadArgs(options: {
  platform: string;
  url: string;
  output: string;
  /** A cookies file in the backend that has content. */
  cookies?: string;
}): string[] {
  return [
    '--ignore-config',
    '--js-runtimes',
    'node',
    '--no-playlist',
    '--quiet',
    '--no-progress',
    '--socket-timeout',
    '20',
    ...(options.cookies ? ['--cookies', options.cookies] : []),
    ...(options.platform === 'bilibili'
      ? [
          '--referer',
          'https://www.bilibili.com/',
          '--user-agent',
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125 Safari/537.36',
          // Some of Bilibili's hosts answer HTTP 567 to a request for a whole file, however often
          // it is retried; asked for a range at a time, they send it.
          '--http-chunk-size',
          '10M',
        ]
      : []),
    '-f',
    'bv*[height<=720]+ba/b[height<=720]/bv*+ba/b',
    '-S',
    'res:720,vcodec:h264',
    '--merge-output-format',
    'mp4',
    '--max-filesize',
    '1G',
    '-o',
    options.output,
    options.url,
  ];
}

/** Largest watching copy, in bytes: agy drops a video once its reads add up to about 50 MB. */
const WATCH_BYTES = 40_000_000;

/**
 * The ffmpeg arguments that make the small copy agy watches; frames still come from the download.
 * Gemini looks at about one frame a second, so one a second at 480p loses it nothing. The rates
 * are capped by the length, so a long video fits too.
 */
export function watchCopyArgs(input: string, output: string, seconds: number): string[] {
  const total = (WATCH_BYTES * 8) / Math.max(seconds, 1) / 1000;
  const audio = Math.round(Math.min(48, Math.max(12, total * 0.45)));
  const video = Math.round(Math.min(600, Math.max(12, total * 0.9 - audio)));
  return [
    '-loglevel',
    'error',
    '-y',
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    "fps=1,scale=-2:'min(480,ih)'",
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '30',
    '-maxrate',
    `${video}k`,
    '-bufsize',
    `${video * 10}k`,
    '-g',
    '10',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ac',
    '1',
    '-b:a',
    `${audio}k`,
    '-movflags',
    '+faststart',
    output,
  ];
}
