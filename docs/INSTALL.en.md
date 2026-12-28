# Installation

[中文](../INSTALL.md) · [日本語](INSTALL.ja.md)

Follow the pictures. ①②③ in the text are the numbers in the picture.

| What you want to summarize                                                     | Steps       | Time                                                  |
| ------------------------------------------------------------------------------ | ----------- | ----------------------------------------------------- |
| YouTube and Bilibili videos with captions, or a transcript you have            | 1 to 5      | About 5 minutes with a key in hand                    |
| Videos without captions, local audio and video, TikTok, X, Douyin, Xiaohongshu | then 6 to 8 | About 10 minutes more; longer if Docker is new to you |

## Step 1: Install the plugin

In Obsidian's settings, open ① **Community plugins**. If Restricted mode is on, turn it off. Then press ② **Browse**.

<img src="tutorial/1-browse-en.webp" width="800" alt="The Community plugins page: 1 Community plugins, 2 Browse">

① Search for **Video Summary**, ② choose the one by rexxall, ③ press **Install**, then **Enable** in the same place.

<img src="tutorial/2-install-en.webp" width="840" alt="The plugin browser: 1 search, 2 select Video Summary, 3 Install">

To see a finished note first, open the command palette (⌘P, or Ctrl+P on Windows) and run **Open the example note**. It needs no key.

## Step 2: Choose a model and add its key

A language model writes the summary, so you need a key from a model provider. The picture shows DeepSeek, which is cheap (eight summaries cost us about CNY 0.4 in total, October 2026) but needs a small top-up before first use. To try it for free, choose Gemini, which has a free tier.

Open **Settings → Video Summary**. Under Model, ① choose the provider, ② press **Get a key**, sign in on its site, create a key and copy it, then ③ come back and press **Link...**.

<img src="tutorial/3-model-en.webp" width="711" alt="Model settings: 1 Provider, 2 Get a key, 3 Link">

If a list of keys opens first, press **Add secret...**. Then ① name the key, ② paste it, ③ press **Save**. The key goes into Obsidian's Keychain, never into your notes.

<img src="tutorial/4-key-en.webp" width="608" alt="Add secret: 1 name, 2 paste the key, 3 Save">

Press **Check**. **Key works** means you are done. **Key rejected** usually means part of the key was not copied; press **Change**, then **Add secret...**, and save it again.

<img src="tutorial/5-check-en.webp" width="711" alt="The key is selected; press Check">

If Claude Code or Codex is already signed in on this computer, choose it as the provider and skip the key. The backend in steps 6 to 8 cannot use them and still needs a key.

## Step 3: Add the browser extension

In Chrome, Edge or Brave, open [Video Summary Capture in the Chrome Web Store](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn) and press **Add to Chrome**.

<details>
<summary>If the store does not open</summary>

Download `video-summary-capture-<version>.zip` under **Other downloads** in the [latest release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) and unzip it. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose the unzipped folder.

</details>

## Step 4: Press ⌘⇧S on a video

Open a YouTube or Bilibili video with captions in the language being spoken (translated captions do not count) and press **⌘⇧S** (Ctrl+Shift+S on Windows and Linux).

The first time, the extension opens its settings. Type your vault's name in **Vault** and press Enter. The video is then sent automatically; there is no need to press the shortcut again. The name is at the bottom left of Obsidian and has to match exactly. If the settings do not open, click the extension's icon in the toolbar.

<img src="tutorial/6-vault-en.webp" width="380" alt="Extension settings: enter the vault name">

From then on the shortcut sends the video at once. You can also click the extension's icon and press **Summarize in Obsidian**.

<img src="tutorial/7-send-en.webp" width="380" alt="The extension: press Summarize in Obsidian">

For Bilibili's AI captions, sign in to bilibili.com in this browser first.

## Step 5: Read the note

The note opens by itself and fills in as it is written. Click a red timestamp to play the video from that point.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/note-dark.webp">
  <img src="../assets/readme/note-light.webp" width="100%" alt="A finished note: title, frames from the video, summary and a diagram.">
