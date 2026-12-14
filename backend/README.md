# Video Summary backend

Start: macOS `start-mac.command` (the first time, allow it in System Settings → Privacy & Security → Open Anyway), Windows `start-windows.cmd`, Linux
`./vs-backend.sh`. The full guide, in Chinese with English and Japanese summaries, is
[INSTALL.md](https://github.com/Rexxall/obsidian-video-summary/blob/main/INSTALL.md).

| File                            | Purpose                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------- |
| `.env` (created on first start) | keys, model names, port; edit, then run the start script again                  |
| `uploads/`                      | put local audio, video, images and PDFs here                                    |
| `cookies/`                      | site login cookies (filled by the plugin's scan login or the browser extension) |
| `workflows/`                    | the two n8n workflows, imported automatically                                   |
| `init/`                         | first-start configuration that runs inside the container                        |

## Calling the webhook directly

`POST http://127.0.0.1:5678/webhook/obsidian-video-summary` (use your `VS_PORT`), with the header
`X-Video-Summary-Token: <VS_WEBHOOK_TOKEN from .env>` and a JSON body:

```json
{
  "name": "My note",
  "metadata": { "link": "https://youtu.be/…", "mode": "summary", "language": "en" }
}
```

`mode` is `summary` or `transcript-only`. Instead of `link`, send `provided_transcript` (text) or
`local_file` (a file name in `uploads/`).

**Success:** HTTP 200 and a JSON array; the plugin merges its objects. The fields you usually want
are `summary`, `note`, `note_title`, `video_transcript`, `video_segments`, `video_title`,
`video_author` and `platform`. A step that failed later on (no speech key, a model error) still
answers 200, with an `error` field.

**Refused:** HTTP 400 or 422 and one object with `ok: false`, a `code` and the reason in `error`:

```json
{
  "ok": false,
  "code": "unsupported_link",
  "error": "Video URL hostname is not allowed: example.com",
  "host": "example.com"
}
```

| `code`              | Status | Meaning                                                                                       |
| ------------------- | ------ | --------------------------------------------------------------------------------------------- |
| `invalid_link`      | 400    | Not an `https://` address, or has a user name, a port or control characters.                  |
| `unsupported_link`  | 422    | Not a supported site (`host` says which), or not one video or post on it (`platform` is set). |
| `short_link_failed` | 422    | A short link (b23.tv, v.douyin.com, xhslink…) did not lead to a video page.                   |
| `needs_cookies`     | 422    | The site wants a signed-in viewer and `cookies/` has none for `platform`.                     |

Short links are opened by the backend before the check: at most 5 redirects, each to one of the
supported sites on a public address. Other addresses are never requested.
