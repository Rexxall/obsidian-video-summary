---
name: video-summary
description: Turn video links, recordings or transcripts into Obsidian notes. Use when asked to capture a video, extract captions, summarize a recording, or review learning cards from saved videos.
---

# Video Summary

Capture a source or process it into a Markdown note with a summary and transcript. To save a link without starting a processing job, use the capture link below.

## Before you start

Use a running Obsidian desktop app with the 1.12.7+ installer. Enable **Settings → General → Command line interface** and install and enable Video Summary in the target vault.

Run `obsidian commands filter=video-summary` first. Look for the full command ID in the output. A CLI error can still return exit code 0. With multiple vaults, put `vault="Workshop"` immediately after `obsidian` in each call, substituting the intended vault.

For a note command, open the exact file first, for example `obsidian open path="Examples/Talk.md"`. The quick, full-text and info commands check the configured backend. Use `test-connection` to check it before sending content.

## Commands

| CLI command                                                 | Open first                                        | What happens                                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `obsidian command id=video-summary:read-screen`             | Markdown note with a recognized video URL         | Queues visual reading and writes the resulting screen observations into this note.                       |
| `obsidian command id=video-summary:quick`                   | Source note                                       | Sends the link, supplied transcript or recording reference for a summary and writes the result directly. |
| `obsidian command id=video-summary:full-text`               | Nonempty Markdown note                            | Sends the whole editor text as the transcript and writes the result directly.                            |
| `obsidian command id=video-summary:transcript-quick`        | Source note                                       | Runs transcript-only processing directly.                                                                |
| `obsidian command id=video-summary:info-update`             | Source note                                       | Fetches video information and updates note properties directly.                                          |
| `obsidian command id=video-summary:info-update-rename`      | Source note                                       | Updates properties and requests a filename change using the video title.                                 |
| `obsidian command id=video-summary:collect-note-links`      | Markdown note containing video links              | Fills the sidebar input for review before batch processing.                                              |
| `obsidian command id=video-summary:view`                    | Any view                                          | Opens the Video Summary sidebar.                                                                         |
| `obsidian command id=video-summary:batch`                   | Any view                                          | Opens the batch processing dialog.                                                                       |
| `obsidian command id=video-summary:reprocess`               | Markdown note to process again                    | Opens the note and its processing dialog. Choose the mode and options there.                             |
| `obsidian command id=video-summary:process-all-pending`     | Any view                                          | Finds pending and errored video notes across the vault and asks for batch confirmation.                  |
| `obsidian command id=video-summary:test-connection`         | Any view                                          | Probes the configured backend and reports the result.                                                    |
| `obsidian command id=video-summary:memory-search`           | Any view                                          | Opens the video memory search dialog.                                                                    |
| `obsidian command id=video-summary:claim-lab`               | Any view                                          | Opens the multi-video claim lab dialog.                                                                  |
| `obsidian command id=video-summary:learning-review`         | Processed note with saved questions or flashcards | Opens the review dialog.                                                                                 |
| `obsidian command id=video-summary:reconnect-record`        | Markdown note with a reconnectable record         | Opens a picker to associate the selected record with this note.                                          |
| `obsidian command id=video-summary:learning-review-due`     | Any view                                          | Opens review when saved cards are due.                                                                   |
| `obsidian command id=video-summary:reprocess-from-artifact` | Markdown note with a saved reproducibility record | Queues a run using saved inputs. Write preview follows job settings.                                     |
| `obsidian command id=video-summary:generate-base`           | Any view                                          | Creates or safely refreshes the library Bases file directly.                                             |
| `obsidian command id=video-summary:mark-excluded`           | Markdown note to exclude                          | Immediately writes the excluded status.                                                                  |

## Links

A capture-only link opens the new or existing note. Supply an encoded `url` (alias `link`) or `local_file` (alias `localFile`). For example, `obsidian://video-summary?url=https%3A%2F%2Fexample.org%2Ftalk&title=Workshop&folder=Clips` saves a source without dispatching it.

Optional parameters are `title`, vault-relative `folder`, `captured_at` and `transcript`. With matching URL and transcript, page metadata can include `author`, `duration`, `cover` and `frames` (a JSON array of validated storyboard frames). Use `process=1` for immediate processing of a supported video URL. Obsidian reserves `action` for the handler name. The optional `mode` is `summary`, `transcript-only` or `info-only`. Generic URLs and local media paths can be captured. For backend processing of a recording, stage the authorized file in the backend’s `uploads/` and supply its filename in a note.

## Files and formats

An agent can create a new Markdown input note, open it and invoke `quick`. This example uses the default transcript field:

```markdown
---
video_summary: true
source_type: article
provided_transcript: |
  [00:00] The workshop opens with a sketch.
  [00:14] The group compares two designs.
---
```

For a video use `source_type: video` with a supported `link`; for an uploaded recording use e.g. `local_file: workshop.mp4`. The plugin can write `video_title`, `summary`, `video_summary_status`, a configurable `status` mirror and a transcript section delimited by `<!-- video-summary-transcript:start -->` and `<!-- video-summary-transcript:end -->`. Processing can consume the supplied transcript field.

`Video Summary Library.base` in the configured library folder is a generated YAML view over notes with `video_summary: true` and `source_type: video`. Change the source notes to change what appears in the library. In a claim lab, saving a comparison creates or updates a Markdown note under `知识实验室/` with a region between `<!-- video-summary-claim-lab:start -->` and `<!-- video-summary-claim-lab:end -->`. Leave saved artifact and reproducibility JSON to the plugin so replay remains linked to the right note. A reproducibility manifest can be identified by `"kind": "video-summary-reprocess"`; it contains an `artifact_id`, source and transcript hashes, and the saved transcript in `raw.transcript`.

## Safety

Confirm the target note or batch, backend and intended write before processing. Quick and full-text actions can rewrite note content, automatic renaming can change its path, and network/model requests can incur costs. Preserve an original transcript needed elsewhere. Keep API keys, cookies and plugin `data.json` out of agent reads and writes. Never delete user notes as cleanup.

## Check it worked

For a capture-only link, open the saved note, match its `link` and check for `video_summary_status: inbox`. For processing, wait for the job or progress notice, then read the resulting note at its current path. Check `video_summary_status`, the generated summary or timestamped transcript, and the source identity. For `generate-base`, open `Video Summary Library.base` and check that the intended video note appears.
