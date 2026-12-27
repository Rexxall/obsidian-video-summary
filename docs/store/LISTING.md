# Chrome Web Store listing: Video Summary Capture 0.11.0

Everything the developer dashboard asks for, ready to paste. Checked against the Chrome Web Store program policies, the privacy-tab guide and the listing-image guide on developer.chrome.com on 2026-11-12.

## Package

Upload `video-summary-capture-0.11.0.zip`, built from `browser-extension/`:

```bash
cd browser-extension && zip -qrX ../video-summary-capture-0.11.0.zip . -x README.md -x '.*' -x '*/.DS_Store' -x 'vendor/*.mjs'
```

`vendor/*.mjs` are the module copies the tests import; the extension loads only `vendor/shared.global.js`.

## Store listing tab

- **Name and summary:** come from the package (`_locales/*/messages.json`), in English, 简体中文 and 日本語.
- **Category:** Productivity → Tools
- **Language:** English, then add 简体中文 and 日本語 and paste each description below.
- **Screenshots (1280×800):** `screenshot-1-<lang>.png` to `screenshot-5-<lang>.png` for each listing language (`en`, `zh_CN`, `ja`), in that order: popup, note anatomy, who said what, three languages with dark paper, background sending. The example notes are unedited plugin output (each in its listing language) for David Chalmers's lecture "When we talk to AI, what are we talking to?" (Sarah Douglas Lecture in Philosophy and AI, UC Berkeley, CC BY), credited at the foot of shots 1–4.
- **Small promo tile (440×280):** `promo-small.png`
- **Icon (128×128):** `browser-extension/icons/icon128.png`
- **Homepage:** https://github.com/Rexxall/obsidian-video-summary
- **Support:** https://github.com/Rexxall/obsidian-video-summary/issues

Sources are in `src/`: `store.html?lang=ja&shot=2` (render at 1280×800), `tile.html` (440×280), `popup/`, the extension's own `popup.html` rendered with demo data, `note/`, crops of the example notes rendered with the public Ithaca theme, and `fonts/`, Bodoni Moda (SIL OFL, licence beside it).

### Description: English

Press ⌘⇧S (Ctrl+Shift+S) on a YouTube or Bilibili video. The extension reads the captions the page's player has loaded and sends them, with the link and the current time, to your Obsidian vault. The Video Summary plugin for Obsidian then writes the note with the model and key you set there: a summary, timestamped key points, and the full transcript folded at the end. No server and no account; an hour-long lecture takes about a minute.

- Captions in the spoken language come first, written ones before automatic ones. On a dubbed video it takes the original audio's language.
- Right-click a video thumbnail and send that video without opening it.
- Queue several videos and send them together; those with captions need no backend.
- Scan a page for video links, copy a link to the current moment, or append links to a reading list in your vault.
- Optional, off by default: pair it with the plugin and Obsidian stays in the background while the note is written.
- For videos without captions, send the link to a Video Summary backend you run yourself.
- Follows your browser's language (English, 简体中文, 日本語) and light or dark mode.

Works with the free, open-source Video Summary plugin for Obsidian. The extension reads a page only when you use it there. When you send a thumbnail or a queued video, it opens that video's page in a muted background tab to read the captions, then closes it; Chrome asks you for access to that site first. Nothing goes to the developer or to anyone else.

Obsidian, YouTube and Bilibili are trademarks of their respective owners. This extension is not made or endorsed by them.

### 简介：简体中文

在 YouTube 或 B 站视频页按 ⌘⇧S（Windows 上是 Ctrl+Shift+S），扩展读取播放器已经加载的字幕，连同链接和当前时间一起送进你的 Obsidian 库。Obsidian 的 Video Summary 插件用你在插件里设好的模型和密钥写成笔记：摘要、带时间戳的要点，末尾折叠着完整文稿。不用服务器，不用注册，一小时的讲座大约一分钟出笔记。

- 优先取原声语言的字幕，人工字幕优先于自动字幕；多语配音的视频取原声那一种。
- 右键点视频缩略图，不用打开就能发送那个视频。
- 把几个视频加入队列一起发送，有字幕的不需要后端。
- 扫描页面里的视频链接、复制当前时刻的链接，或把链接追加到库里的待看清单。
- 可选，默认关闭：和插件配对后，Obsidian 留在后台写笔记，不打断你看视频。
- 没有字幕的视频，可以把链接送到你自己运行的 Video Summary 后端。
- 界面跟随浏览器语言（English、简体中文、日本語）和浅色、深色模式。

配合免费开源的 Obsidian 插件 Video Summary 使用。扩展只在你使用的那个页面上读取内容。发送缩略图或队列里的视频时，它会在静音的后台标签页里打开那个视频页读取字幕，读完就关闭；第一次会由 Chrome 询问你是否允许访问该网站。不向开发者或任何第三方发送数据。

Obsidian、YouTube 和哔哩哔哩是其各自所有者的商标，本扩展并非由它们制作或认可。

### 説明：日本語

YouTube や bilibili の動画ページで ⌘⇧S（Windows では Ctrl+Shift+S）を押すと、プレーヤーが読み込んだ字幕を、リンクと再生位置と一緒に Obsidian の保管庫へ送ります。Obsidian 用プラグイン Video Summary が、プラグインで設定したモデルとキーでノートを書きます。要約、タイムスタンプ付きの要点、末尾に折りたたんだ全文。サーバーもアカウントも不要で、1 時間の講義ならおよそ 1 分です。

