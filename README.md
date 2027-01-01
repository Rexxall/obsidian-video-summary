<p align="right"><a href="README.zh-CN.md">中文</a> · <a href="README.ja.md">日本語</a></p>

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <img src="assets/readme/hero-light.png" width="100%" alt="Video Summary: a film strip whose frame shows the Crab Nebula.">
</picture>
</p>

<p align="center">Turns a video into an Obsidian note: the summary first, then the points, with links back to the video.</p>

<p align="center"><a href="https://community.obsidian.md/plugins/video-summary"><b>Install from Obsidian</b></a> · <a href="https://rexxall.github.io/video-summary/">See how it works</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.svg">
  <img src="assets/readme/demo-light.svg" width="100%" alt="Clicking a time in a note: the video beside it jumps to that second, and the transcript follows. Three clicks, three nebulae: Orion, Cat’s Eye, Crab.">
</picture>

<p align="center"><b>Click a time and the video plays from that second.</b></p>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-dark.webp">
  <img src="assets/readme/note-light.webp" width="100%" alt="The top of a finished note: the title, three frames from the video, a summary, and a map of how the ideas connect.">
</picture>
</p>

<details>
<summary><b>The rest of this note: timeline, table, quotes</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-more-dark.webp">
  <img src="assets/readme/note-more-light.webp" width="100%" alt="Further down the same note: a timeline, a table of what each colour means, pinned reminders, and two quotes printed like receipts.">
</picture>

</details>

<p align="center"><sub>One real note, in my own theme. Video: <a href="https://www.youtube.com/watch?v=wySmu7mOA3k">NASA Goddard, Tour Stunning Hubble Nebulae Images</a>.</sub></p>

<p align="center"><sub>Pasting a link needs <a href="#b-with-the-backend">the backend</a>. Without it, press ⌘⇧S on the video page.</sub></p>

## What makes it different

### It watches the screen, not just the captions

At 1:03 the screen labels six substances in one spectrum, and the speaker names none of them. The note keeps the frame, says what it shows, and has its labels as text you can copy.

<details>
<summary><b>See this frame in the note</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/screen-dark.webp">
  <img src="assets/readme/screen-light.webp" width="100%" alt="Three frames in the note. Two are folded to one line each. The one at 1:03 is open: a sentence on what it shows and a button for its seven lines of text on the left, the frame on the right.">
</picture>

</details>

<p align="center"><sub>Needs <a href="#b-with-the-backend">the backend</a>, plus Codex or Gemini on this computer. Off until you turn it on. Video: <a href="https://www.youtube.com/watch?v=_1mpHBAXh1c">NASA Goddard, Spectroscopy, Explained</a>.</sub></p>

### It gives you something to review

Turn on study cards, and flashcards and a self-test wait at the end of the note. Open an answer to see it, with the second it comes from. One command starts a review of every card that is due.

<details>
<summary><b>See the flashcards</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/cards-dark.webp">
  <img src="assets/readme/cards-light.webp" width="100%" alt="Flashcards at the end of the note. The first answer is open and shows its evidence, 1:49.">
</picture>

</details>

### It runs on the AI you already pay for

Signed in to Claude Code, Codex or Gemini (Antigravity) on this computer? The plugin writes notes with it: no API key, no separate bill, just your plan's allowance. API keys and local models in Ollama or LM Studio work too.

### And the rest

- **One shortcut.** Press ⌘⇧S on a YouTube or Bilibili page and the note lands in your vault. The extension can also collect every video link on a page.
- **Captions first.** It uses the video's own captions, and turns speech into text only when there are none.
- **Shaped by the video.** A course, an interview, a tutorial, the news, a meeting and a review each get their own structure.
- **Yours to change.** Settings open on a sample note: click any part of it to change how that part is written.
- **Tidy as it grows.** Search every transcript at once, set what several videos claim side by side, turn a playlist into a course.
- **A backend you can open.** It is an n8n workflow on your own computer. Edit any step, or connect your own.
- **No sign-up for the plugin, no telemetry.** Notes are plain Markdown, and your keys stay on your computer.

## Install