</picture>

<sub>Shown in my own theme.</sub>

If you already have a transcript, you do not need the extension: run **Open the Video Summary side panel** from the command palette, paste the text or drop an `.srt`, `.vtt` or `.txt` file into the input, and press **Start**.

**For videos with captions, you are done.**

## Step 6: Install Docker

The backend is a small service on your own computer. It runs in Docker, downloads the audio of videos without captions, and sends it to SiliconFlow to be transcribed, so step 7 needs a SiliconFlow key as well.

Install [OrbStack](https://orbstack.dev) (Mac, lighter) or [Docker Desktop](https://www.docker.com/products/docker-desktop/), open it, and wait until it says it is running.

On Windows and Linux, continue with the [start script](#with-the-start-script-windows-linux-or-by-choice). Step 7 has been tested on macOS only.

## Step 7: Install the backend

Back in **Settings → Video Summary**, ① press **Link...** next to **Speech-to-text key**, choose **Add secret...** in the list, and save a [SiliconFlow key](https://cloud.siliconflow.cn/account/ak) the way you did in step 2. The site is in Chinese. Its speech model is free, but requests fail while the balance is zero, so add CNY 1 or 2 first. ② Press **Install and start**.

<img src="tutorial/8-backend-en.webp" width="726" alt="Backend settings: 1 Speech-to-text key, 2 Install and start">

A Terminal window opens and shows the command it will run. **Press Return once** to start the download, about 550 MB, usually 1 to 5 minutes.

<img src="tutorial/9-return-en.webp" width="760" alt="Terminal waiting for Return">

Then go back to Obsidian. Set-up, check and trial run finish by themselves; if one fails, the page says what to change.

<img src="tutorial/10-progress-en.webp" width="679" alt="Install progress: download, set-up and check done, trial running">

If you watch Bilibili, also press **Scan to log in** and scan the code with its phone app, so its own subtitles are used.

## Step 8: Paste a link

Run **Open the Video Summary side panel** from the command palette, ① paste the link of a video without captions, ② press **Start**. Download and transcription run automatically.

<img src="tutorial/11-start-en.webp" width="406" alt="Side panel: 1 paste a link, 2 Start">

## Changing things later

The same settings page has the model, the keys, **Start with the computer**, and the **Check**, **Stop** and, when the plugin is newer than the backend, **Update backend** buttons. Update opens Terminal the same way. For start-up at login, also set OrbStack or Docker Desktop to open at login. A changed model or key reaches the backend in about half a minute.

The plugin never downloads or updates anything by itself. It hands keys to the backend with `docker exec` on standard input, so they appear in no command line, HTTP request or n8n execution record; the backend keeps them in its own Docker volume. Other backends, the port, the backend folder (by default `~/video-summary-backend`) and a mirror for the image are under **Advanced**.

## With the start script (Windows, Linux, or by choice)

A backend installed this way is adopted by the plugin as it is; its connection code keeps working.
On macOS and Linux the connection-code steps are under **Settings → Video Summary → Advanced**;
on Windows they are under **Connection**.

### 1. Plugin and Docker

- **Plugin:** in Obsidian, **Settings → Community plugins → Browse**, search for **Video Summary**,
  install and enable it. If it is not listed yet, copy `main.js`, `manifest.json` and `styles.css`
  from the [latest release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) into
  `<vault>/.obsidian/plugins/video-summary/`.
- **Docker:** install [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows,
  macOS) or [OrbStack](https://orbstack.dev) (macOS) and start it.
- **Keys:** one for an OpenAI-compatible chat model (the script's default is DeepSeek,
  `deepseek-flash`), and, for videos without subtitles and local files, a
  [SiliconFlow](https://cloud.siliconflow.cn/account/ak) key for speech-to-text (its SenseVoice
  model is free, but refused while the balance is zero).

### 2. Download the backend and start it

Open the [latest release](https://github.com/Rexxall/obsidian-video-summary/releases/latest), download
`video-summary-backend-<version>.zip` under **Other downloads** (it lives in its own release,
`backend-v<version>`) and unzip it
somewhere permanent, outside your vault. Then on macOS double-click `start-mac.command`. The first time macOS says it cannot verify the file:
click Done, open System Settings → Privacy & Security, within an hour click Open under Security, then Open
Anyway, and enter your login password
([Apple’s guide](https://support.apple.com/guide/mac-help/mh40616/mac)). After that it opens
with a double-click. On Windows double-click `start-windows.cmd`; on Linux run `./vs-backend.sh`.

The first start asks for the two keys. Nothing is shown while you paste; press Enter, or press
Enter alone to skip one for now.

<img src="screenshots/install-1-keys.png" width="720" alt="The start script asking for the model key and the speech-to-text key">

The script then downloads the backend image and starts it. It ends with a **connection code** and
copies it to the clipboard. The code is the backend's password; keep it private.
`./vs-backend.sh code` shows it again.

<img src="screenshots/install-2-code.png" width="720" alt="The start script says the backend is ready and shows the connection code (hidden here)">

### 3. Paste the code, check, trial run

In Obsidian, open **Settings → Video Summary → Advanced → First-run setup** (on Windows it sits
under **Connection**): paste the code, run the
**Full check**, then the **Trial run**. Each failing check says what to change. Bilibili login is
optional; after it, Bilibili videos use their own subtitles instead of speech-to-text.

<img src="screenshots/install-3-check-en.png" width="720" alt="First-run setup: connection code pasted and every check passed">

<img src="screenshots/install-4-trial-en.png" width="720" alt="The trial run worked">

### 4. Summarize a video

Paste a video link into the input in the side panel and press **Start**. The note opens with a
summary and key points, then sections and the timestamped transcript.

<img src="screenshots/install-5-note-en.jpg" width="860" alt="The first video note: summary, key points and sections">

## Everyday commands

`./vs-backend.sh` (Windows: `.\vs-backend.ps1`) followed by nothing (start, and apply `.env`
changes), `check`, `code`, `keys`, `logs`, `stop` or `update` (download this version's image
again, or rebuild it). To upgrade, unzip a newer backend package over the old folder (`.env` stays)
and run `update`.

To use another model, edit `VS_CHAT_BASE_URL`, `VS_CHAT_MODEL` and `VS_CHAT_API_KEY` in `.env` and
run the start script again. The table in the [Chinese guide](../INSTALL.md#换模型) lists tested
settings.

## Troubleshooting

Start with the full check: open **Settings → Video Summary → Connection** (press **Manage** if it
is folded) and press **Check** under **Backend**. It calls the model and speech-to-text once and
names the setting to fix. **Full check** in **First-run setup** (under **Advanced**; on Windows
under **Connection**) runs the same check. Common cases: Docker not
running (open it, rerun the script); the image download is slow or blocked (the script builds the
image locally instead, about 10 minutes; in mainland China set `VS_MIRROR=cn` in `.env` to build
with local mirrors right away); port 5678 taken (the script picks the next free port, the code
already has it); "not ready" right after start (wait a minute); key rejected (enter it again in
**API key** under **Model**, or in **Speech-to-text key**; for a backend installed with the start
script, run `./vs-backend.sh keys`); YouTube blocked on your network (set `VS_HTTP_PROXY`). The
backend listens only on `127.0.0.1`; see [backend/SECURITY.md](../backend/SECURITY.md) before exposing it anywhere else.

To see which step failed, open the address in the connection code (by default
<http://127.0.0.1:5678>) in a browser; the first visit creates an n8n account that stays on your
computer. Open **Executions**, then the latest run. A model or key problem still shows Success,
because the error is handed back to the plugin: open **AI: Write Note** and read its output.

<img src="screenshots/n8n-workflow.jpg" width="860" alt="The Video Summary workflow in n8n, one lane per kind of request">
