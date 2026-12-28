import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { VideoSummaryAPI } from '../src/api/VideoSummaryAPI';

function createApi() {
  const vault = { configDir: '.obsidian', adapter: {} };
  return new VideoSummaryAPI(
    'https://example.invalid/webhook',
    vault as never,
    '.obsidian/plugins/video-summary/data',
  );
}

// The last line of yt-dlp's stderr reaches the plugin as the backend's error.
void test('platform blocks say what to do next without asking for browser cookies', () => {
  const api = createApi();
  const douyin = api.formatUserFacingError(
    new Error(
      'ERROR: [Douyin] 6961737553342991651: Fresh cookies (not necessarily logged in) are needed',
    ),
  );
  assert.match(douyin, /抖音登录 · 同步|Douyin sign-in · Sync/);

  const xiaohongshu = api.formatUserFacingError(
    new Error('ERROR: [XiaoHongShu] 6411cf99000000001300b6d9: No video formats found!'),
  );
  assert.match(xiaohongshu, /小红书目前读不到|Xiaohongshu can't be read/);

  const youtube = api.formatUserFacingError(
    new Error("ERROR: [youtube] arj7oStGLkU: Sign in to confirm you're not a bot."),
  );
  assert.match(youtube, /不是机器人|not a bot/);

  for (const message of [douyin, xiaohongshu, youtube]) {
    assert.doesNotMatch(message, /cookie/i);
  }
});

void test('X and WeChat failures name their cause', () => {
  const api = createApi();
  const say = (raw: string) => api.formatUserFacingError(new Error(raw));
  assert.match(say('WECHAT_CHANNELS_VIDEO: Channels'), /视频号|Channels/);
  assert.match(say('WECHAT_NO_VIDEO: none'), /没有视频|has no video/);
  assert.match(say('WECHAT_SILENT: quiet'), /没有声音|no sound/);
  assert.match(say('WECHAT_VERIFY: check'), /人机验证|verification/);
  assert.match(
    say('ERROR: [twitter] 1: No video could be found in this tweet'),
    /没有视频|no video/,
  );
  assert.match(
    say('ERROR: [twitter] 1: NSFW tweet requires authentication'),
    /X 登录 · 同步|X sign-in/,
  );
  assert.match(say('ERROR: [twitter] 1: Requested tweet is unavailable'), /已删除|deleted/);
  assert.match(say('X URL must point to one post (/status/<id>)'), /\/status\//);
});