- 話されている言語の字幕を優先し、手動字幕を自動字幕より先に使います。吹き替えのある動画では元の音声の言語を選びます。
- 動画のサムネイルを右クリックすれば、開かずにその動画を送れます。
- 複数の動画をキューに入れてまとめて送れます。字幕のある動画ならバックエンドは不要です。
- ページ内の動画リンクを検索、今の再生位置へのリンクをコピー、保管庫の「あとで見る」リストへリンクを追記できます。
- 任意（初期設定はオフ）：プラグインとペアリングすれば、Obsidian は裏でノートを書き、動画の視聴を邪魔しません。
- 字幕のない動画は、ご自身で動かす Video Summary バックエンドへリンクを送れます。
- 表示はブラウザの言語（English、简体中文、日本語）とライト／ダークモードに合わせます。

無料のオープンソース Obsidian プラグイン Video Summary と一緒に使います。拡張機能は使ったページだけを読み取ります。サムネイルやキューの動画を送るときは、その動画のページをミュートしたバックグラウンドのタブで開いて字幕を読み取り、すぐに閉じます。初回は Chrome がサイトへのアクセス許可を確認します。開発者やほかの誰にもデータを送りません。

Obsidian、YouTube、bilibili はそれぞれの所有者の商標です。この拡張機能はそれらの企業が作成または承認したものではありません。

## Privacy practices tab

**Single purpose:**

> Send the video page the user is on, with its captions and the current playback time, to the user's own Obsidian vault (or a backend the user runs) so it can be turned into a note.

**Permission justifications**

| Field                                                                             | Paste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`                                                                       | Reads the tab where the user presses the toolbar button, the shortcut or the right-click menu: its address, title, playback time and the captions its video player already loaded. It gives no access to other tabs.                                                                                                                                                                                                                                                                                                                            |
| `scripting`                                                                       | Runs the reading code in the tab the user acts on (playback time, captions, video links on the page), shows a short "Sent" notice there, and opens the obsidian:// link that hands the video to Obsidian. When the user sends a right-clicked thumbnail or a queued video, Chrome first asks for access to youtube.com or bilibili.com; the extension then opens that video's page in a muted background tab, reads its captions the same way and closes the tab.                                                                               |
| `contextMenus`                                                                    | Right-click entries on a page or link: send this video, add it to the queue, append it to the list file, copy a timestamped link.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `storage`                                                                         | Saves the user's settings, queue and send history in the browser. The Obsidian token and backend password stay in local storage on this device.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `clipboardWrite`                                                                  | Copies a Markdown link to the current moment of the video when the user asks for it.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Optional host permission, no field in the dashboard (`http://*/*`, `https://*/*`) | Nothing is granted at install. When the user saves a setting that sends somewhere, the popup asks Chrome for that one site only: `127.0.0.1` for the optional background sending to the Video Summary plugin in Obsidian (off by default) or for Obsidian's Local REST API plugin, and the address of the user's own backend. When the user sends a right-clicked thumbnail or a queued video, it asks for `www.youtube.com` or `www.bilibili.com`, opens that video's page in a muted background tab to read its captions, and closes the tab. |
| Optional `cookies`                                                                | Requested only when the user presses Sync next to Bilibili, X or Douyin sign-in, to pass the login cookies of that one site (bilibili.com, x.com or douyin.com) to their own backend so it can fetch that site's subtitles or videos. Never read otherwise.                                                                                                                                                                                                                                                                                     |

**Are you using remote code?** No, I am not using remote code. All JavaScript is in the package; the extension fetches no scripts.

**Data usage.** Of the dashboard's categories (Personally identifiable information, Health information, Financial and payment information, Authentication information, Personal communications, Location, Web history, User activity, Website content), tick only these:

- **Website content:** the page title, the captions or subtitles of the video the user sends, and on Bilibili with background sending on three frames of that video (YouTube captions the player loaded; Bilibili subtitles the page fetches with the user's own sign-in, which the extension neither reads nor stores).
- **Web history:** the address of the page or video link the user sends (only those, only on their action).
- **Authentication information:** only with the optional sign-in sync, bilibili.com, x.com or douyin.com cookies sent to the user's own backend.

Tick all three certifications: not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used or transferred to determine creditworthiness or for lending.

**Privacy policy URL:** https://github.com/Rexxall/obsidian-video-summary/blob/main/browser-extension/PRIVACY.md (live once this commit is pushed to `main`).

## Distribution tab

Free; all regions; Public (or Unlisted to try the store install first).

## Test instructions tab (optional)

> No login is needed. Open any YouTube video and press the toolbar button: the popup shows the video and its playback time. "Summarize in Obsidian" opens an obsidian:// link, which needs the free Obsidian app with the Video Summary plugin; without Obsidian, "Copy link" and "Add to queue" show the same page reading.

## Policy notes

- A page is read only when the user acts on it, or sends its video from a thumbnail or the queue; installing asks for no site access at all, this computer included.
- No video is saved. The extension reads the captions the player already loaded; on Bilibili with background sending on, the page also decodes a few seconds around three moments of the stream its player lists to take three full-size frames for the note, then discards them.
- The description names four products (Obsidian, YouTube, Bilibili, Video Summary), under the five-brand keyword-spam limit.
- Trademarks are named only to say what the extension works with, with a line that it is not made or endorsed by them.
