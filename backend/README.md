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

`mode` is `summary` or `transcript-only`. Instead of `link`, send `provided_transcript` (text),
`local_file` (a file name in `uploads/`) or `output` (a finished note to reprocess). When `link`
is sent it must be a non-empty string.

**Success:** HTTP 200 and a JSON array; the plugin merges its objects. The fields you usually want
are `summary`, `note`, `note_title`, `video_transcript`, `video_segments`, `video_title`,
`video_author`, `platform` and `link` (the link you sent, in its canonical form; for a short link,
the short link). A step that failed (no speech key, a model error, the video details) still
answers 200, with an `error` field in one of the objects. If that error is a sign-in wall, the
object also has `error_code: "needs_cookies"` and `error_platform`. In `transcript-only` answers
some objects also carry the request's own fields; for a short link they include
`resolved_video_url` and `resolved_video_url_token` (the page the short link led to). Those
request fields are not a stable interface.

**Refused:** HTTP 400 or 422 and one object with `ok: false`, a `code` and the reason in `error`:

```json
{
  "ok": false,
  "code": "unsupported_link",
  "error": "Video URL hostname is not allowed: example.com",
  "host": "example.com"
}
```

| `code`              | Status | Meaning                                                                                                                                                                                     |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing_input`     | 400    | No `link`, `provided_transcript`, `local_file` or `output`.                                                                                                                                 |
| `invalid_link`      | 400    | `link` is blank or not a string, not an `https://` address, or has a user name, a port or control characters.                                                                               |
| `unsupported_link`  | 422    | Not a supported site (`host` says which), not one video or post on it (`platform` is set), or a short link that leads to another site.                                                      |
| `short_link_failed` | 422    | A short link (b23.tv, v.douyin.com, xhslink…) did not lead to a video page.                                                                                                                 |
| `needs_cookies`     | 422    | The site wants a signed-in viewer, `cookies/` has none for `platform`, and nothing else came back. When a summary or transcript did come back, the answer is the 200 array described above. |

**Which addresses the backend opens.** A short link is opened by the backend itself before the
check: only short-link hosts are requested, at most 5 redirects (301, 302, 303, 307 and 308), each
to one of the supported sites over HTTPS, and each connection goes to a public address that is
checked when the socket opens. The page it lands on must be on the same site as the short link. The backend's other own
requests (Bilibili video details, TikTok captions, WeChat articles and their videos) follow the
same address rules, each limited to its own site. The downloads themselves are
made by yt-dlp and ffmpeg, which follow the sites' redirects and CDNs on their own; the backend
does not limit where they connect.
