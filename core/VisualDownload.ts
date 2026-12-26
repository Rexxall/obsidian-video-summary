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
