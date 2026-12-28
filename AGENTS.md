# AGENTS.md

Constraints for anyone changing this repository, coding agents included. Setup, pull request rules and the release flow are in [CONTRIBUTING.md](.github/CONTRIBUTING.md); backend safety is in [backend/SECURITY.md](backend/SECURITY.md). This page lists what the code does not tell you on its own.

## A change is done when

The CI steps, in order, all exit 0 (Node 20):

```bash
npm test                                  # also checks the extension vendor files and the two generated style blocks
node tools/docs-sync.mjs --check
npm run lint                              # eslint and stylelint, no warnings allowed
npm run format                            # prettier --check over the whole repository, Markdown included
node tools/upgrade-workflow-v3.mjs --check
npm run build
git diff --exit-code -- main.js
```

`npm test` reads the committed `main.js` (the three `*.test.mjs` files at the repository root). After changing TypeScript, run `npm run build` first and commit the rebuilt `main.js` with the source.

## Generated files: change the source, rerun the generator

| Output                                                             | Source                                                                                    | Regenerate                                                       |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `main.js` (committed)                                              | the TypeScript                                                                            | `npm run build`                                                  |
| `browser-extension/vendor/`                                        | `shared/`                                                                                 | `node tools/sync-extension-shared.mjs`                           |
| `backend/workflows/*.json`                                         | `tools/upgrade-workflow-v3.mjs` and the modules it imports, applied to the committed JSON | `node tools/upgrade-workflow-v3.mjs`                             |
| rex-ai-kit block in `styles.css`                                   | `src/vendor/rex-ai-kit/rex-ai-kit.css`                                                    | `node tools/sync-ai-kit-style.mjs`                               |
| notebook style block in `styles.css`                               | `styles/notebook/*.css`                                                                   | `node tools/build-notebook-style.mjs`                            |
| `src/core/PromptDefaultsShipped.ts`                                | the editable defaults in `src/core/EditablePrompts.ts`                                    | `node tools/record-prompt-defaults.mjs`, after a default changes |
| README text between `<!-- DOCS-SYNC:START … -->` and `END` markers | `manifest.json`                                                                           | `node tools/docs-sync.mjs`                                       |

Do not edit these at all: `src/vendor/rex-ai-kit/` (copied from the upstream rex-ai-kit package), and `styles/ap-signature.css` with its copy in `styles.css`, which match the same file in other plugins byte for byte.

A workflow change also explains the migration for people who imported an older workflow into their own n8n (CONTRIBUTING.md).

## Versions and releases

The maintainer releases. Do not run `npm version`: it also rewrites `manifest.json`, `versions.json` and the image tag in `backend/compose.yaml`. Do not change `browser-extension/manifest.json`'s version, add a version section to `CHANGELOG.md`, create a tag or push. Pushing a tag publishes the plugin, the backend image and the extension.

## User data

- The backend listens on `127.0.0.1` only. The plugin calls the network only for the hosts the README lists (light-tier model, playlist import, covers, short links, Bilibili login, the embedded player). A new host, program or file outside the vault must be added to the README's _Safety, privacy and what the plugin touches_ section; `tests/community-requirements.test.mjs` checks the disclosure.
- Model and speech-to-text keys live in Obsidian's secret storage and the backend's own volume. Never put a key in `data.json`, the vault, a command line, a log or an n8n execution record.
- The plugin changes a note only when the user processes it, and then only the blocks it manages. When a block's markers are missing or broken, the write stops instead of touching the user's text (see `src/core/ClaimLab.ts`).
- The background port for the browser extension is off by default, accepts only requests carrying the pairing code and refuses web pages. Do not widen it.
- No telemetry. **Report a problem** only opens GitHub's issue form in the browser, filled in with the plugin, Obsidian and OS versions.
- No vault data, cookies, credentials, transcripts or absolute home paths in code, tests, fixtures or screenshots.

## Startup and responsiveness

- `onload` stays under 50 ms on a vault with a year of data (CONTRIBUTING.md). Reading many files, network calls and rendering wait for `workspace.onLayoutReady` or first use.
- Handlers for `active-leaf-change`, metadata cache and vault events stay small. On a note switch the side panel redraws only the current-note card (`src/views/VideoSummaryView.ts`), never the library list. Keep video notes in `src/core/NoteIndex.ts`, updated by events, instead of scanning the vault.
- Timers start only when there is something to watch, such as a running job or a job waiting for a model, and stop afterwards. The backend check runs at most every five minutes, only while the window is visible. Register timers and events with `registerInterval` and `registerEvent`.
- An input that submits on Enter checks `event.isComposing` first, as `src/views/panels/ActionBar.ts` does.

## Interface

- Interface colours, radii and spacing come from Obsidian's CSS variables. The notebook style is opt-in and gated behind `body.vs-notebook-style`.
- Respect `prefers-reduced-motion: reduce` for every animation.
- Nothing opens a modal or a new tab on startup or after an update. Setup lives in the settings and the side panel's empty states.
- The manifest description must not contain the word "Obsidian".

## Language

- User-facing strings go through `tr(zh, en, ja?)` from `src/utils/i18n.ts`: Chinese first, then English, then an optional Japanese that falls back to English.
- Docs come in three languages: `README.md`, `README.zh-CN.md`, `README.ja.md`, and the install guides `docs/INSTALL.en.md`, `INSTALL.md` (Chinese), `docs/INSTALL.ja.md`. Change them together.
