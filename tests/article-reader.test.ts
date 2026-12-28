import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { isArticleLink, wechatVideoKind } from '../src/core/ArticleReader';
import { isArticleNote } from '../src/utils/noteProperties';

test('ordinary web pages are read as articles; video sites, media and documents are not', () => {
  assert.equal(isArticleLink('https://felixrieseberg.com/how-to-be-more-ambitious/'), true);
  assert.equal(isArticleLink('https://en.wikipedia.org/wiki/Self-efficacy?ref=x'), true);
  assert.equal(isArticleLink('https://www.youtube.com/watch?v=K4tpvbkIkL4'), false);
  assert.equal(isArticleLink('https://www.bilibili.com/video/BV1Jgf6YvE8e'), false);
  assert.equal(isArticleLink('https://example.com/talk.mp4'), false);
  assert.equal(isArticleLink('https://example.com/paper.pdf'), false);
  assert.equal(isArticleLink('file:///Users/x/a.html'), false);
  assert.equal(isArticleLink('not a link'), false);
  assert.equal(isArticleLink(undefined), false);
  // A video site outside the backend's platforms is still a video, not a page to read.
  assert.equal(isArticleLink('https://vimeo.com/76979871'), false);
  assert.equal(isArticleLink('https://player.vimeo.com/video/76979871'), false);
  assert.equal(isArticleLink('https://www.dailymotion.com/video/x8abc12'), false);
  assert.equal(isArticleLink('https://www.twitch.tv/videos/123456789'), false);
  assert.equal(isArticleLink('https://v.qq.com/x/page/abc.html'), false);
  // Look-alike hosts are ordinary pages.
  assert.equal(isArticleLink('https://notvimeo.com/post'), true);
  // A video site's blog, news, help and encyclopedia pages are articles.
  assert.equal(isArticleLink('https://news.nicovideo.jp/watch/nw123456'), true);
  assert.equal(isArticleLink('https://dic.nicovideo.jp/a/abc'), true);
  assert.equal(isArticleLink('https://blog.twitch.tv/en/2024/01/01/post/'), true);
  assert.equal(isArticleLink('https://help.vimeo.com/hc/en-us/articles/1'), true);
  assert.equal(isArticleLink('https://vimeo.com/blog/post/some-story'), true);
  assert.equal(isArticleLink('https://www.loom.com/blog/async-video'), true);
  assert.equal(isArticleLink('https://www.loom.com/share/abc123'), false);
  assert.equal(isArticleLink('https://www.nicovideo.jp/watch/sm9'), false);
});

test('a note made from a web page is an article even though it keeps the link', () => {
  assert.equal(isArticleNote({ link: 'https://example.com/post', source_type: 'article' }), true);
  assert.equal(isArticleNote({ link: 'https://www.youtube.com/watch?v=x' }), false);
  assert.equal(isArticleNote({}), true);
});

void test('a WeChat article is read as a page; its video kind is told apart', () => {
  assert.equal(isArticleLink('https://mp.weixin.qq.com/s/ijO4lv5CwxBWa13pk9AKfw'), true);
  assert.equal(isArticleLink('https://x.com/user/status/1234567890'), false);
  assert.equal(
    wechatVideoKind(
      "mp_video_trans_info: [ ], x mp_video_trans_info: [{ aDuration: '93' * 1, filesize: '588865', url: 'http://mpvideo.qpic.cn/0bc3.f10002.mp4?dis_k=1\\x26amp;dis_t=2' }]",
    ),
    'upload',
  );
  // A silent clip (aDuration 0) is decoration: the article's text is what to read.
  assert.equal(
    wechatVideoKind(
      "mp_video_trans_info: [{ aDuration: '0' * 1, url: 'http://mpvideo.qpic.cn/0bc3.f10002.mp4' }]",
    ),
    null,
  );
  assert.equal(
    wechatVideoKind('<p>text</p><mp-common-videosnap class="js_uneditable"></mp-common-videosnap>'),
    'channels',
  );
  // The player's script names both words without either being in the post.
  assert.equal(wechatVideoKind('var a="mpvideo.qpic.cn"; var b="mp-common-videosnap";'), null);
});

void test('a video site the backend does not take is read as a page for anyone on the backend path', () => {
  // Review 2026-12-11: with a backend set up, 2.17.0 read a Vimeo player page with the light tier;
  // sending it to the backend fails with "Unsupported video platform".
  assert.equal(isArticleLink('https://vimeo.com/76979871'), false);
  assert.equal(isArticleLink('https://vimeo.com/76979871', { videoSitesAsPages: true }), true);
  assert.equal(isArticleLink('https://www.twitch.tv/videos/1', { videoSitesAsPages: true }), true);
  // Sites the backend takes stay with the backend either way.
  assert.equal(
    isArticleLink('https://www.youtube.com/watch?v=K4tpvbkIkL4', { videoSitesAsPages: true }),
    false,
  );
});
