# Changelog

All notable changes to this project are documented here.

## 2.20.0

- Fixed: sending a video to Obsidian a second time could write the new summary over the note you already had. The second one now goes into a copy, and the finished note stays as it is.
- Pressing a time moves the video already open beside the note. The video no longer loads again each time.
- The side panel changes only what is new while it is in use: a playing video, what you typed and the place you scrolled to stay as they are.
- On the computer, a video beside the note plays with your account if you are signed in to YouTube or Bilibili in Obsidian's web viewer, and counts in your watch history. Bilibili then also plays in higher quality than a guest gets. New under **Site sign-ins** in the settings: sign in there once. The plugin looks only at whether a sign-in is there; it does not keep or send it.
- Videos whose owner does not allow them on other sites now play beside the note too. One that still cannot play shows a button that opens it in the browser.
- The player's controls show only while the pointer is on the picture, and the picture follows smoothly when you change the panel's width.
- A video captured before you chose a summary model shows its transcript in the note right away, with a button to choose one.
- Fixed: changing the backend or the language while a video was being processed could affect that job.
- Fixed: a Knowledge Lab run that failed did not show why.

## 2.19.1

- Fixed: when the plugin read the screen, a frame under about 32 KB could be saved broken, and its file could carry stray data from the app's memory, such as text from a note. Frames are now saved exactly as they were taken. To replace a broken one, run **Read the screen into the current note** on it again.
- Fixed: a note could fail when the AI's reply was missing one opening quote.
- The title of a screen block no longer repeats the time.
- The install guide has a picture for every step.

## 2.19.0

- A result opens with its video on top and two pages below: the points and the transcript. Press a point or a line to play from there; both follow the video. Copying data, study cards and the run's log are in the ··· menu, and the evidence and attention scores are gone. A result not yet written to a note also shows its text, drawn the way the note will look.
- Fixed: pictures in YouTube notes were small and soft. They now use the largest size YouTube has, usually 1280 × 720. They no longer carry a guessed time or a guess at what they show, and no longer sit in a section they may not belong to.
- Fixed: Chinese and Japanese notes could come out with half-width commas and colons.
- Ithaca notebook look: photos fill one row in their full 16:9 shape instead of wrapping beside the stamps.
- Recommended models are up to date: Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol. When a service lists a newer version of a recommended model, that one is recommended instead. A model you already chose stays as it is. New installs start with Claude Sonnet 5.6.
- Read the screen can use Codex as well as agy, or Codex only when agy fails. Codex notices more on screen and takes longer.
- Fixed: agy could not watch videos over about 50 MB; it now gets a small copy.
- Fixed: Bilibili videos that failed to download with error 567.
- Options in the side panel are tidier: every control sits on the same right edge, and the transcript, file name and episode range are folded into one row that says what is filled in.
- An open video keeps playing while other jobs and notes change.
- Fixed: opening a result from a Bilibili video no longer starts playing it.
- The Library no longer marks finished notes; only failed, pending and running ones carry a status.
- New notes no longer carry five properties only the plugin used (`video_source_identity`, `video_source_hash`, `video_expected_artifact_id`, `video_capture_action`, `video_captured_at`). The plugin keeps track of which note a video is in by itself, and falls back to the note's link. Notes you already have are not changed.
- Running a video again keeps the name you gave its note. Only a name the plugin made follows the video's title; **Update video info and rename** still renames any note.
- Fixed: themes that outline every button no longer draw rings around tabs, icons, filters, status labels and the Options row.
- The backend's auth secret moves from `data.json`, which syncs with your vault, to Obsidian's Keychain, which stays on the device. The copy in `data.json` goes away once a restart shows the Keychain kept it. On a second device, paste the connection code or enter the secret once.
- Fixed: the auth secret could be sent to a different server while its address was being edited. An address that is not complete is no longer saved.
- Fixed: settings changed on another device could be undone by the next save on this one.
- Fixed: a video frame could replace another note's picture with the same file name.
- Fixed: **New note** on an earlier result updated the note the video already had instead of making a new one.
- Fixed: some video titles could break the properties of a new note.
- Fixed: job history could be lost if its own file could not be written.
- Fixed: other plugins' styles could push the knob of a settings toggle out of its track.

## 2.18.1

- Fixed: hand-written text in a course index is kept when its end marker is missing.
- Fixed: a result is no longer written into a note whose link or transcript changed while it was being processed; it waits in the side panel instead.
- Fixed: capturing a video again keeps the transcript you corrected.
- Fixed: "Update video info" changes only the title, author, length, cover and platform, and keeps the summary and transcript.
- Fixed: review dates are written only into the note that owns the video.
- Fixed: a model error, such as a wrong API key, now shows as a failure and is not cached.
- Fixed: preview before writing now also covers batch processing, the commands and the video dialog.
- Fixed: deleting or clearing cached results really removes them, or says so when it cannot.
- Changed: answers to flashcards and self-test questions are folded until you open them, and their evidence links to the moment in the video.
- Errors from Claude Code, Codex and Antigravity (agy) no longer show keys or passwords that the program printed.

## 2.18.0

