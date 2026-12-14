# Installation

[中文（完整版）](../INSTALL.md) · [日本語](INSTALL.ja.md)

Video Summary has two parts: the Obsidian plugin, and a backend that runs on your own computer in
Docker and fetches subtitles or audio, transcribes, and asks a model for the summary. A start script
sets the backend up; no coding is needed.

Captioned YouTube and Bilibili videos and pasted transcripts need no backend: one summary model
and the browser extension are enough, see [path A in the README](../README.md#a-no-backend).

**How long:** about 10 minutes with Docker running and a key in hand; the backend image is about
550 MB and usually downloads in 1–5 minutes. Starting from nothing (installing Docker, signing up
with a model provider and paying), allow 30–60 minutes. If the image cannot be downloaded and is
built locally instead, add about 10 minutes.

## On macOS: set it up from the settings page

Tested on macOS only. On Windows and Linux use the start script below.

1. Install the plugin and [OrbStack](https://orbstack.dev) or
   [Docker Desktop](https://www.docker.com/products/docker-desktop/), and open Docker. If it is
   missing or not running, the settings page says so and links to the downloads.
2. Open **Settings → Video Summary → Connection** (press **Manage** if it is folded). Under
   **Model**, choose a **Provider**: a new install preselects Anthropic, or the first of Anthropic,
   OpenAI, Gemini and DeepSeek whose key is already in the Keychain. For a low bill, choose DeepSeek
   (what it cost us: [README](../README.md#a-no-backend)). The backend runs in Docker and cannot use
   Claude Code or Codex on this computer, so pick a provider. Add its **API key**, then the
   **Speech-to-text key** from [SiliconFlow](https://cloud.siliconflow.cn/account/ak) (China site),
   used only for videos without captions and for local audio and video; its free model is refused
   while the balance is zero, so top up a small amount once, or leave the key empty for now. Keys
   are kept in Obsidian's secret storage (Obsidian 1.11.4 or newer), not in the vault and not in
   `data.json`.
3. Press **Install and start**. The plugin writes the backend folder (`~/video-summary-backend`:
   `compose.yaml`, `.env` with a random token, `uploads`, `cookies`) and remembers the address and
   token itself, so there is no connection code to copy. It then opens a Terminal window that
   shows the command it will run, `docker compose pull && docker compose up -d`, and **waits for
   you to press Return** before downloading the backend image (about 550 MB). Obsidian does not
   let a plugin download or update the programs it depends on, so this one step is yours to
   confirm. The plugin never downloads or updates anything by itself.
4. Go back to Obsidian. The page carries on alone: it hands the model and keys to the backend,
   runs the full check and a trial run on a short sample, along one progress line. Then paste a
   link into the side panel and press **Start**.

Afterwards, the same page has the model, the keys, Bilibili login, **Start with the computer**,
and the **Check**, **Stop** and, when the plugin is newer than the backend, **Update backend**
buttons. Update opens Terminal the same way. Changing the model or a key there reaches the backend
in about half a minute; `.env` is not involved. The plugin hands keys to the backend with
`docker exec` on standard input, so they appear in no command line, HTTP request or n8n execution
record; the backend keeps them in its own Docker volume. Other backends, the port, the backend
folder and a mirror for the image are under **Advanced**.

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