**First time?** Follow the [step-by-step guide](docs/INSTALL.en.md), with a picture for every step.

YouTube and Bilibili videos with captions, and transcripts you paste, need only path A. Videos without captions, local audio and video, Douyin, TikTok, X and Xiaohongshu also need [the backend](#b-with-the-backend).

### A. No backend

You need one summary model. About 5 minutes with a key; signing up for one adds about 5–15 minutes.

1. Install **Video Summary** from _Settings → Community plugins → Browse_ and enable it. To see a finished note before setting anything up, run **Open the example note** from the command palette.
2. In _Settings → Video Summary → Connection → Model_, choose a **Provider** and add its **API key** (kept in Obsidian's Keychain). Provider keys are billed by usage: in our test DeepSeek charged about CNY 0.4 for eight summaries (2026-10-29), and Gemini has a free tier. A model on this computer needs no key: under **On this computer**, pick a signed-in Claude Code or Codex, or Antigravity (agy) for Gemini, or pick Ollama or LM Studio and choose or type a model you have downloaded under **Model**. Keep **Light tier** on.
3. Install [Video Summary Capture](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn) in Chrome, Edge, Brave or another Chromium browser (not Firefox or Safari). Store blocked? Download `video-summary-capture-<version>.zip` under **Other downloads** in the [latest release](https://github.com/Rexxall/obsidian-video-summary/releases/latest), unzip it, open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose the folder.
4. In the extension's **Settings**, enter your vault name and press Enter (the first ⌘⇧S opens this page by itself). Extension 0.10 and earlier: press **Save**, and also set **Main button** to **Summarize in Obsidian**.
5. On a YouTube or Bilibili video with captions, press ⌘⇧S (Ctrl+Shift+S on Windows and Linux). The note appears in your vault. Bilibili's AI subtitles need you signed in to bilibili.com in that browser.

**Have a transcript instead?** Run **Open the Video Summary side panel** from the command palette, paste the transcript into the box and press **Start**. To keep the video link in the note, put the link in the box and the transcript in **Options → Transcript, file, episodes → Manual transcript**. A subtitle file (`.srt`, `.vtt` or `.txt`, from MacWhisper, whisper.cpp or a video editor) can be dropped on the box instead; its timestamps stay in the note. A link on its own in the side panel needs the backend.

### B. With the backend

You need A plus Docker Desktop or OrbStack. About 10 minutes with Docker running and a key; allow 30–60 minutes starting from nothing.

<details>
<summary><b>Set up the backend</b></summary>

The backend fetches subtitles and audio itself, transcribes speech and reads files in its `uploads/` folder.

1. Do steps 1 and 2 of path A with a provider key. The backend runs in Docker and does not use Claude Code or Codex on this computer.
2. For videos without captions and for local files, add the **Speech-to-text key** below the model: a [SiliconFlow](https://cloud.siliconflow.cn/account/ak) key (China site). Its SenseVoiceSmall model is free, but SiliconFlow refuses it while the balance is zero, so top up a small amount once. Captioned videos do not need this key.
3. Install [OrbStack](https://orbstack.dev) or [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it.
4. On macOS, press **Install and start** under _Connection → Backend_, then press Return in the Terminal window that opens; it downloads the 550 MB backend image. The check and a trial run follow by themselves. On Windows and Linux, use the [start script](docs/INSTALL.en.md#with-the-start-script-windows-linux-or-by-choice).
5. Paste a link into the side panel and press **Start**.

</details>

**Needs** Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END -->+ on desktop. **Costs** nothing for the plugin and the backend; the model provider bills you. Full guide: [English](docs/INSTALL.en.md) · [中文](INSTALL.md) · [日本語](docs/INSTALL.ja.md).

## Everything else

<details>
<summary><b>Use it from your AI agent</b></summary>

[`skills/video-summary/`](skills/video-summary/) contains instructions for using this plugin from an agent.
Copy the whole folder into `~/.claude/skills/` for Claude Code or `~/.codex/skills/` for Codex.
In Obsidian desktop, enable **Settings → General → Command line interface**.

</details>

<details>
<summary><b>Something not working?</b></summary>

Something not working? See [Troubleshooting](docs/INSTALL.en.md#troubleshooting) in the install guide, or use **Report a problem** at the end of the plugin's settings.

Stuck? Give this page and the install guide to your AI assistant (Claude Code, Codex, …), paste the error, and let it look on your machine. Leave out API keys and passwords.

</details>

<details>
<summary><b>Windows and Linux: the start script</b></summary>

1. Download `video-summary-backend-<version>.zip` under **Other downloads** in the [latest release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) and unzip it outside your vault.
2. Start Docker, then run `start-windows.cmd` (Windows) or `./vs-backend.sh` (Linux). It asks for the summary key and the speech-to-text key (press Enter to skip one), downloads the backend and prints a **connection code**, already on the clipboard.
3. In _Settings → Video Summary_, open **First-run setup** (on Windows it sits under Connection; elsewhere under Advanced), press **Paste from clipboard**, then **Full check** and **Trial run**.

Details and troubleshooting: [install guide](docs/INSTALL.en.md).

</details>

<details>
<summary><b>Every feature</b></summary>

- **Input:** one link, several links (one per line), a file in the backend's `uploads/` folder, a pasted transcript, or a note with a `link` property. The `obsidian://video-summary` URI and the [browser extension](browser-extension/README.md) capture a link from outside Obsidian.
- **Transcript:** a pasted transcript first, then the video's own subtitles (Bilibili: uploader subtitles, then Bilibili AI subtitles; danmaku are never used; TikTok: its captions), then speech-to-text. YouTube and Bilibili work best; Douyin, TikTok, X and Xiaohongshu often need cookies. A WeChat article with an uploaded video is transcribed; one without becomes an article note. Details: [platform matrix](docs/PLATFORM_CAPABILITY_MATRIX.md).
- **Note:** summary, key points and a timestamped transcript, shaped for the kind of video (course, interview, tutorial, news, meeting, review). **Run again** in the side panel, on the open note or a library row, writes a finished video's new result to a copy beside it and keeps the old note; reprocessing an unfinished note replaces only the plugin's own blocks. Edits you make meanwhile stay; if you change the note's link or transcript, the result waits in the side panel instead of being written. Capturing a video again keeps the transcript already in its note. A note keeps its video record through renames, moves and sync, and a copy gets a record of its own; **Reconnect this note to its video record** joins a note that lost it.
- **Evidence mode:** timed segments, claims with their source and confidence, and a watch, skim or skip verdict with the best ranges.
- **Reader:** the video stays on top of its points and transcript; click either to seek, keep highlights. Local media and YouTube follow playback; Bilibili seeks on click. A time in a note plays that second in the reader beside it; Cmd/Ctrl-click opens the browser.
- **Learning:** optional flashcards and questions, each answer folded until you open it, with a local review schedule; on the light tier, optional short-answer questions that point to the line that answers them.
- **A question of your own:** on the light tier, ask one question before Start and the note opens with the answer and the lines it rests on. Find these notes by the `video_question` property.
- **Subtitle files:** drop an `.srt`, `.vtt` or `.txt` on the side panel to use it as the transcript.
- **Across videos:** one search over transcripts and evidence, a claim matrix for two or more videos, and playlists compiled into a course without calling the model.
- **Side panel:** the open note, the input, jobs with their stage, elapsed time, cancel and retry, and a library of every video note. Turn on preview to confirm each result before it touches a note; batch processing and the commands wait for you too.
- **Settings:** open on a sample note; click its properties, frames, times or quotes to jump to the setting behind them. In a video note, right-click a part, such as a quote or a frame, to change its setting. A writing style or quote format you edited stays yours when the preset improves: **Compare** shows both, then **Keep mine**, **Edit merged** or **Use new preset**.

The note reads what is said. With **Read the screen** on, for tutorials and courses or for every video, agy (Antigravity) or Codex on this computer also watches the picture, and the note is written from both: code, interfaces and slide text sit next to the part of the summary they belong to, each with its frame. Each frame folds to one line with a thumbnail until you open it. **Read the screen with** picks agy, Codex, or Codex only when agy fails. It needs that program and a backend on this computer and uses your own Gemini or Codex quota; off by default. What the backend does, what the n8n workflow looks like and where to find errors: [backend capability matrix](docs/BACKEND_CAPABILITY_MATRIX.md).

<table>
<tr>
<td width="50%"><img src="docs/screenshots/first-open.png" alt="Side panel before a backend is connected"><br>Before setup, the side panel offers setup or an example note.</td>
<td width="50%"><img src="docs/screenshots/setup.png" alt="Settings page with the connection line and a sample note"><br>Settings open on a sample note; click a part to reach its setting.</td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/setup-check.jpg" alt="Backend check-up"><br>The backend check-up: Docker, the container, the service and the workflow.</td>
<td width="50%"><img src="docs/screenshots/batch.jpg" alt="Batch processing"><br>Batch: pick video notes in the vault, or import a playlist as a course.</td>
</tr>
</table>

</details>

<details>
<summary><b>What you need and what it costs</b></summary>

| Part            | What it is                                                                                                                        | Cost                                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The plugin      | Obsidian desktop                                                                                                                  | Free, no account                                                                                                                                                                     |
| Backend hosting | n8n with yt-dlp and ffmpeg in Docker on your own computer, started by the script                                                  | Free: Docker Desktop or OrbStack, free for personal use; no server to rent                                                                                                           |
| Speech-to-text  | SiliconFlow `SenseVoiceSmall`, used only for videos without subtitles and for local audio or video                                | The model is free, but SiliconFlow refuses even free models while the account balance is zero; top up a small amount once                                                            |
| Summary model   | The model you choose: OpenAI, Anthropic, Gemini, DeepSeek, Ollama and more, or Claude Code or Codex on this computer (light tier) | Billed per token by the provider. In our test on 2026-10-29, eight summaries including a 47-minute video cost about CNY 0.4 off-peak with DeepSeek. Check the provider's price page. |

Bilibili login is optional and free: scan a QR code under **Bilibili login** in _Settings → Video Summary → Connection_ to let the backend read Bilibili subtitles and AI subtitles.

</details>

<details>
<summary><b>Commands and settings</b></summary>

Run these from the command palette (names follow Obsidian's language):

- **Quick summary of the current note**, **Summarise the whole note as a transcript**, **Quick transcript**
- **Process the current note again**, **Process all pending videos**, **Batch process videos**, **Test the current video backend**
- **Collect the video links in this note into the side panel**, **Open the example note**
- **Update video info (body unchanged)**, **Update video info and rename**
- **Read the screen into the current note**
- **Search video memory across media**, **Build a multi-video claim lab**, **Review this video's learning cards**, **Review all due video learning cards**
- **Reconnect this note to its video record**, **Process again from the local reproducible artifact**, **Create or safely update the video library view (.base file)**, **Mark as not a video note**

Command IDs changed in 2.6.0; hotkeys set on a manually installed 2.4.1 need setting again.

Settings start with one line on the connection (model and backend fold under it until something needs fixing) and the sample note, then group by what you decide: what notes say, where they go and how they open, the Ithaca theme, and Advanced (timeouts, parallelism, cache, browser extension, other backends and their Header Auth secrets, connection code, cookies, request field names for custom n8n workflows, debug log). The cache reuses a result only when the source and every processing option match.

</details>

<details>
<summary><b>Safety, privacy and what the plugin touches</b></summary>

| What                                                                | Goes to                                                                                                                                                                                                | Stored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Link, pasted transcript or local file, note name, mode and language | Your backend on `127.0.0.1` only (light tier: see below)                                                                                                                                               | The note in your vault, plus evidence and learning data in the plugin folder                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Video subtitles or audio                                            | Fetched by your backend from the video platform                                                                                                                                                        | The backend's working volume; downloads older than a day are removed                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Audio without subtitles                                             | Your backend sends it to SiliconFlow for speech-to-text                                                                                                                                                | Not kept by the plugin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Transcript text                                                     | Your backend sends it to your summary model                                                                                                                                                            | Kept: in the note's transcript section; as copies in the plugin's `data/` folder (`knowledge-artifacts/`, `reproducibility/`, `cache/`, and `pending-results/` until the note is written) for evidence, search and running again without a new download; and in `history.json` beside it, the last 50 results. Deleting a note or clearing the cache leaves these copies. All of it sits in the vault's `.obsidian`, so it goes with a vault backup or sync                                                 |
| Model and speech-to-text keys                                       | Only to their providers, through your backend                                                                                                                                                          | Keys chosen in settings: Obsidian's secret storage, and the backend's own Docker volume (n8n's encrypted credential store plus one file only the container user can read). Keys from the start script: the backend's `.env`. Never in the vault, `data.json`, a command line or an n8n execution record.                                                                                                                                                                                                    |
| Connection code (backend address and password)                      | Only to your backend                                                                                                                                                                                   | The address: the plugin's `data.json` in the vault, so it syncs with the vault. The password: Obsidian's Keychain, which does not sync, so enter it once on every device. A password from an earlier version stays in `data.json` until Obsidian has started again and found it in the Keychain, and for as long as another device has no working Keychain or still saves it there with an earlier version. The backend listens on `127.0.0.1`, so another computer needs its own backend and its own code. |
| Bilibili, X and Douyin sign-in                                      | Only to your backend                                                                                                                                                                                   | The backend; the plugin does not keep it                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Light tier: transcript text, title and your summary key             | The plugin sends them to your summary model directly                                                                                                                                                   | Like transcript text: in the note, the plugin's `data/` folder and `history.json`; the key stays in secret storage                                                                                                                                                                                                                                                                                                                                                                                          |
| Read the screen (off by default): the video picture                 | Downloaded at 720p by your backend; agy on this computer sends it to Google Gemini under your own Antigravity account, or Codex sends it to OpenAI under your own ChatGPT account, whichever you chose | The chosen frames, as images next to the note; the downloaded video is deleted                                                                                                                                                                                                                                                                                                                                                                                                                              |

The plugin does not include client-side telemetry, analytics, advertising or a self-update mechanism, and sends nothing to the plugin author.

### What the plugin touches

**Notes in your vault.** The plugin lists the vault's Markdown files to find video notes: for the side panel's library, for the pending-video batch, to open the note behind a job, and to find the existing note before a result, capture or course import would create a duplicate. It reads frontmatter from Obsidian's metadata cache; when a note's frontmatter lacks the field it looks for (a video link, a source hash, an artifact ID), it reads the note text for that field. What it reads stays on your computer. It lists folders only when you pick an output folder, and changes a note only when you process it, then only its own blocks.

**Clipboard.** It writes to the clipboard only when you press a copy action: a note's video link, a transcript quote, a job's error or raw result. It reads the clipboard only when you press **Paste from clipboard** in first-run setup, to take the connection code.

**Local cache.** Processing results, evidence, learning progress, which note each captured video went into, and Bilibili cover addresses are kept as files under the plugin's `data/` folder (results and covers in `data/cache/`), not in `data.json` and not in the browser's local storage. **Clear all** in the cache settings removes cached results. If the list of captured videos is lost, or you open the vault on another device, capturing a video again still finds its note by the note's `link`.

**Local port for the browser extension.** Off until you turn on **Receive in the background**. Then, on desktop, the plugin listens on `127.0.0.1` (port 27183 by default, changeable) so the browser extension can hand it a video without bringing Obsidian forward. It accepts a request only with the pairing code shown under **Settings → Video Summary → Advanced**, refuses requests from web pages, and does nothing but what an `obsidian://video-summary` link does. Turn it off there.

**Network use.** Besides your backend, the plugin contacts your summary model's address for light-tier jobs (only when a job carries a transcript and the light tier is on), and video platforms directly for playlist import (`youtube.com`, `api.bilibili.com`), Bilibili covers (`api.bilibili.com`), short-link expansion, the Bilibili QR login (`passport.bilibili.com`; the resulting login goes only to your backend) and the YouTube or Bilibili player (on the desktop it loads only once you press play or a time; if you are signed in to that site in Obsidian's web viewer it plays with your account and counts in your watch history). **Site sign-ins** in the settings opens the site in the web viewer and looks only at whether a sign-in is there; those hosts see your IP address. **Report a problem** and **Suggest a feature** at the bottom of the settings open GitHub's issue form in your browser with the plugin version, Obsidian version and operating system filled in, and nothing from your vault. Covers load only over HTTPS from known platform media hosts. Markdown written by the model has its images, embeds and active HTML neutralised before it is shown or saved.

**Node and Electron access** (desktop only). `fs` and `path` list the files in the cookies folder and read their size and age, never their contents. `http` and `https` send one request to a short link and read only its `Location` header, and stream the summary model's reply for light-tier jobs. Electron's `shell.openPath` shows a folder in Finder or Explorer.

**Programs the plugin runs** (desktop only, and only for a backend on this computer). The backend check-up and the Backend settings run `docker info`, `docker ps` and `docker inspect` to show whether Docker and the backend container are running. **Start backend** opens OrbStack or Docker Desktop, then runs `docker start` on the container that owns the webhook's port, or `docker compose up -d --no-build --pull never` in the backend folder when no container exists yet. **Stop** runs `docker stop`; the start-with-the-computer switch runs `docker update --restart`. When you change the model or a key in settings, the plugin runs `docker exec -i … configure.mjs apply` with the values on standard input, then `docker restart`. **Install and start** and **Update backend** open Terminal on a script the plugin wrote; the script prints `docker compose pull && docker compose up -d` and runs it only after you press Return. Each program is run directly with a fixed argument list and no shell. The plugin never downloads, builds or updates the backend by itself: downloading and updating happen in that Terminal window, on your confirmation.

**Files outside the vault.** **Install and start** writes the backend folder (by default `~/video-summary-backend`): `compose.yaml`, `.env` with a random token and the port, `install-backend.command`, and empty `uploads` and `cookies` folders; an existing `.env` keeps every line it has. A local-media input is sent to the backend as a file name; the bundled backend reads only files placed directly in its `uploads/` folder, and the Reader plays only files inside the vault. Evidence, learning progress, reproducibility records and course manifests are kept under the plugin's `data/` folder, and the last 50 results, transcripts included, in `history.json` beside it; back them up if you want them to survive a reinstall, and remove both before sharing a vault. The webhook secret is stored unencrypted in the plugin's `data.json`; rotate it if that file is exposed.

</details>

<details>
<summary><b>Install by hand and verify a release</b></summary>

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) into `<your-vault>/.obsidian/plugins/video-summary/`. Restart Obsidian and enable **Video Summary** in **Settings → Community plugins**. To verify a download:

```bash
gh attestation verify main.js --repo Rexxall/obsidian-video-summary
```

Desktop only; Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> or newer. The generated `.base` library views need Obsidian 1.9.10 with the Bases core plugin. <!-- docs-sync: ok -->

The backend has its own release, `backend-v<version>`, linked from the plugin release under **Other downloads** (`video-summary-backend-<version>.zip`, with a `SHA256SUMS`). It needs Docker Desktop or OrbStack; on Linux run `./vs-backend.sh`. It listens only on `127.0.0.1` and checks the connection code's token on every request. Full guide: [English](docs/INSTALL.en.md), [中文](INSTALL.md), [日本語](docs/INSTALL.ja.md); security notes: [backend/SECURITY.md](backend/SECURITY.md).

To build from source, see [CONTRIBUTING.md](.github/CONTRIBUTING.md).

</details>

<details>
<summary><b>Browser extension</b></summary>

`browser-extension/` contains **Video Summary Capture**, a Chromium extension ([Chrome Web Store](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn)) that sends the video you are watching, with its timestamp, to Obsidian or to the same backend. It can also scan a page for video links, keep a queue and copy timestamped Markdown links. See [browser-extension/README.md](browser-extension/README.md).

</details>

Issues: [github.com/Rexxall/obsidian-video-summary/issues](https://github.com/Rexxall/obsidian-video-summary/issues). Changes in each version: [CHANGELOG.md](CHANGELOG.md). MIT licence, see [LICENSE](LICENSE).