- **A link the backend turns down says why and what to do,** in Chinese, English or Japanese, instead of "HTTP 422" and a piece of the reply: a site or page it does not take (with the site's name, or a request for the video's own page), a link in a form it cannot use, a short link that no longer opens (copy the full link from the address bar), a video that needs a sign-in (Bilibili: **Scan to log in** in settings; Douyin and X: the browser extension's sync; YouTube, TikTok and Xiaohongshu: a cookies file in the backend's cookies folder), or a request with neither a link nor a transcript. This needs a backend workflow that sends reason codes; with an older one, messages are as before.
- **A summary or transcript is no longer thrown away because the backend could not read the video details.** When the reply holds one summary (or, for transcript-only, one transcript) and the only failure is the backend's "could not read the video details" step, the note is written and a notice says the title, author or length may be missing. Such a result is not cached, and an older cached result for the same video is dropped, so the next run asks the backend again. Any other failure in the reply (a download, the model, a sign-in wall, or anything the plugin cannot tell apart) still fails the whole job, as before; this now also holds when the reply wraps its result in `data`, `result`, `output` or `response`.
- **A refused link is not sent again.** Retries skip a refusal whatever its message says, and a refusal's message never shows the connection code, even inside a host name the backend repeated.
- **The connection test explains a refusal** instead of showing the raw reply. A test answered with "needs a link or a transcript" means the workflow did not take its test branch: import or update the latest workflow in n8n.
- **A combined summary of several files stops when one file gives no transcript text,** instead of being written from the other files.
- **Antigravity (agy): no half answers.** When agy's final line carries no answer, or reports a failure without saying why, the summary fails with a message instead of being written from pieces that may stop mid-sentence.
- **Browser extension: videos in the Later list send from any tab.** With a new tab, a blank page or a `chrome://` page in front, sending queued videos to Obsidian used to fail with an untranslated browser error. The link now goes to Obsidian through a background tab of the extension's own, closed again a few seconds later; the page you are on is not touched. Nothing confirms that Obsidian took a link sent this way, so the popup says it asked Obsidian to open it and the history shows _Requested_. The shortcut and the right-click menu do not do this: on such a page they say, in your language, to go to a web page.
- **Browser extension: Bilibili captions belong to the video being saved.** After clicking from one Bilibili video or part to another (the page does not reload), the captions, author, length and cover sent could be the first video's or part's. Captions are now read only while the tab still shows the video and part that was saved, checked again after each request, and are left out otherwise; a part without `?p=` in the address is part 1, and a part the video does not have gets no captions. When Bilibili rate-limits or refuses a request, the extension stops asking instead of retrying, and no longer reports it as signed out. Titles from Bilibili's English site lose their `_Bilibili` ending, as Chinese titles already lost theirs.
- **The backend says why it refused a request.** A link it cannot use (not a supported site, not a single video or post, a blank or non-text link, or a short link that leads nowhere) and a request with no link, transcript or file are answered at once with HTTP 400 or 422 and `ok: false`, a reason code and the reason, instead of failing without a usable answer. When a site wants a signed-in viewer, the backend has no cookies for it and nothing else came back, the answer is a 422 with `needs_cookies`; if a summary or transcript did come back, it is still sent with a 200, and the error in it is marked `error_code: "needs_cookies"`. Other answers are unchanged, and older plugins show the reason as before. Scripts and AI agents that call the webhook directly can read the codes in `backend/README.md`.
- **Extension settings save as you change them.** The Save button at the bottom of the extension's settings is gone. A switch or a menu saves at once; a text field saves a moment after you stop typing and again when you leave it, so closing the popup loses nothing. Chrome still asks for site access when a setting needs it.
- **Pick what to send from the queue.** Each queued video has a tick box, with Select all on top. The buttons send, save or copy only the ticked ones; unticked videos stay in the queue.
- **Queued videos no longer wait for a backend.** A video queued on its own page keeps its captions; one queued from a list or a link has its captions read from its page in a muted background tab when it is sent (the extension asks once for access to YouTube or Bilibili). With captions, the plugin's light tier writes the note; videos without captions still go to the backend.
- **A note records what wrote it.** The generation record names the path and the model that actually ran: the light tier shows as `lite` with its model instead of as the backend. A backend set up from this version reports its model too; one imported by hand needs the workflow imported again.
- **A failed backend step shows as failed in the extension.** When the backend answers with an error, such as a transcription that could not run, the extension reports it instead of counting the video as sent.
- **A short queue can be sent.** With one to three videos queued, the extension popup hid the way into the queue view, so "Send all" could not be reached. It now shows whenever the queue has anything in it.
- **A failed transcription gets an answer.** When speech-to-text fails for a video without captions or for a local file (no speech key, a key the provider rejects, no balance, the provider down), the backend answers 200 with the reason in `error`, like a failed download. Before, the request ended with HTTP 500 and no reason. If you imported the workflow into your own n8n, import the new `video-summary.json` to get this.
- **The backend opens short links itself.** Short links sent straight to the webhook (b23.tv, v.douyin.com, vm.tiktok.com, xhslink.com, xhslink.cn, xhs.cn, t.co) are followed to the video page before anything else: at most five redirects, only through supported sites over HTTPS to public addresses, ending on the same site as the short link. Douyin share links no longer fail with "Douyin URL must use a video id path". The answer's `link` is still the link you sent. The backend also takes Xiaohongshu links on `xhslink.cn`.
- **The backend's own requests check every redirect and address.** Video details from Bilibili, TikTok captions and WeChat articles and their videos are fetched one redirect at a time, each to its own site over HTTPS, and only from public addresses checked when the connection opens. yt-dlp and ffmpeg downloads are not covered.
- **Antigravity (agy) answers come back whole, and leftovers are shown.** The full answer from agy's final line is used instead of the pieces streamed before it; an answer that arrives just before the time limit is kept even if cleanup runs past it; and when agy keeps a copy of a request (no conversation id came back, or deleting it failed), a notice says so with the command to remove it, instead of only the developer console.
- **Antigravity (agy) on this computer, safer:** only agy's own cleanup command removes the conversation a request made, so the plans and other files agy keeps are no longer deleted; pressing Cancel while that cleanup runs now cancels; and a run that stops early (an error exit, or no final answer) is reported as a failure instead of being used as a complete answer. Picking a listed model also closes the box of a model typed earlier, so typing there can no longer change it.
- **AI model picker.** A model you pick from the list is saved, and requests use the model the menu shows. With no model chosen the menu says _Choose a model_; for Claude Code, Codex and Antigravity on this computer it says _Use the CLI's default_, the program keeps choosing its own model as before, and the light tier counts that as ready. For those programs **Test** checks that the program is installed; it does not try the model name. Opening settings never changes a saved model. Gemini through Antigravity (agy) on this computer is now one of the services that need no key (desktop only).
- **Browser extension 0.11.0: a fresh install summarizes on the first press.** The main button and ⌘⇧S hand the video to the plugin ("Summarize in Obsidian") instead of only filing a pending note. Existing installs keep the main button they had.
- **Browser extension 0.11.0: no dead end without a vault name.** The first press opens the extension's Settings at the vault name, and saving it retries the send. Several videos can wait, each with the action it was sent with; one whose send then fails keeps waiting, with its captions, for the next try, up to half an hour after it was pressed. The shortcut and the right-click menu send the tab they were used on, even if another tab is in front by then. A note made over Obsidian's REST API takes a free name (`Talk (2).md`) instead of replacing one with the same name.
- **Settings open on a sample note.** The page starts with one line of how the connection stands (model and backend settings fold under it until something needs fixing) and a sample video note. Click a part of the note (properties, the "worth watching" line, frames, timestamps, quotes) and the page jumps to the setting behind it; the note follows your changes as you make them. The written text depends on the model, so it is marked as an illustration.
- **Settings are grouped by what you are deciding:** what notes say, where they go and how they open, the Ithaca theme, and Advanced. Nothing was removed; timeouts, parallelism, cache and the browser extension moved into Advanced.
- **The writing style folds to one line** ("Ithaca notebook preset, edited") until you click **Edit**.
- **Right-click a part of a video note to change its setting.** In Live Preview and source mode the editor menu offers, for example, **Change the quote format…** or **Change how this is written…**; in reading view a small menu does the same. Links and selected text keep their usual menus.
- **A link with no backend set up no longer leaves a waiting job and an empty note.** The side panel shows a card instead: **Get the extension** (Chrome, Edge or Brave; the shortcut on the video page sends the captions), **Paste a transcript**, or **Set up backend**, with **Choose a model** first when none is ready. Once a backend has been set up, jobs wait for it as before; so do installs with **Check before processing** off and installs whose history shows a backend has finished a job.
- **The same goes for a note run from the library, a re-run, or a capture from the extension without captions.** The note stays as it is, no job waits, and a short notice offers **See options**, which opens the card.
- **A link from a site the backend does not take** (anything but YouTube, Bilibili, Douyin, TikTok, Xiaohongshu, X and WeChat articles) says the site is not supported and offers only **Paste a transcript**, not **Set up backend**; a web page, which the light tier reads, asks only for **Choose a model** when none is ready; after choosing one, press **Start** again. With no backend set up, well-known video sites outside that list (Vimeo, Dailymotion, Twitch and the like) count as unsupported sites, not web pages; on the backend path their player page is still read by the light tier, as before. A video site's own blog, news, help, support, docs and press pages are read as web pages.
- **After Start, the card scrolls into view** below the Jobs/Library tabs and clear of Obsidian's status bar (at once with reduced motion), and **Paste a transcript** puts a **Start** right under the transcript field.
- **The Jobs/Library bar is solid,** the panel's own colour, with no light band or fade over the content scrolling under it, and nothing scrolls into view above it. With Obsidian's translucent window it does not stick and scrolls away with the list.
- **The status bar and the panel's status line change as soon as a summary model becomes ready or stops being ready,** instead of at the next backend check.
- **Options fit a narrow side panel:** segments that do not fit wrap to a second row, so the selected one always shows; in dark mode the selected one has an accent ring.
- **Job cards and the status line fit a narrow side panel:** the status pill moves under the title instead of squeezing it, and the backend state word stays visible, with **Start backend** on its own row when needed.
- **The side panel is in Japanese** when Obsidian is: status, input, Options, Jobs and Library, job cards, the read-along and the notices they raise. Settings stay in English for now. Japanese lines in the card and empty state break between phrases.
- **Browser extension 0.11.0: with a pairing code and no answer from Obsidian** (closed, or its background receiver off or its port taken) and no vault name, the extension says so and points to **Receive in the background** instead of asking for a vault name; with a vault name it opens the `obsidian://` link instead, as before. A capture turned away for lack of a backend says the page was saved to the inbox.
- **A pasted transcript with no summary model says that is all it needs,** with **Choose a model**, then waits for you to click **Start processing** on its card. A transcript pasted to retry a failed link does the same. A link sent with its captions (from the extension, or a retry with a pasted transcript) that only lacks a model waits the same way, and goes to the backend instead once one is set up; an ordinary web page does not wait. In transcript-only mode, which needs no model for a transcript, the card skips **Choose a model**; a web page still needs one to be read. A local Ollama or LM Studio model says it needs its name.
- **The empty side panel mentions the ways without a backend:** paste a transcript, or use the browser extension (linked).
- **New installs write notes in Obsidian's language.** On a first install, the output language (and the one-step summary and transcript commands) follows the interface: Chinese, Japanese or English, and English for any other language. Existing installs keep the language they had.
- **The example note is written in English or Japanese** when Obsidian is, not only its title, and points to **Settings → Video Summary → Connection**. An example note already in the vault, in any language and any folder, is opened instead of a second one.
- **The README starts with two setup paths:** captioned YouTube and Bilibili videos and pasted transcripts with one summary model and the browser extension, no backend; everything else with the Docker backend. Each has its steps, what it costs and how long it takes, in English, Chinese and Japanese. The install guides no longer say DeepSeek is the default model in settings.
- **Bring a question to a video.** With the light tier ready and the mode on Summary, a question icon in the add box opens one line for a question. The note then opens with an answer block that quotes the lines it rests on, says what the video leaves open, and writes the question into a `video_question` property. Answering is one more call to the summary model, made only when you write a question. A re-run copy of the note leaves the question and its answer off. Items that cannot answer it (the backend, transcript-only or info-only runs, jobs waiting for a model) go without it, and a line under the field counts them. With no question, every call and every note are the same as before.
- **Drop a subtitle file into the side panel.** `.srt`, `.vtt` and `.txt` files from Finder or the vault's file list fill **Options → Manual transcript** (one at a time, up to 8 MB; UTF-8, UTF-16, GBK and Shift_JIS are read), and keep their times. The note takes the file's name when the summary gives it no title of its own (transcript-only); otherwise auto-rename uses the title as usual. Audio and video files are filled in by name as before. GBK files whose bytes also read as Shift_JIS are read as Chinese.
- **Self-test questions with the learning cards (off by default).** On the light tier, **Also three short-answer questions**, under **Generate learning exercises** (or **Short answers** in the side panel's Options), asks for up to three questions that each point to the transcript line that answers them; a question whose line cannot be found is left out. The backend ignores the switch. In review, every question without choices, including those in existing cards, shows the answer and lets you judge your own; choice questions are still checked. With the switch off the prompt and the note are unchanged. Settings gain `learningSelfTestQuestions: false` the next time they are saved.
- **A transcript copied from YouTube's transcript panel is tidied** into one `[1:04] text` line per caption: the spoken times ("1 minute, 4 seconds") and the panel's headings are dropped, a caption that runs over two lines stays one line, and a chapter line keeps its place with the time of the caption it opens. Only the panel's own copy is changed, recognised by the spoken time under the times; other transcripts with times on their own line, ordinary text and transcripts already in `[00:01]` form are left alone. Pasting it and pasting it to retry a failed job give the same transcript.
- **SRT and VTT with an empty cue** no longer lose the cue after it.
- **English and Japanese interfaces name new notes in their own language.** Until a note gets its generated title, it is called `YouTube_…`, `Transcript_…` / `文字起こし_…`, `Local file_…` / `ローカルファイル_…` or `Video_…` / `動画_…` instead of `YouTube视频_…`, `文稿_…`, `本地文件_…`, `视频_…`; a note rebuilt from a backend result is `Webhook result_…`. In every language, a transcript note's first name skips a leading time (`文稿_…_开始做饭`, not `文稿_…_[00_12]_开始做饭`). Existing notes keep their names.
- **Batch processing writes in the output language from Settings** instead of always Chinese. If your default language is not Chinese and you want Chinese only for batches, pick it in the window each time; the choice there lasts for that window.
- **Pasted transcripts and local files are labelled as such** on job cards and in the library, not as **Link**. The Japanese interface now covers the batch window and the backend check-up as well.
- **The no-backend card leads with the extension.** After **Get the extension** the card stays and offers **Open the video**; when the extension sends that video, the card clears itself. Its separators stop inside the text column instead of running to the card's edge.
- **Install and start comes back** when the backend the plugin was installing never came up: after **Cancel**, a failed download or a restart part way, the settings page offers the install again instead of controls for a backend that does not exist. A backend folder the plugin did not write (your own compose file under any of its usual names, a start-script folder) is never offered for install, and install never writes into it or changes the connection. **Update backend** is offered only for the plugin's own `compose.yaml` and, as before, for a start-script folder. Nor is the install offered again once the connection points to another backend, here or elsewhere. A `compose.yaml` the plugin wrote and you edited (a pinned image included) is copied to `compose.yaml.before-<time>` before an install or update replaces it.
- **The backend check-up no longer offers Start backend when nothing is installed** (no connection, no backend folder, no job a backend finished). It says what runs without one and opens the settings instead.
- **One manual transcript, one video:** with several links or episodes and a transcript in **Manual transcript**, Start says so and starts nothing, instead of writing every note from the same words (or, with **Expand by episode range**, quietly using only the first link).
- **Two links turned away, one transcript:** **Paste a transcript** keeps one link in the box and the others on the card, so each transcript goes to its own video. For a local file it clears the file field, so the pasted transcript is what runs.
- **Open the example note** is a command, so the example stays reachable after the first job.
- **Turning off Check before processing** releases jobs it was holding (not while the backend restarts with new settings).
- **Reprocessing a note** removes the `video_question` property only together with the plugin's answer block, when the new note no longer has it; an info update or a transcript-only run keeps both. A `question` property of your own stays, on re-run copies too.
- **Importing a course** matches existing notes only among video notes, so a diary or reading list that mentions a video no longer takes course properties.
- **A note whose properties cannot be read** (an unclosed bracket or quote) is no longer written over: the job stops and says to fix the properties, instead of replacing them with the plugin's own. A note saved with Windows line ends (CRLF) no longer gets a second properties block.
- **Empty or comment-only properties** keep the first section of the note. Spaces after the closing `---` are fine. A first line with spaces after `---` stays in the body.
- **A scalar or list between the opening and closing dividers** stops the write and leaves the note intact.
- **Text before the first caption** in a copied YouTube transcript stays with that caption.
- **Paste a transcript** keeps new input and file names, explains what to do and focuses the manual transcript field.
- **Dropping subtitles over an edited manual transcript** asks you to choose **Replace** or **Cancel**.
- **If a model becomes unavailable**, waiting jobs check again. **Start processing** tells you if the job could not start.
- **Browser extension 0.11.0.** A pending Obsidian link opens only on its original video and part, ignoring timestamps and tracking tags. Links from a page scan can still go from any tab.
- **Bilibili pages with a language in the address** (`/zh-Hans/video/…`, `/en/video/…`, which signed-out visitors get) are recognised as videos by the extension's main button and shortcut, their subtitles are read, and the link saved is the plain `/video/…` one.
- **Xiaohongshu share links on `xhslink.cn`** are recognised as Xiaohongshu and expanded to the final link before sending, the same as `xhslink.com` ones.
- **Turning off captions before a retry** leaves out cached captions, frames and covers.
- **A failed job with no captions and no speech key** points to the speech-to-text key in the plugin's settings (SiliconFlow, balance above 0); `./vs-backend.sh keys` is named only for a backend set up with the start script.

## 2.17.0

- **Writing styles and the quote format keep up with new versions.** If you chose **Use Ithaca notebook** and never changed it, the style now follows each improved version of the preset instead of staying on the copy saved that day. If you edited it, your text stays in use; when a later version changes the preset, settings mark it **New preset**, and **Compare** shows your changes and the preset's side by side, with **Keep mine**, **Edit merged** or **Use new preset**. The transcript quote format works the same way. Nothing is replaced without your choice.
- **Use Video Summary from your AI agent.** The `skills/video-summary/` folder tells Claude Code or Codex how to drive the plugin through Obsidian's command line; copy it into `~/.claude/skills/` or `~/.codex/skills/` and turn on **Settings → General → Command line interface**.

## 2.16.1

- First release of everything listed under 2.16.0, which was tagged but never published.

## 2.16.0

- **Frames in a note fold to one line.** Each `[!screen]` block now shows as a row with a small thumbnail, the time and a title; click it to open the frame beside its one-line description, with the copied screen text behind a **Screen text, N lines** button. Click the frame to see it full width; the time still opens the video at that second. **Settings → Video Summary → Frames in the note** chooses _one line_ (default), _film frames_ (folded frames line up as a film strip) or _always open_. Notes already written change too, with nothing to regenerate; with the plugin off they stay folded as ordinary Obsidian callouts.
- **Frames the note writer placed in the text fold the same way** in reading view, and a second **Read the screen** replaces them with screen blocks instead of adding a second copy.
- **The description under a frame says what the screen is for** in one sentence, instead of reading out the text that is copied right below it.
- **Screen rows stay readable in themes that ink callouts for paper** (dark mode included), and sit close together in the editor.
- **Screen text such as `= same thing` no longer shows a Dataview error.** Inline code that starts with `=` is kept from running as a Dataview query.
- **Bold that ends on a bracket before Chinese or Japanese text closes in the editor too,** e.g. `**外向性（extroversion）**得分` no longer leaves `**` showing and the rest of the paragraph bold.
- **Times in a note play beside it.** Clicking a time in a video note, in reading view or Live Preview, plays that second in the read-along next to the note; Cmd/Ctrl-click still opens the browser. Multi-part Bilibili videos open the right part, and a note whose record is gone opens the browser. Turn it off under **Settings → Video Summary → Play timestamps in Obsidian**.
- **Run a finished note again from the library row too.** The copy gets its own record and keeps the original's highlights; courses and progress stay on the original, and a copy renamed to the video title keeps its number.
- **Notes stay tied to their records** through renames, moves, copies, deletions and notes synced from another device. A note that lost its record can be joined to it again with **Reconnect this note to its video record**.
- **Videos without timing get no guessed times.** When the transcript has no times, the note is written without them, and headings, lists, code and links are left intact.
- **Bilibili's HTTP 567 says to sign in to Bilibili**, and only for Bilibili links.
- **A slow or busy backend gets one longer try** before the plugin calls it down, and a backend without a token counts as connected.
- **More of the interface follows its language:** durations, the inserted result heading, timing warnings and the evidence, watch and practice labels.
- **Easier to read in any theme.** Secondary text and status labels reach 4.5:1 contrast, primary buttons are darker in dark mode, dialogs keep their own text colour, and the read-along wraps long transcript lines.
- **In the knowledge lab,** the notes list opens inside the result card, highlights sit on the matched words, and the review dialog fits the window.
- **Report a problem** and **Suggest a feature** at the bottom of the settings open the plugin's GitHub issue form with the plugin version, Obsidian version and operating system filled in. Nothing from your vault, settings or keys goes into the link.
- Issue forms for setup trouble, bugs and feature requests.

## 2.15.0

- **Notes can read the screen, not only the speech.** Turn on **Settings → Video Summary → Read the screen (agy on this computer)** for tutorials and courses, or for every video. Before the note is written, agy (Antigravity) on this computer watches the video at 720p and picks the moments where code, an interface or a slide matters; the note is then written from the speech and the screen together. Each moment sits next to the part of the summary it belongs to, as a `[!screen]` callout with the frame, one line on what it shows and the screen text copied word for word. It needs Antigravity and a backend on this computer, and uses your own Gemini quota (about 1% of the weekly limit for a 12-minute video). If reading fails, the note is written from the speech alone and a notice says why. Off by default.
- The **Read the screen** setting appears only where this computer can run it (agy installed and a backend running here); if it is on and something is missing, the setting says what.
- **Read the screen into the current note** (command): adds the screen to a note that is already written. Running it again replaces its own callouts and moves the frames it replaces to the trash.
- **X posts and WeChat articles.** A link to an X post with a video is transcribed like other videos; **X sign-in** and **Douyin sign-in** in the browser extension sync those cookies to your backend, as Bilibili sign-in does. A WeChat article with an uploaded video is transcribed; an article without one is read as an article note.
- **Running a finished video again keeps the old note.** The new result goes to a copy beside it, so you can compare the two; notes that never finished still run in place.
- **Right-click a video thumbnail and choose _Send this video_** in the browser extension (YouTube and Bilibili). With **Send captions** on, the video's own page is opened muted in a background tab to read its captions and closed right after; Chrome asks once for access to that site. On a page that is not a video, the extension now says to right-click a thumbnail.
- **Finished history rows open their stored record after a restart**, on the reader, and say that the body is in the note.
- **YouTube covers fall back to a smaller picture** when the large one is missing, instead of a blank card.
- Browser extension 0.10.0.

## 2.14.1

- **Bilibili frames at the video's own resolution.** With background sending on, ⌘⇧S on a Bilibili video saves its three frames at the size the video plays (1920×1080 for a 1080p video) instead of Bilibili's 480×270 previews. The page decodes a few seconds around each moment in a hidden player; the video you are watching keeps playing. Needs extension 0.9.1. Without background sending, or when the stream cannot be read, the previews are used as before.
- **Bilibili notes keep their pictures in view.** The cover and frames saved into the vault are offered to the note, so they appear where the video shows them.
- **Bilibili frames no longer go missing** when Bilibili answers without a time index the first time; the preview sheets are asked for again.

## 2.14.0

- **Any of the main AI services writes your notes.** The summary model is now chosen from one shared list: OpenAI, Anthropic (Claude) and Google Gemini first, then DeepSeek, OpenRouter, Qwen, Kimi, Zhipu and SiliconFlow, Ollama and LM Studio on this computer, or any OpenAI-compatible server. Keys live in **Settings → Keychain** under shared names (`anthropic-api-key`, `openai-api-key` …), so a key you saved for another plugin works here without being entered again. **Check** shows whether the key works and, where the service tells, the balance; the model list puts the recommended picks first. A new install picks the first service whose key is already in the Keychain, otherwise Claude Sonnet 5.5. Your current model, address and key name carry over unchanged.
- **Claude Code or Codex on this computer can write the notes.** Desktop only and off until you choose it: the plugin runs the program you installed and signed in to, with text only. The backend in Docker cannot reach it, so videos the backend processes keep the backend's model.
- **Every service streams the note as it is written** on desktop, Anthropic and Gemini included. Errors say which service failed, what it means and what to do next, in your language, and never show a key.
- **A note that could not be written keeps the AI's work.** The result is saved before the note is written. If writing fails, or Obsidian closes first, the job comes back as _Not written_ with the reason, and **Write again (no AI call)** writes it without calling the model or fetching the transcript again.
- **History and settings are never overwritten when they cannot be read.** An unreadable `history.json` or `data.json` is set aside next to it (`*.unreadable-<time>.json`) with a notice; if it cannot even be set aside, the plugin stops writing that file for the session. `history.json` is now saved through a checked temporary file, and both files are read back after saving.
- **Web pages become article notes without the backend.** With the light tier ready, a link to an ordinary page (a blog post, a news article, a WeChat article) is read here and written as an article note; the post itself is found and comments and sidebars are left out.
- **Bilibili videos use the light tier.** ⌘⇧S on a Bilibili video page sends its subtitles, and the note gets the cover and three frames saved into the vault (Bilibili's pictures do not load inside notes otherwise).
- **Dubbed YouTube videos are summarised from the original language,** not from a dubbed track's captions.
- **Note length follows the video's length,** and time ranges link to their start.
- **Faster to open.** Records are read once at start, older notes are scanned once and remembered, and the backend is checked only when a job or the side panel needs it.
- **Job cards finish when Obsidian is behind another window,** for example while you press ⌘⇧S in the browser. Light-tier stages (_Reading the transcript_, _Writing the note_) follow the interface language.
- **Captures from the browser go to your output folder** when the extension has no folder of its own; _Video Inbox_ is used only when neither is set. Background sending without permission for this computer now says so instead of falling back to an `obsidian://` link that could open another vault with the same name.
- **Enter no longer submits while an input method is choosing characters** (Chinese, Japanese, Korean).
- The library count is set in the shared serif-number signature; turn it off under **Settings → Video Summary → Serif numbers**.
- **Notes are named after the video.** A pasted YouTube link now gets the video's own title and channel (from YouTube's public oEmbed), instead of "YouTube视频\_<id>" and an empty postmark. File names stay readable: "Asks: why?" becomes "Asks - why", and Chinese or Japanese titles keep full-width ： and ？.
- **Long talks link every time.** Times past the hour written as minutes ([87:30], [104:41]) now link to the moment and read as 1:27:30.
- **Claude 5 models work in the light tier.** The plugin no longer sends `temperature` to Claude 5 and later, which rejected it.
- **Japanese and English notes stay in their language.** With the Ithaca writing style, the sticker, the summary title, quote receipts, the to-do title and the arrow word are written in the note's language (for example 必見 / 要点まとめ / 発言 in Japanese, Worth it / Summary / Quote in English); a style saved from the earlier preset is upgraded the same way. The folded transcript is titled 文字起こし or Transcript to match the note. Two timestamps written side by side no longer run together into one number, and a time range may use 〜.
- **Ithaca notebook look, built in.** **Settings → Video Summary → Notes → Ithaca notebook look** draws video notes with a film header, a photo wall of the video's frames, a postmark and sticker, pinned notes, timeline cards, a row of quote receipts and red timestamps. Only video notes change, and the look costs nothing while it is off (the default). Pressing **Use Ithaca notebook** turns it on with the writing style. Fonts and paper are complete with the Ithaca theme; without it the pieces use your theme's colours.
- **Send from the browser without switching to Obsidian.** Off by default: turn on **Receive in the background** under **Settings → Video Summary → Browser extension**, and on desktop the plugin listens on `127.0.0.1` (port 27183, changeable) for the browser extension. Copy the pairing code under **Settings → Video Summary → Browser extension** into the extension's **Settings → Obsidian pairing code**: ⌘⇧S, the popup and the right-click menu then hand the video and its captions to the plugin directly, the note is written in the background and no tab opens. Requests need the pairing code and are refused from web pages. In the extension, switch on **Send without switching to Obsidian** and save; Chrome then asks once for access to this computer. When Obsidian is not running the extension opens it with the `obsidian://` link as before.
- **The extension asks for no site access when installed.** Access to this computer (background sending, the Obsidian REST API, a local backend) and to a backend elsewhere is asked for one site at a time when you save a setting that needs it.
- **Browser extension 0.9.0, ready for the Chrome Web Store.** The popup, right-click menu, shortcuts and notices follow the browser's language: English, 简体中文 or 日本語. On a page without a video the popup offers to find videos on the page instead of a button that fails. The playback time is the one detail set in Didot; queue and history rows line up, untitled videos show their site, and history shows its status in colour with the reason for a failure on hover. Sending disables the buttons until it finishes, so a double click sends once. Captions are a switch in Settings; request format and the Obsidian REST fields moved under **Advanced**. The on-page notice is a small pill that follows light or dark mode and reduced motion. Chrome keeps ⌘⇧A for its own tab search, so the append shortcut now starts unset; set it at `chrome://extensions/shortcuts`. Store listing, screenshots in three languages and the privacy answers are in `docs/store/`.

## 2.13.3

- **Finished video notes open in reading view.** Their photos, stamps and callouts read as code in the editor. A finished note now asks for reading view when it opens, and gets `obsidianUIMode: preview`, the property view plugins such as View Mode by Frontmatter read, so a vault that forces other notes back to editing still shows it as written. A value you set yourself is kept. Turn it off under **Settings → Video Summary → Open video notes in reading view**.
- **History finds notes that were renamed or moved.** A record now keeps the note's path and follows it through renames. Older records, which kept only the name at the time, are matched by the video's title, the copy name without "(1)", and the link. A record whose note is gone says so instead of _Note not found_, and **Remove records whose note is gone** in the list menu clears them; notes are not touched.
- **Opening notes stays fast.** Typing in any note no longer redraws the library on each pause, switching notes redraws only the current-note card, the hidden top bar is no longer rebuilt on every switch (each rebuild also left a listener behind, so Obsidian slowed down the longer it ran), and the library draws 30 rows at a time, the next ones as you scroll.

## 2.13.2

- **A bare YouTube link says how to skip the backend.** When the light tier is ready and the backend is off, a YouTube link sent on its own still waits for the backend, but the notice and the job card now say that pressing ⌘⇧S (Ctrl+Shift+S) on the video's page sends the captions and lets the light tier write the note.
- **The Ithaca style suits a wide screen.** Diagrams go left to right (flowchart LR) up to 8 nodes. Quotes sit side by side as a row of receipts, a `> [!receipts]` callout holding `> > [!receipt]` callouts. Pinned notes get a second line saying why, or what to try. Press **Use Ithaca notebook** again in settings to take the new style; a style you edited stays as it is.

## 2.13.1

- Requires Obsidian 1.11.4 or later. The API key fields added in 2.13.0 use Obsidian's secret storage, which arrived in 1.11.4; on an older Obsidian the plugin stays at 2.12.5.

## 2.13.0

- **Light tier: a note without a backend.** A job that carries a transcript goes straight to your summary model, with no backend and no Docker: a transcript pasted into the side panel, or the captions the browser extension sends from a YouTube page. The note appears in the job card as it is written, in the same shape as a backend note (prompt v6). A reasoning model first thinks for up to half a minute; the card says _Reading the transcript_ meanwhile. A transcript over 80,000 characters is condensed part by part first. On by default; turn it off under **Settings → Video Summary → Model → Light tier**. A link or a local file on its own still needs the backend, and the plugin says so.
- **The browser extension sends YouTube captions.** On a YouTube page, capture (⌘⇧S, the popup's button or the right-click menu) reads the captions the page's player loaded — written ones in the spoken language first, then the automatic ones — and puts them in the note as `provided_transcript`, so the plugin can use the light tier. It does not work while an ad is playing; then only the link is sent. Turn it off in the extension's settings under **YouTube 字幕**. _Send to the plugin_ now asks the plugin to process the video with `process=1`; it used to only file the link in the inbox, because Obsidian replaces a link's `action` parameter with the handler's name. Captions are found whether the player signs its request with `pot=` or `signature=`, and also when captions were already on, which are left as they were. The extension (now 0.8.0) is still loaded by hand in developer mode; after its files change, switch it off and on in `chrome://extensions`, since Chrome keeps running the scripts it loaded first. Installing it no longer asks for access to all websites: it reads only the tab you use it on and talks to Obsidian and a backend on this computer; for a backend elsewhere, Chrome asks for that one site when you save its address.
- **Notes take the shape of the video, with more pictures than prose.** The note prompt (now v6) first decides what the video is (an argument, a method, a breakdown of a work, a story, an explainer or a conversation) and gives the note that shape: a Mermaid diagram of the whole video at the top, then one section per part with a bold point and bullets, a table, steps or a checklist, at most two sentences of prose each. Headings name the content instead of _Key points_ or _Summary_. Course schedules, sponsors and greetings are left out, and a section the video gives nothing for is not written. A few central concepts become links again; links to notes you do not have are still turned back into text when that setting is on.
- **Your own writing style.** **Settings → Video Summary → Writing style** tells the model how you want notes written, followed over the defaults, by the light tier and the backend alike. **Use Ithaca notebook** fills in a style for the Ithaca theme: the conclusion on black paper, examples on taped slips, quotes as receipts, your thoughts as margin notes in red or black pen, the cover and frames as photos. A note written in one style is not reused from the cache in another.
- **Pictures of the video.** For a YouTube video the model is offered the cover and three frames YouTube keeps (about a quarter, half and three quarters in), and places them where they fit.
- **Times link to the video.** A time like [12:34] in a YouTube or Bilibili note is a link to that second; code blocks and diagrams are left alone.
- **Notes carry only what you read.** `video_transcript`, `video_artifact_id`, `video_content_type`, `video_attention_action` and `video_processing_depth` are no longer written into properties. The transcript is a folded `> [!quote]- 原始文稿` callout at the end of the note (it was there already; now only there). The other four stay in the plugin's own records, found by the note's path, so rerunning, cached results, Insert into the current note, the reader and course import work as before. Notes that already have these properties keep working; when such a note is processed again, the old properties are removed. The Video Summary Library base no longer shows those columns.
- **Pasted articles are articles.** A note made from a pasted article or transcript, with no video link and no local file, gets `source_type: article` and the tags in the new **Article tags** setting instead of the tags in the default properties.
- **A finished job opens its note.** In the side panel, clicking a finished job (or pressing Enter on it) opens the note; the details are behind the small ⓘ button. Failed and cancelled jobs still open the details.
- **Captured notes leave the inbox once written.** A note made through `obsidian://video-summary` loses its inbox heading and callout, the `video-summary/inbox` tag and its empty fields when processing succeeds.
- **Light-tier notes match backend notes.** Same prompt (v6), same temperature, the same note writer with default properties, CSS class and theme marks; a video keeps its own title as the note name (also when Obsidian has just started and has not read the note yet), and the extension sends the uploader, the duration (written as yt-dlp writes it) and the cover with the captions.
- **Model and keys have their own group** at the top of the settings page, used by both tiers, so a key alone is enough to start. With the light tier ready, a backend that was never installed shows as _not set up · light tier ready_ instead of an error.

- **You can see whether the backend is up.** The status bar shows a dot and a word (online, offline, checking, starting), and so does the top of the side panel. The plugin checks when Obsidian has loaded, when its window gets focus, and before each job, never in a tight loop. Click the dot for a check-up: Docker engine, container, service, workflow, with the one next step.
- **A job sent while the backend is off waits instead of being dropped.** It stays in the list as _Waiting for backend_ and starts by itself once the backend answers. You are told within a few seconds, not after a timeout.
- **Start backend.** For a backend on this computer, the notice, the side panel and the check-up have a _Start backend_ button. It opens OrbStack or Docker Desktop, starts the backend container, and waits up to 90 seconds for the webhook; if that fails it says where it stopped: Docker not installed, engine not up, container not starting, or workflow not answering. It only starts what is already installed and never downloads or updates anything. The folder with `compose.yaml` is remembered under **Settings → Video Summary → Backend folder**; an existing container is found by its port, so most setups never need it. Tested on macOS; Windows and Linux use the same commands and are untested.
- **"Empty response" now says which kind.** The plugin tells apart nothing listening at the address (the backend is not running), n8n running with the workflow switched off, a workflow that failed, and a workflow that answered with nothing, each with its own next step.
- **A long job no longer waits out the full timeout when the backend dies.** While a job runs, the plugin asks the backend every 45 seconds whether it is still there; two misses in a row fail the job at once with a Retry button. A backend that is shut down mid-job (n8n answers with an empty reply as it stops) is reported as "the backend stopped", not as a workflow error, and the jobs queued behind it wait instead of failing one by one.

- **Set up the backend from the settings page (macOS).** No zip, no start script, no connection code. Under **Settings → Video Summary → Backend**, choose the summary model, add the two keys and press **Install and start**. The plugin writes the backend folder (`~/video-summary-backend`) and opens Terminal, which shows the command and waits for you to press Return before downloading the backend image; the plugin never downloads or updates anything by itself. Back in Obsidian the page gives the backend its model and keys, runs the full check and a trial run, along one progress line. Before a backend exists the page shows only the step to do now. Windows keeps the start script and the connection code; the new flow is not tested there.
- **Model and keys live in settings.** Summary model (DeepSeek, SiliconFlow, Qwen, Kimi, Gemini, or your own address), summary key and speech-to-text key are chosen on the settings page. Keys are kept in Obsidian's secret storage (Obsidian 1.11.4 or newer). Changing them reaches the backend in about half a minute, with no `.env` edit. The plugin hands them over with `docker exec` on standard input, so they are in no command line, HTTP request or n8n execution record. Values in `.env` keep working and are the fallback.
- **A remote backend or your own n8n keeps its own credentials.** For such a backend the settings page says the model and keys there are used by the light tier only.
- **Changing the model does not fail jobs.** The backend restarts for about half a minute; the plugin waits for running jobs to finish first, and jobs sent meanwhile wait in the queue and start when the backend answers.
- **A backend installed with the start script is adopted as it is.** Its token, port, folder and `.env` keys stay; the connection code keeps working.
- **Update backend.** When the plugin is newer than the backend, the settings page says so and **Update backend** opens Terminal for the download, on your confirmation.
- The Backend group also has **Check**, **Stop**/**Start**, Bilibili login and **Start with the computer**. Other backends, the connection code, the backend folder and a mirror for the backend image moved under **Advanced**.

The plugin now runs the `docker` command line and can open Terminal; see **Programs the plugin runs** and **Files outside the vault** in the README. The bundled backend changed: `init/configure.mjs` takes the model and keys from the plugin. Update the backend to set them from settings; an older backend keeps working with its `.env`.

## 2.12.5

- _Insert into the current note_ reads and writes in one step, so an edit made meanwhile is not overwritten.
- Closing the settings page stops the Bilibili QR login check; it used to keep asking the backend for up to three minutes.

## 2.12.4

- **A class for your own note style.** Set a class under **Settings → Video Summary → Note CSS class** and every video note the plugin writes gets it in its `cssclasses`, so a CSS snippet in your vault can give video notes their own look. Empty by default; the plugin ships no style for it. Classes already on the note are kept.
- **A backend error is a failed job, not a note.** When the workflow's model call fails and the reply's summary is its `Error: …` message, the job now fails with that message and a Retry button instead of saving a note whose summary is the error. Nothing is cached for it.
- A job's details show **Open note** right under the title instead of below the preview and the log.
- Starting one job says "Sent 1 job", not "Sent 1 jobs".
- **Pasting an article no longer makes a note per link.** A long text with links in it becomes one transcript job with the links kept in the text; one link per line still makes one job per link. Links copied from markdown no longer carry a trailing `)` or `,`, and a transcript note is titled from its first line of text, not from a link.
- **Default properties.** Add your own fields to every processed note under **Settings → Video Summary → Default properties**, one `name: value` per line, for example a learning status or a type tag. Values a note already has are kept, and tags are merged.
- **A readable title and a one-line takeaway.** The backend's note prompt (v5) also returns `note_title`, a title in the note's language, and `tldr`, one fresh sentence with the main takeaway, and it no longer writes `[[wiki links]]` in the note. Put them in your notes with **Default properties**, for example `title: {{title}}` and `tldr: {{tldr}}`. Update the backend workflow to get them.
- **Theme marks.** For a vault theme that styles `ih-sub`, `ih-circ` and `ih-stamp-done`, a setting (off by default) puts the note's one-line takeaway as a subtitle, circles the first `==highlight==`, and stamps notes whose status is ✅. A subtitle, circle or stamp already on the page is kept, and one you moved or edited is carried over when the note is processed again. The plugin ships no style for them.
- **Keep only links to existing notes.** A setting turns a `[[link]]` in a processed note into plain text when your vault has no such note, so notes from older workflows do not leave dangling links.
- **The success status can be your vault's own mark, such as ❌.** The plugin keeps its state in `video_summary_status`, so `status` is free to show "not reviewed yet". The plugin also no longer overwrites a `status` of ✅ or ▶️ that you set yourself.

The bundled backend workflow changed: the note prompt (v5) returns `note_title` and `tldr`. Update the backend workflow to get them.

## 2.12.3

- **A reply with no summary is a failed job, not an empty note.** When the backend sends only the video details (title, author, length) and no summary, the job now fails with a message and a Retry button instead of saving a note with a success status and no body. Nothing is cached for it, and such replies cached by older versions are no longer reused. A transcript-only job fails the same way when no transcript text comes back.

No backend changes are needed; the backend image is rebuilt as `2.12.3` with the same code.

## 2.12.2

- **The plugin release has only `main.js`, `manifest.json` and `styles.css`,** the files Obsidian installs. The backend and the browser extension moved to releases of their own, `backend-v<version>` and `capture-v<extension version>`, each with its `SHA256SUMS`; the plugin release links both under **Other downloads**. The plugin zip and the plugin `SHA256SUMS` are gone; check a download with `gh attestation verify`.
- **Caches are files in the plugin folder.** Bilibili cover addresses are kept in `data/cache/platform-covers.json` next to the result cache, no longer in Obsidian's local storage. Covers cached by older versions are fetched again once.
- The README says what the plugin reads in the vault, when it uses the clipboard and which hosts it contacts.
- A settings layout used a multi-column property for its column spacing; it now uses the grid `gap`, with the same look.

No backend changes are needed; the backend image is rebuilt as `2.12.2` with the same code.

## 2.12.1

- Release files (main.js, manifest.json, styles.css and the zips) carry a signed build provenance attestation, like the backend image already did. SECURITY.md shows how to check one with `gh attestation verify`.

## 2.12.0

- **A failed video says where the transcript should have come from.** The job's detail shows the video's subtitles and, when it matters, speech-to-text, each with what went wrong, then one next step for that cause: wait 10 minutes after too many requests, log in to Bilibili, paste the text when Douyin or Xiaohongshu can't be read, or add a speech-to-text key. Retry is hidden where it would fail the same way.
- **A pasted transcript finishes the same job.** The job keeps its title, note and link; the backend does not download or transcribe again.
- The install guide explains how to allow `start-mac.command` on current macOS: System Settings → Privacy & Security → Open Anyway. Right-click → Open no longer works there.

Update the backend too: unzip `video-summary-backend-2.12.0.zip` over the old backend folder (your `.env` stays) and run `./vs-backend.sh update` (Windows: `.\vs-backend.ps1 update`).

## 2.11.1

- **TikTok videos with captions skip transcription.** The backend reads the video's own caption with its timing and downloads the audio only when there is none.
- When Douyin or Xiaohongshu can't be read, or YouTube asks to confirm you are not a bot, the message says what to do instead: paste the text, save a screenshot, or download the video yourself and drop it into the side panel.
- **Subtitles stay in the original language.** On TikTok, YouTube and Bilibili the backend takes the subtitle in the language spoken in the video, never a translation (TikTok marks machine translations; on Bilibili, among several AI subtitles only the one in the title's language counts). Without one, the audio is transcribed in its own language. The note is still written in your language, and evidence quotes keep the original words.

Update the backend too: unzip `video-summary-backend-2.11.1.zip` over the old backend folder (your `.env` stays) and run `./vs-backend.sh update` (Windows: `.\vs-backend.ps1 update`).

## 2.11.0

- **Notes are shorter and follow your language.** The backend prompt was rewritten: a summary, then the key points with their times, then short sections for the kind of video (course, interview, tutorial, news, meeting, review or general), with longer passages folded. English and Japanese requests now get English and Japanese headings; before, the prompt reached the model as unevaluated code and the language setting was not applied.
- The prompt no longer carries the author's own rules and examples (study-abroad fields, personal topics).
- **The n8n workflow explains itself.** Nodes are named for what they do, the separate retry copy of the AI step is gone (a retry goes back to the same step), the canvas is laid out one lane per kind of request, and sticky notes say what each lane does and where to look when something fails. Workflow version 3.1.0.
- **Removed the "Codex local video service" backend**, its settings, its dashboard command and the browser extension's "Send to Worker". Settings that pointed at it switch to n8n. "Deep visual" is gone with it; the bundled backend reads what is said, not the picture.
- **The backend downloads instead of building.** Each release publishes a ready-made backend image for Intel/AMD and Apple Silicon/ARM computers (about 550 MB) to `ghcr.io/rexxall/video-summary-backend`, with build provenance. The start script pulls it; if the download fails, for example on a network that cannot reach GitHub, it builds the image locally as before. The first start takes about 10 minutes instead of 20.
- **The install guide starts with four steps, each with a screenshot:** the start script asking for keys, the connection code, the full check, the trial run and the first note. Costs, platforms and troubleshooting come after. English and Japanese guides follow the same shape.
- The trial run in first-run setup summarizes in your note language; it used to answer in Chinese.
- The install guide and the backend notes show the n8n workflow, the credentials page and where a failed run's reason is.

Update the backend too: unzip `video-summary-backend-2.11.0.zip` over the old backend folder (your `.env` stays) and run `./vs-backend.sh update` (Windows: `.\vs-backend.ps1 update`).

## 2.10.3

- Settings show fewer descriptions: rows whose name already says what they do have none, and the section headings stand alone. Notes about cost, side effects and which setting wins remain.
- The Platforms section shows one line per platform: what it needs and whether it is recommended, works or is limited.
- The side panel drops the hint line under the input; the placeholder says one link per line.
- The README is shorter, with Chinese and Japanese versions in their own files.
- The stylesheet no longer sets the same property twice in one rule. Nothing looks different.

## 2.10.0

Passes the community directory's code checks with no warnings. No change in how the plugin looks
or works; the 2.9.0 backend package still applies.

- The type checks the directory runs without development packages now find nothing: the cookies
  folder check, short-link expansion and link deduplication describe the few Node calls they make
  instead of relying on Node's type package.
- The stylesheet no longer uses `!important`, `all: unset` or `:has()`. Buttons and fields reset
  only the properties they need, the plugin marks the first and last row of each settings group
  itself, and reduced motion turns animations off through a more specific selector. Computed
  styles of every reset control were compared before and after and are identical.
- `npm run lint` now runs these checks too (ESLint with type information, and Stylelint), and
  fails on any warning.
- The README explains the three places the plugin uses Node or Electron and why.

## 2.9.1

- The plugin description no longer names Obsidian, as the community directory requires. No
  other changes; the 2.9.0 backend package still applies.

## 2.9.0

English interface and a first result before any setup.

- **Follows Obsidian's language.** With Obsidian set to Chinese the plugin stays in Chinese; any
  other language gets English. This covers commands, settings, the setup wizard, the side panel,
  errors, empty states and hints. Notes the backend writes are unchanged.
- **Example note.** "See an example note" in the side panel writes one real, finished note
  (an interview on reading papers in three passes) marked `video_summary_demo: true`, so you can
  see the result before installing the backend. Delete it whenever you like.
- **Empty states say what to do next.** The side panel tells apart "no backend connected yet"
  (open first-run setup, or see the example) and "no jobs yet"; each has one next step.
- The connection check and the setup wizard now tell a slow backend (timeout) from one that is not
  running.
- Detail tabs scroll sideways in a narrow sidebar instead of being cut off; platform names are
  translated.
- Settings line up on one left and one right edge: group text, headings, notes, button rows and
  dividers start at the same place, setup steps stay in one group, and buttons without a row name
  of their own sit on a plain row. The divider under the side panel tabs ends where the cards do.
- Switches keep the knob 2px from every edge. Pressed, the knob stretches into a capsule inside the
  track instead of growing past it, then turns round and slides when released; with reduced motion
  it does not stretch.
- The backend is unchanged: `video-summary-backend-2.8.0.zip` works with this version.

## 2.8.0

Backend package and first-run setup.

- **One-download backend.** The release now has `video-summary-backend-2.8.0.zip` in place of the
  bare n8n workflow. Unzip it, double-click `start-mac.command` (macOS) or `start-windows.cmd`
  (Windows), paste your keys, and it builds and starts n8n with yt-dlp and ffmpeg. It switches to
  mainland-China mirrors by itself when Docker Hub is unreachable, picks a free port when 5678 is
  taken, and prints a connection code. Nothing to import or click in n8n: credentials and both
  workflows are created on first start.
- **One model for everything.** Every AI step uses one OpenAI-compatible model, set in `.env`.
  Default DeepSeek `deepseek-flash`; SiliconFlow, Qwen, Kimi or Gemini need only a different
  address and model name. The ten per-provider model nodes and unused branches are gone (61 → 51
  nodes).
- **Speech-to-text included.** Videos without subtitles and local audio/video work out of the box
  with SiliconFlow's free SenseVoice. Long audio is cut into 10-minute parts and joined in order.
  Local images are read by an OpenAI-compatible vision model; PDFs by n8n's own text extraction.
- **Bilibili first.** Uploader subtitles, then Bilibili's AI subtitles, then speech-to-text;
  danmaku is never used as a transcript. New in the setup wizard: scan a QR code with the Bilibili
  app to give your backend the login it needs for subtitles. Browser extension 0.6.0 can sync the
  login too, and now sends the backend password with its requests.
- **First-run setup in the plugin.** Settings → 视频总结 → 首次配置: paste the connection code
  from the clipboard, run the full check (backend, code, workflow version, yt-dlp and ffmpeg,
  model key and name, speech-to-text, Bilibili login), then a trial run. Every failed step says
  what to change. Wrong or missing model keys now end a job with that message instead of four
  silent retries.
- The plugin no longer keeps a list of model labels; the model name shown with each result comes
  from the backend.
- **Fixed (affects 2.7.0):** requests from the plugin to the backend failed inside Obsidian with
  "Failed to resolve module specifier 'obsidian'"; the bundle now loads Obsidian's API with
  `require`. Also fixed: every Bilibili link stopped at "Short-link redirect limit exceeded";
  logged-in Bilibili videos ignored their AI subtitles; `local_file: '…'` written with quotes was
  never found; links failed in n8n 2.x Code nodes, which have no `URL` global.
- Downloaded audio and subtitles older than a day are removed from the backend's working volume.
- Install guide rewritten in Chinese, with shorter English and Japanese versions.

## 2.7.0

Community-directory release.

- **New glass design.** The side panel, every dialog, the settings page and the browser extension were redone in the style of current macOS: content on solid grouped lists and cards, the tab bar and dialogs on glass, one accent colour (yours from Obsidian), capsule buttons and segmented controls. It follows light/dark mode and falls back to solid surfaces under the system's reduce-transparency and increase-contrast settings. The "Paper & ink style" option is gone, in the plugin and in the extension.
- Browser extension 0.5.0: the same design, with grouped settings and switches.
- Side panel reordered: the add box comes first, with 开始 inside it; mode, learning cards and the other defaults sit in one 选项 row that expands; the finished-jobs list is its own group. 复习学习卡, 跨视频搜索 and 设置 moved from the bottom links into the ··· menu next to the title. Videos without a cover show their platform icon instead of a grey block, including YouTube's grey placeholder for missing covers.
- Batch dialog: centred title; status, folder and date filters are one 筛选 capsule; 全选, 清空 and the select-by-status actions are in the ··· menu at the top of the list.
- **Quote the transcript into your notes.** In Reader, right-click a transcript line to copy it as
  a quote or insert it at the cursor of the note you were editing, or drag the line into a note.
  The quote links back to that second of the video. Change the format in Settings → 输出 →
  文稿引用格式 (`{{text}}`, `{{time}}`, `{{link}}`, `{{url}}`, `{{speaker}}`, `{{title}}`,
  `{{note}}`).
- **Collect the video links in a note.** New command 收集当前笔记里的视频链接到侧栏 puts every
  supported video link from the current note, including its properties, into the side panel's add
  box, once per video. Pick a mode and start; nothing runs until you do.
- n8n webhook requests now go through Obsidian's own network layer, like the Worker requests, so a
  browser CORS policy can no longer block them.
- Settings section titles use Obsidian's native headings; the webhook rows, batch progress and
  language switch use theme classes instead of inline styles.
- Command names no longer start with emoji, so they read cleanly in the command palette.
- Deleting a note from the library follows your Obsidian "Deleted files" setting.
- Passes the Obsidian community directory's automated review (eslint-plugin-obsidianmd recommended set) with no errors: replies from the webhook, the Worker and the browser are read as untyped data and checked field by field; js-yaml and builtin-modules are gone, the plugin uses Obsidian's own YAML functions.
- Upgrading from 2.1.x (plugin id `video-summary-plugin`): on first start the new version imports the old folder's settings, job history, webhook results and data folder. A data.json damaged by a sync conflict is no longer fatal: the readable settings and records are recovered and the original is kept as `data.corrupt-<time>.json`. Records already in history.json are never collapsed.
- The result cache only removes files inside its own folder; an index copied from another install can no longer delete files elsewhere.
- No lint warnings in the plugin source. The settings page appears in Obsidian 1.13's settings search; asset downloads use Obsidian's requestUrl; UI wording no longer mixes English product terms into Chinese sentences.
- Phones: row actions stay visible without hover, dialogs keep their inner margins, and a video without a cover shows its platform icon in the detail banner too.
- Requires Obsidian 1.8.7 or later.

## 2.6.0

Interface release. 2.5.0 was never published on its own; its fixes ship here.

- New look. The stylesheet was rewritten from scratch. By default it uses only Obsidian theme
  variables, so it follows your theme and light/dark mode; the old hard-coded "Morning/Nightfall"
  colours are gone. An optional **Paper & ink style** (Settings → 输出) adds a paper texture, thin
  ink lines, serif headings and a dark-red accent, in light and dark.
- Side panel: one add box for links, dropped audio/video files or pasted transcripts, a three-way
  switch (只要文稿 / 总结 / 证据), a 学习卡 checkbox and 开始. Language, content type, model,
  save folder, preview-before-write, watch-value assessment, skip-cache, manual transcript, local
  files and part ranges moved into a folded **更多选项**. Less-used commands are in the **···**
  menu; review, cross-video search and settings are links at the bottom.
- Jobs show a 进行中 count; a failed job gets a next step under it (no subtitles → paste a
  transcript; expired login → open settings; service not reachable → test again).
- The current-note strip has **陪读** for processed notes.
- Settings are one page in three parts (连接 / 输出 / 处理); Cookies, platform notes, request field
  names, cache and debug options are folded under **高级**.
- Browser extension 0.4.0: one home screen with the current video and its timestamp, a main button
  that names what it will do (for example 送去总结), three secondary actions, other routes folded,
  and a queue preview. Batch, history and settings are sub-pages. Follows the system light/dark
  mode; the same Paper & ink style can be turned on in its settings.

## 2.5.0

Reliability release. Brings the source back in line with the build that has been in daily use since
September, so the plugin can be rebuilt from this repository without losing fixes.

- Processing time limit now follows the **Timeout (minutes)** setting; it was fixed at 10 minutes
  before. The default is 30 minutes so long lectures are not cut off.
- Worker requests go through Obsidian's native network layer instead of the browser `fetch`, so a
  loopback Worker with an Origin check no longer rejects them. Cancel now also cancels the job on the
  Worker, including a cancel pressed before the job ID came back.
- Note writes check that the note has not changed since it was read; if you typed in it meanwhile,
  the write stops and your text is kept.
- Generated notes stay clean by default: summary and folded transcript only. Evidence and attention
  diagnostics are written only when requested.
- Renaming a video note keeps its task linked; opening a task finished before a rename finds the note
  through its artifact.
- Pasted captions such as `[00:00]first[00:02]second` on one line are split into timed segments.
- The side panel has a labelled **插件设置** button; settings tabs are renamed by purpose.
- Fixed the sidebar header so Hover Editor and similar plugins keep working.
- Cached results from before this release are not reused, because the note format changed.
- Added the **Video Summary Capture** browser extension (`browser-extension/`, 0.3.0). It replaces
  the earlier Video Bridge and Video Capture extensions. The Obsidian REST token now stays on the
  device instead of syncing with the browser profile, and notes saved through the REST API into a
  subfolder keep the folder path.

## 2.4.2

Security and community-directory readiness release.

- Hardened the bundled n8n path against untrusted URL and local-file input, removed shell command
  interpolation of webhook fields, canonicalized supported video paths, confined uploads to safe
  root-level filenames, and removed disabled TLS verification from media commands.
- Required unbound n8n Header Auth credentials for the public webhook and optional Gemini Vision
  request; added matching per-profile plugin headers and removed API keys from URL parameters.
- Bound the bundled Docker service to the host loopback interface and updated its pinned n8n image
  from 2.23.4 to 2.35.7 after upstream security advisories. Pinned yt-dlp to 2026.8.19, restricted
  n8n file roots, blocked node environment access, and disabled n8n diagnostics.
- Removed dynamic `innerHTML` rendering, rejected unsafe backend evidence links, restricted inline
  covers to trusted platform media hosts, and neutralized model-authored Markdown embeds before
  preview or managed-note insertion.
- Bound Worker asset downloads to the active configured loopback origin and fixed asset path with
  redirects disabled; backend-asserted Vault asset paths are discarded and trusted paths are bound
  to the plugin-recorded media root. Reader now auto-loads only existing media files inside the
  current vault.
- Corrected command IDs so Obsidian can apply its own plugin prefix. Users who assigned hotkeys in a
  manually installed 2.4.1 build need to assign those shortcuts once more after updating.
- Removed unpublished versions from `versions.json`, preventing Obsidian from selecting a release
  tag that does not exist when resolving compatibility.
- Added explicit network, external-file, account, and payment-boundary disclosures; redacted
  Webhook secrets from diagnostics and stopped URL-expansion debug output from printing source URLs.
- Added pull-request CI and automated checks for manifest alignment, command IDs, release tags, and
  policy disclosures.

## 2.4.1

Turns the sidebar redesign into an evidence-aware video knowledge workflow.

- Added versioned local knowledge artifacts with timed transcript segments, evidence-backed claims,
  visual references, provenance, stable identifiers, and managed Markdown blocks that preserve
  user-authored content.
- Added a synchronized reader for local media and YouTube, transcript-to-time seeking, persistent
  highlights, and accessible keyboard controls. Bilibili supports click-to-seek but does not claim
  automatic playback tracking.
- Added `quick`, `evidence`, and `deep-visual` processing depths with truthful backend degradation.
  The bundled n8n workflow supports evidence depth; deep visual requires a separately deployed
  compatible Worker, ffmpeg, and a configured visual model.
- Added automatic and manual routing for course, interview, tutorial, news, meeting, review, and
  general content, with route-specific output contracts.
- Added transparent watch / skim / skip attention assessment, bounded must-watch and skippable
  ranges, and explicit limitations when Vault relevance or timed evidence is unavailable.
- Added incremental YouTube playlist and Bilibili collection course manifests with deduplication,
  ordering, deterministic adjacent-lesson dependencies, missing lesson-number gaps, retained
  progress, and pending-note import without automatic model calls. This does not infer semantic
  prerequisite concepts.
- Added a review-gated multi-video Claim Lab and a local cross-modal search index over transcripts,
  OCR, screen text, visual descriptions, metadata, and claims.
- Added local flashcard and question review with attempts, confidence, mastery, due scheduling, and
  links back to source evidence.
- Added offline-first `obsidian://video-summary` capture, managed Obsidian Base views, and validated
  reprocessing from local reproducibility manifests without reacquiring the source.
- Declared desktop-only support for the file and local-backend workflow. The core plugin can load
  from Obsidian 1.4.0; generated `.base` views require Obsidian 1.9.10 or newer with Bases enabled.
- Added platform-cover loading and metadata/status reconciliation so newly added supported links can
  populate library covers after metadata is available.
- Generalized the public n8n prompts so the distributed workflow contains no private user profile
  or unsupported frame-analysis instruction. Instance-specific ASR workflow IDs are replaced by an
  explicit setup placeholder and public subworkflow contract.
- Expanded automated coverage to 143 plugin/workflow tests and added release packaging/version
  validation. Local Obsidian UI acceptance was performed offline; online platform playback,
  playlist import, n8n end-to-end processing, and live visual-model calls remain integration checks.

## 2.4.0

Implements the media-library sidebar design.

- Sidebar: video thumbnails (76×44 job cards, 44×26 rows) with a platform colour bar and duration
  badge, placeholder stripes when no cover is available. `NoteIndex` now reads `cover` / `image` /
  `thumbnail` / `video_cover` and `video_duration` from frontmatter.
- Status dots became status pills, and the pills are actions: a failed row's pill re-runs the job
  without cache, a library row's pill filters the list to that status.
- Job cards are cards with the progress bar welded to the bottom edge; review cards carry
  preview / write / discard inline.
- Header shows a backend status pill (click to test), the input became a card with pill config
  chips, and the primary button is a 36px gradient.
- Panel tabs and the detail sub-tabs are segmented controls. Detail gained a 110px cover banner,
  a meta pill row, a green write-summary card, and collapsed six flat buttons into
  primary + more menu + discard.
- Settings page: gradient app badge header with backend pill, segmented tabs, one card per section
  with lucide icons instead of emoji headings, and the install check is a three-up status grid.
- Batch modal: segmented mode switch, five filter rows compressed to one, quick-select chips with a
  live selected counter, custom checkboxes, a "last batch" success/failure bar derived from
  history, and a footer with concurrency control plus a counted primary button. It now reads the
  note index instead of re-scanning the vault.
- Stylesheet gained a token layer (`--vs-card`, `--vs-chip`, `--vs-accent-*`, status tints, platform
  colours) derived entirely from Obsidian theme variables, so light and dark both work.

## 2.3.1

Fixes the reason 2.3.0 looked like a pile of gray boxes.

- Every control selector is now prefixed with `.video-summary-view`. Themes commonly style
  `button:not(.clickable-icon)` (specificity 0-1-1), which beat the plain single-class selectors in
  2.3.0, so icon buttons, chips, and the primary button were all repainted as default theme buttons.
- Grouping now uses whitespace and hairlines instead of stacked gray fills: the context strip is a
  left rule, detail stats are one wrapped meta line instead of three cards, the error block is a
  tinted panel with a red left border instead of a saturated red slab, and row actions appear on
  hover (always visible on touch devices).

## 2.3.0

Sidebar rewrite. The panel is now four layers: action bar, job stream, note library, detail.

- Jobs are first-class: queued/running/failed work lives in a store on the plugin, survives closing
  the panel, and shows stage, elapsed time, cancel, and retry. Progress stages are reported only by
  backends that expose job status (Codex worker); the n8n webhook is a single request, so the card
  says so instead of faking stages.
- One smart input replaces the single/multi/JSON radio group: URLs, multi-line batches, local file
  names, pasted transcripts, and webhook JSON are detected from the content.
- Settings moved into inline chips (mode, language, model, webhook, output folder) with a popover.
- Optional preview before write: results can be inspected (summary, transcript, metadata, raw JSON)
  and then written to the note, sent to a new note, or discarded.
- Failure reasons are recorded and displayed. History entries now carry the error message, source
  URL, platform, and duration.
- The note library is index-backed with incremental updates instead of a full vault scan on every
  render, filters by status chips, and renders in pages.
- Commands and the batch runner now go through the same job queue, so command-triggered work shows
  up in the panel.
- Visual pass: lucide icons instead of emoji, Obsidian theme variables everywhere, no hardcoded
  colors and no `!important`. Stylesheet went from 3610 to about 2200 lines.
- Removed the orphaned root `VideoSummaryModal.ts` and the duplicate render paths in the old view.
- `minAppVersion` raised to 1.4.0 because the view uses `MarkdownRenderer.render`.

## 2.2.0

- Split processing history into `history.json` so `data.json` stops growing without bound.
- Added backend preflight checks, a cookies manager, `obsidian://video-summary` protocol handling,
  and automatic short-link expansion.

## 2.1.4

- Added Bilibili cookie support with the expected `bilibili_cookies.txt` filename.
- Added Bilibili browser-like `yt-dlp` request headers in the bundled workflow.
- Updated Docker build guidance so `yt-dlp` can be refreshed when Bilibili returns HTTP 412.
- Made Bilibili metadata lookup failures easier to recover from during processing.

## 2.1.3

- Added visible Codex worker job routing and dashboard entry support.
- Improved backend connection testing.
- Added file picker support for multi-file local processing.
- Cleaned public documentation, repository metadata, and release guidance.
- Added governance files for license, contribution, security, launch, and release automation.

## 2.1.2

- Added cache management and repeated URL reuse.
- Reduced unnecessary repeated processing for the same URL and mode.

## 2.1.1

- Added real-time batch processing.
- Improved error isolation so one failed file does not block the whole queue.

## 2.1.0

- Initial public feature set with video note processing, transcript extraction, metadata update, settings, and batch commands.
