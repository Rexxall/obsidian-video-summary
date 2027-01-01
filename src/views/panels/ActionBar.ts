import { TFile, TFolder, setIcon } from 'obsidian';
import { ViewContext } from '../context';
import {
  iconButton,
  languageLabel,
  modeLabel,
  plainButton,
  platformText,
  segmented,
  showMenu,
  statusMeta,
  textButton,
  toast,
} from '../ui';
import { platformLabel } from '../../core/NoteIndex';
import {
  expandParts,
  isAbsoluteLocalPath,
  oneTranscriptForManyVideos,
  parseInput,
} from '../../core/InputParser';
import { localFilesField } from '../../core/NoBackendPaths';
import {
  MAX_SUBTITLE_BYTES,
  isSubtitleFileName,
  keepsSubtitleText,
  mayCarrySubtitles,
  splitSubtitleFiles,
  subtitleTitle,
  subtitleTranscript,
} from '../../core/SubtitleFile';
import {
  QUESTION_MAX,
  cleanQuestion,
  keepsQuestionDraft,
  questionAskable,
  unaskedText,
  withQuestion,
} from '../../core/LiteQuestion';
import { revealNoBackendCard } from './NoBackendCard';
import { ConfirmModal } from '../../modals/ConfirmModal';
import { FolderSelectModal } from '../../modals/FolderSelectModal';
import { RequestedContentType } from '../../types';
import { VideoUtils } from '../../utils/VideoUtils';
import { liveJobForNote, noteDisplayStatus } from '../noteStatus';
import { knows, part, redrawPart } from '../redraw';

import { fire } from '../../utils/fire';
import { contentTypeLabel } from '../../utils/labels';
import { interfaceLanguage, tr } from '../../utils/i18n';
import { BackendHealthModal } from '../BackendHealthModal';
import { faultReason, statusClass, statusWord } from '../backendText';

/** “选项”行右侧的摘要：只要文稿 / 总结（极速）/ 证据（保留时间轴），再加学习卡。 */
function optionsSummary(ctx: ViewContext): string {
  const { defaultMode, defaultProcessingDepth, generateLearningArtifacts } = ctx.plugin.settings;
  const mode =
    defaultMode === 'transcript-only'
      ? tr('只要文稿', 'Transcript only', '文字起こしのみ')
      : defaultMode !== 'summary'
        ? modeLabel(defaultMode)
        : defaultProcessingDepth === 'quick'
          ? tr('总结', 'Summary', '要約')
          : tr('证据', 'Evidence', '根拠付き');
  return generateLearningArtifacts
    ? `${mode} · ${tr('学习卡', 'Study cards', '学習カード')}`
    : mode;
}

/** Acts on a key press, unless an input method is still composing with it. */
function onKey(
  field: HTMLElement,
  key: string,
  act: () => void,
  when: (event: KeyboardEvent) => boolean = () => true,
) {
  field.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key !== key || !when(event)) return;
    event.preventDefault();
    act();
  });
}

/**
 * 顶部：标题、后端状态，然后是添加框（“开始”在框内）。
 * 模式、学习卡、语言、模型、保存位置收进一行“选项”展开行；少用的命令在标题旁的“···”。
 */
export function renderActionBar(container: HTMLElement, ctx: ViewContext) {
  const { state } = ctx;
  const root = container.createDiv({ cls: 'vs-action-bar' });

  renderHeader(root, ctx);

  // 最上面是添加框，“开始”就在框里右下角
  const box = root.createDiv({ cls: 'vs-add' });
  const input = box.createEl('textarea', {
    cls: 'vs-input',
    attr: {
      rows: '2',
      // Two lines, broken where a phrase ends: the box shows two rows even at 290 px.
      placeholder: tr(
        '粘贴链接（一行一个）或文稿\n音视频可直接拖进来',
        'Paste links or a transcript,\nor drop audio or video',
        'リンクか文字起こしを貼り付け\n音声・動画はドロップで追加',
      ),
      'aria-label': tr('添加视频', 'Add video', '動画を追加'),
    },
  });
  input.value = state.inputDraft;
  input.addEventListener('input', () => {
    state.inputDraft = input.value;
    fitHeight(input, 32, 140);
  });
  fitHeight(input, 32, 140);
  // Only the light tier writing a summary answers the question; elsewhere it is not offered.
  // The typed question stays in the view's state, so it is back when the mode is.
  const askable = questionAskable(ctx.plugin.liteReady(), ctx.plugin.settings.defaultMode);
  const questionOut = askable && (state.questionOpen || !!state.questionDraft?.trim());
  const question = questionOut ? renderQuestionField(box, ctx) : null;
  const boxBar = box.createDiv({ cls: 'vs-add-bar' });
  if (askable) {
    const ask = iconButton(
      boxBar,
      'message-circle-question',
      tr('带着一个问题看这个视频', 'Bring a question to this video', 'この動画に問いを持って臨む'),
      () => {
        state.questionOpen = !questionOut;
        if (!state.questionOpen) state.questionDraft = '';
        state.questionNote = '';
        // Focused by this view's own field once drawn, not by the first one in the window.
        state.questionFocus = state.questionOpen;
        ctx.renderAll();
      },
      'vs-add-ask',
    );
    ask.setAttr('aria-pressed', String(questionOut));
    ask.toggleClass('is-active', questionOut);
  }
  iconButton(
    boxBar,
    'folder-open',
    tr('选择本机音视频', 'Choose a local audio or video file', 'この PC の音声・動画を選ぶ'),
    () => pickLocalFiles(ctx, input),
    'vs-add-file',
  );
  const start = tr('开始', 'Start', '開始');
  const submitBtn = plainButton(
    boxBar,
    start,
    async () => {
      submitBtn.disabled = true;
      try {
        state.pasteFromCard = false;
        await submit(ctx, input, advancedFields, question);
      } finally {
        submitBtn.disabled = false;
      }
    },
    'vs-primary-btn',
  );
  bindDrop(box, ctx, input, false);

  // 模式、学习卡和其余默认值收进一行“选项”展开行，右侧写当前选择
  const fold = root.createDiv({ cls: `vs-fold${state.advancedOpen ? ' is-open' : ''}` });
  const foldToggle = plainButton(
    fold,
    '',
    () => {
      state.advancedOpen = !state.advancedOpen;
      ctx.renderAll();
    },
    'vs-fold-toggle',
    { 'aria-expanded': String(state.advancedOpen) },
  );
  foldToggle.createSpan({ text: tr('选项', 'Options', 'オプション'), cls: 'vs-fold-title' });
  foldToggle.createSpan({ cls: 'vs-fold-value', text: optionsSummary(ctx) });
  setIcon(foldToggle.createSpan({ cls: 'vs-fold-chevron' }), 'chevron-right');
  const foldBody = fold.createDiv({ cls: 'vs-fold-body' });

  renderOptions(foldBody, ctx);
  const advancedFields = renderAdvanced(renderSources(foldBody, ctx), ctx, input);
  // Sent here from the no-backend card: the Start at the top is scrolled away, so one more sits
  // under the transcript field until the next Start.
  if (state.pasteFromCard) {
    const press = () => submitBtn.click();
    const again = plainButton(root, start, press, 'vs-primary-btn vs-transcript-start');
    advancedFields.transcript.insertAdjacentElement('afterend', again);
  }

  renderContextStrip(root, ctx);

  onKey(
    input,
    'Enter',
    () => submitBtn.click(),
    (event) => event.metaKey || event.ctrlKey,
  );
  // The question is one line: Enter starts, like the add box's ⌘/Ctrl+Enter, and never breaks it.
  if (question) onKey(question, 'Enter', () => submitBtn.click());
}

/**
 * The question under the add box: one line that wraps as it grows, so the whole question (and its
 * placeholder) stays readable at 290 px. Escape on an empty field puts it away.
 */
function renderQuestionField(box: HTMLElement, ctx: ViewContext): HTMLTextAreaElement {
  const { state } = ctx;
  const field = box.createEl('textarea', {
    cls: 'vs-question',
    attr: {
      rows: '1',
      maxlength: String(QUESTION_MAX),
      enterkeyhint: 'go',
      placeholder: tr(
        '想从这个视频知道什么？',
        'What do you want to know from this video?',
        'この動画から何を知りたい？',
      ),
      'aria-label': tr('我的问题', 'My question', '私の問い'),
    },
  });
  field.value = state.questionDraft || '';
  showQuestionNote(field, state.questionNote || '');
  const fit = () => fitHeight(field);
  field.addEventListener('input', () => {
    state.questionDraft = field.value;
    if (state.questionNote) {
      state.questionNote = '';
      showQuestionNote(field, '');
    }
    fit();
  });
  // Laid out only once it is in the view; measure then.
  activeWindow.requestAnimationFrame(() => {
    fit();
    if (state.questionFocus) {
      state.questionFocus = false;
      field.focus();
    }
  });
  const putAway = () => {
    state.questionOpen = false;
    ctx.renderAll();
  };
  onKey(field, 'Escape', putAway, () => !field.value);
  return field;
}

/** The line right under the question field saying which items went without it; '' removes it. */
function showQuestionNote(field: HTMLTextAreaElement, text: string) {
  const next = field.nextElementSibling;
  let note = next?.hasClass('vs-question-note') ? next : null;
  if (!text) {
    note?.remove();
    return;
  }
  note ??= field.insertAdjacentElement(
    'afterend',
    createDiv({ cls: 'vs-question-note', attr: { role: 'status' } }),
  );
  note?.setText(text);
}

/**
 * 拖进来的本机文件只取文件名：后端（docker/n8n）只认 uploads 目录里的文件名。
 * 字幕和文稿文件（.srt / .vtt / .txt）例外：在本机读出内容，填进「手动文稿」，轻量档不用后端就能处理。
 * 从 Obsidian 文件列表拖来的库内字幕也一样；库内的音视频照旧不拦。
 *
 * The transcript field takes subtitle files only. Other drags (media, text) are not touched there, so
 * the field behaves as a plain one for them.
 */
function bindDrop(
  el: HTMLElement,
  ctx: ViewContext,
  input: HTMLTextAreaElement,
  subtitlesOnly: boolean,
) {
  el.addEventListener('dragover', (event) => {
    const data = event.dataTransfer;
    const takes = subtitlesOnly
      ? mayCarrySubtitles(Array.from(data?.items || []))
      : data?.types.includes('Files');
    if (!takes && !draggedVaultSubtitles(ctx).length) return;
    event.preventDefault();
    el.addClass('is-drop');
  });
  el.addEventListener('dragleave', () => el.removeClass('is-drop'));
  el.addEventListener('drop', (event) => {
    el.removeClass('is-drop');
    const fromVault = draggedVaultSubtitles(ctx);
    const files = namedFiles(event.dataTransfer?.files);
    const takes = subtitlesOnly ? files.some(({ name }) => isSubtitleFileName(name)) : files.length;
    if (!fromVault.length && !takes) return;
    event.preventDefault();
    if (fromVault.length || subtitlesOnly) event.stopPropagation();
    if (!fromVault.length) {
      takeFiles(ctx, input, files);
      return;
    }
    const sources = fromVault.map((file) => ({
      name: file.name,
      size: file.stat.size,
      read: () => ctx.plugin.app.vault.readBinary(file),
    }));
    void loadSubtitleFile(ctx, sources, input.closest('.video-summary-view'));
  });
}

function namedFiles(files: FileList | null | undefined): File[] {
  return Array.from(files || []).filter((file) => !!file.name);
}

/** Subtitle files go into the transcript field; the rest are filled in by name, as before. */
function takeFiles(ctx: ViewContext, input: HTMLTextAreaElement, files: File[]) {
  const { subtitles, others } = splitSubtitleFiles(files);
  if (others.length) {
    // 浏览器只给得到文件名，不给完整路径；n8n/docker 场景本来也只认 uploads 里的文件名
    const names = others.map((file) => file.name);
    input.value = [input.value.trim(), ...names].filter(Boolean).join('\n');
    ctx.state.inputDraft = input.value;
    input.dispatchEvent(new Event('input'));
    toast(
      `已填入 ${names.length} 个文件名，确认它们在后端可访问的目录里`,
      `Filled in ${names.length} file names; make sure they are in a folder the backend can read`,
      `${names.length} 件のファイル名を入れました。バックエンドが読めるフォルダにあるか確認してください`,
    );
  }
  if (subtitles.length) {
    const sources = subtitles.map((file) => ({
      name: file.name,
      size: file.size,
      read: () => file.arrayBuffer(),
    }));
    void loadSubtitleFile(ctx, sources, input.closest('.video-summary-view'));
  }
}

/** Subtitle files being dragged from Obsidian's own file list (not from Finder). */
function draggedVaultSubtitles(ctx: ViewContext): TFile[] {
  const drag = (ctx.plugin.app as unknown as { dragManager?: { draggable?: unknown } }).dragManager
    ?.draggable as { type?: string; file?: unknown; files?: unknown[] } | null;
  if (!drag) return [];
  const files = drag.type === 'file' ? [drag.file] : drag.type === 'files' ? drag.files || [] : [];
  return files.filter(
    (file): file is TFile => file instanceof TFile && isSubtitleFileName(file.name),
  );
}

interface SubtitleSource {
  name: string;
  size: number;
  read: () => Promise<ArrayBuffer>;
}

/** Reads one subtitle file into the transcript field; the field's label shows the file's name. */
async function loadSubtitleFile(ctx: ViewContext, sources: SubtitleSource[], view: Element | null) {
  const [source] = sources;
  if (!source) return;
  if (source.size > MAX_SUBTITLE_BYTES) {
    toast(
      `${source.name} 太大，不像字幕文件`,
      `${source.name} is too large for a subtitle file`,
      `${source.name} は字幕ファイルにしては大きすぎます`,
    );
    return;
  }
  let text = '';
  try {
    text = subtitleTranscript(source.name, await source.read()).trim();
  } catch (error) {
    console.warn('[Video Summary] 读取字幕文件失败', source.name, error);
  }
  if (!text) {
    toast(
      `${source.name} 是空的或读不出来`,
      `${source.name} is empty or cannot be read`,
      `${source.name} は空か、読み込めません`,
    );
    return;
  }
  const draft = ctx.state.transcriptDraft;
  if (draft.trim() && draft !== ctx.state.transcriptFileText) {
    const replace = await new Promise<boolean>((resolve) => {
      new ConfirmModal(
        ctx.plugin.app,
        tr('替换手动文稿？', 'Replace manual transcript?', '手動の文字起こしを置き換えますか？'),
        tr(
          '框里改过的内容会被替换。',
          'Your edits in the box will be replaced.',
          '入力欄で編集した内容が置き換わります。',
        ),
        resolve,
        tr('替换', 'Replace', '置き換える'),
      ).open();
    });
    if (!replace || draft !== ctx.state.transcriptDraft) return;
  }
  Object.assign(ctx.state, {
    transcriptDraft: text,
    transcriptFile: source.name,
    transcriptFileText: text,
    advancedOpen: true,
    sourcesOpen: true,
  });
  // The transcript field sits low in the options, away from the Start at the top: put a Start
  // under it (as Paste a transcript on the no-backend card does) and bring it into view.
  ctx.state.pasteFromCard = true;
  ctx.renderAll();
  view?.querySelector('.vs-transcript-start')?.scrollIntoView({ block: 'center' });
  if (sources.length > 1) {
    toast(
      `一次处理一个字幕文件，先用 ${source.name}`,
      `One subtitle file at a time; using ${source.name}`,
      `字幕ファイルは 1 つずつ処理します。${source.name} を使います`,
    );
  }
}

function renderHeader(root: HTMLElement, ctx: ViewContext) {
  const header = root.createDiv({ cls: 'vs-header' });
  header.createSpan({
    text: tr('视频总结', 'Video summary', 'Video Summary'),
    cls: 'vs-header-title',
  });
  iconButton(
    header,
    'more-horizontal',
    tr('更多', 'More', 'その他'),
    (event) => showMoreMenu(ctx, event),
    'vs-header-more',
  );

  renderBackendLine(root, ctx);
}

/**
 * 后端状态行：点 + 一个词；离线时写原因，右边是“启动后端”。点这一行开体检面板。
 * 跟着 BackendMonitor 自己更新，不重画整个顶部，输入框里打了一半的内容不受影响。
 */
function renderBackendLine(root: HTMLElement, ctx: ViewContext) {
  const { backend } = ctx.plugin;
  const line = root.createDiv({ cls: 'vs-backend-row' });
  const checkUp = () => new BackendHealthModal(ctx.plugin.app, ctx.plugin).open();
  const status = plainButton(line, '', checkUp, 'vs-backend-line');
  const dot = status.createSpan({ cls: 'vs-backend-dot' });
  // The state word never truncates; only the reason after it does (see styles.css).
  const label = status.createSpan({ cls: 'vs-backend-word' });
  const because = status.createSpan({ cls: 'vs-backend-reason' });
  const start = plainButton(
    line,
    tr('启动后端', 'Start backend', 'バックエンドを起動'),
    () => backend.start(),
    'vs-backend-start',
    {
      'aria-label': tr(
        '打开 Docker 并启动后端容器',
        'Open Docker and start the backend container',
        'Docker を開いてバックエンドのコンテナを起動します',
      ),
    },
  );

  const paint = () => {
    const snapshot = backend.monitor.snapshot();
    const lite = ctx.plugin.liteReady();
    const fault = snapshot.diagnosis?.fault;
    dot.className = `vs-backend-dot ${statusClass(snapshot, lite)}`;
    const state = statusWord(snapshot, lite);
    const word = tr(`后端${state}`, `Backend ${state}`, `バックエンド：${state}`);
    const reason =
      snapshot.status === 'offline' && fault !== 'not-configured'
        ? faultReason(snapshot.diagnosis, backend.endpoint())
        : snapshot.status === 'starting'
          ? snapshot.step || ''
          : '';
    // "Backend not set up · light tier ready" breaks at the dot when the panel is too narrow
    // for one line, instead of losing its end.
    label.empty();
    const parts = word.split(' · ');
    parts.forEach((part, i) =>
      label.createSpan({ cls: 'vs-backend-part', text: i < parts.length - 1 ? `${part} ·` : part }),
    );
    because.setText(reason ? `· ${reason}` : '');
    because.toggle(!!reason);
    const text = reason ? `${word} · ${reason}` : word;
    status.setAttr(
      'aria-label',
      tr(
        `${text}，打开后端体检`,
        `${text}; open the backend check-up`,
        `${text}。バックエンドの診断を開く`,
      ),
    );
    start.toggle(backend.canStart() && snapshot.status === 'offline' && fault === 'unreachable');
  };
  paint();
  const follow = (subscribe: (listener: () => void) => () => void, onChange: () => void) => {
    const off = subscribe(() => {
      if (line.isConnected) onChange();
      else off();
    });
    ctx.registerHeaderCleanup(off);
  };
  follow((listener) => backend.monitor.subscribe(listener), paint);
  follow(
    (listener) => ctx.plugin.onLiteReadyChange(listener),
    () => {
      paint();
      if (ctx.plugin.jobs.getActive().length) ctx.refresh();
    },
  );

  // 侧栏打开时顺手看一眼；一分钟内查过就不再发请求
  void backend.monitor.check(60_000);
}

/** “···”：不常用但保留的入口，都转给已有命令 */
function showMoreMenu(ctx: ViewContext, event: MouseEvent) {
  const { app, manifest } = ctx.plugin;
  const { commands } = app as unknown as {
    commands?: { executeCommandById(id: string): boolean };
  };
  const entries: Array<[id: string, icon: string, title: string]> = [
    ['batch', 'list-plus', tr('批量处理视频', 'Batch process videos', '動画を一括処理')],
    [
      'process-all-pending',
      'zap',
      tr('处理所有待处理视频', 'Process all pending videos', '未処理の動画をすべて処理'),
    ],
    [
      'learning-review-due',
      'brain',
      tr('复习到期的学习卡', 'Review due learning cards', '期限の来た学習カードを復習'),
    ],
    [
      'memory-search',
      'search',
      tr(
        '搜索跨模态视频记忆',
        'Search video memory across media',
        'メディアをまたいで動画の記憶を検索',
      ),
    ],
    [
      'claim-lab',
      'flask-conical',
      tr('多视频论点实验室', 'Multi-video claim lab', '複数動画の主張ラボ'),
    ],
    [
      'generate-base',
      'table',
      tr(
        '生成或更新视频库 Base',
        'Create or update the video library Base',
        '動画ライブラリの Base を作成・更新',
      ),
    ],
    ['test-connection', 'plug', tr('测试处理后端', 'Test the backend', 'バックエンドをテスト')],
  ];
  showMenu(event, [
    ...entries.map(([id, icon, title]) => ({
      title,
      icon,
      onClick: () => void commands?.executeCommandById(`${manifest.id}:${id}`),
    })),
    {
      title: tr('插件设置', 'Plugin settings', 'プラグインの設定'),
      icon: 'settings',
      onClick: () => openSettings(ctx),
    },
  ]);
}

export function openSettings(ctx: ViewContext) {
  const { setting } = ctx.plugin.app as unknown as {
    setting?: { open(): void; openTabById(id: string): void };
  };
  setting?.open();
  setting?.openTabById(ctx.plugin.manifest.id);
}

/** Brings the current-note row up to date in place; the box above it keeps its text and focus. */
export function refreshContextStrip(header: HTMLElement, ctx: ViewContext) {
  const shown = header.querySelector<HTMLElement>('.vs-context-strip');
  const host = createDiv();
  renderContextStrip(host, ctx);
  const fresh = host.firstElementChild as HTMLElement | null;
  if (!fresh) shown?.remove();
  else if (shown) redrawPart(shown, fresh);
  else header.querySelector('.vs-action-bar')?.appendChild(fresh);
}

/** 当前笔记上下文条：侧栏里直接看到正在编辑的这篇处于什么状态 */
function renderContextStrip(root: HTMLElement, ctx: ViewContext) {
  const activeFile = ctx.plugin.app.workspace.getActiveFile();
  if (!activeFile || activeFile.extension !== 'md') return;

  const entry = ctx.plugin.noteIndex.get(activeFile.path);
  const frontmatter = ctx.plugin.app.metadataCache.getFileCache(activeFile)?.frontmatter;
  const isVideoNote = entry !== undefined || VideoUtils.isVideoNoteFromFrontmatter(frontmatter);
  // 示例笔记没有来源可重跑，不显示这一条
  if (!isVideoNote || frontmatter?.video_summary_demo === true) return;

  const status = entry ? noteDisplayStatus(entry, ctx.plugin.jobs) : 'pending';
  const meta = statusMeta(status);
  const strip = part(root.createDiv({ cls: 'vs-context-strip' }));
  setIcon(strip.createDiv({ cls: 'vs-context-icon' }), 'file-text');

  const body = strip.createDiv({ cls: 'vs-context-body' });
  body.createDiv({ text: activeFile.basename, cls: 'vs-context-title' });
  const sub = body.createDiv({ cls: 'vs-context-sub' });
  sub.createSpan({ text: tr('当前笔记 · ', 'Current note · ', '現在のノート · ') });
  sub.createSpan({ text: meta.label, cls: `vs-state-text ${meta.cls}` });
  if (entry?.platform) {
    sub.createSpan({ text: ' · ' });
    platformText(sub, entry.platform, platformLabel(entry.platform));
  }

  const liveJob = entry && liveJobForNote(ctx.plugin.jobs, entry.path);
  const action = (label: string, onClick: () => void) =>
    knows(
      textButton(strip, label, onClick, 'vs-context-action'),
      activeFile.path,
      entry?.artifactId,
      liveJob?.id,
    );
  if (entry?.artifactId && status === 'success') {
    const { path, artifactId } = entry;
    action(tr('陪读', 'Read along', '同期して読む'), () =>
      ctx.openDetail({ kind: 'note', path, artifactId }),
    );
  }
  if (status === 'review' && liveJob) {
    action(tr('确认', 'Confirm', '確定'), () => ctx.openDetail({ kind: 'job', id: liveJob.id }));
  } else if (status !== 'running' && status !== 'queued') {
    action(
      status === 'success' || status === 'interrupted'
        ? tr('重跑', 'Run again', 'もう一度実行')
        : tr('处理', 'Process', '処理する'),
      fire(async () => {
        await ctx.plugin.jobService.submitRerun(activeFile, ctx.submitOptions());
        ctx.state.tab = 'jobs';
        ctx.renderPanels();
      }),
    );
  }
}

/** “选项”展开行里的默认值：一行一个，标签在左，当前值在右 */
function renderOptions(container: HTMLElement, ctx: ViewContext) {
  const { plugin } = ctx;
  const { settings } = plugin;
  type Settings = typeof settings;
  /** Keeps a changed default: first for the requests that carry it, then on disk. */
  const keep = async (
    changes: Partial<Settings>,
    forRequests?: Parameters<typeof plugin.api.setAnalysisDefaults>[0],
  ) => {
    Object.assign(settings, changes);
    if (forRequests) plugin.api.setAnalysisDefaults(forRequests);
    await plugin.saveSettings();
  };
  const row = (label: string) => {
    const el = container.createDiv({ cls: 'vs-opt' });
    el.createSpan({ text: label, cls: 'vs-opt-label' });
    return el.createDiv({ cls: 'vs-opt-value' });
  };
  const choice = <T extends string>(
    label: string,
    options: Array<[value: T, label: string]>,
    active: T,
    onSelect: (value: T) => Promise<void>,
  ) =>
    segmented<T>(
      row(label),
      options.map(([value, text]) => ({ value, label: text })),
      active,
      fire(async (value) => {
        await onSelect(value);
        ctx.renderAll();
      }),
    );
  const dropdown = (
    label: string,
    options: Array<[value: string, label: string]>,
    active: string,
    onSelect: (value: string) => Promise<void>,
  ) => {
    const select = row(label).createEl('select', { cls: 'dropdown' });
    options.forEach(([value, text]) => select.createEl('option', { text, attr: { value } }));
    select.value = active;
    select.addEventListener(
      'change',
      fire(() => onSelect(select.value)),
    );
  };

  choice(
    tr('处理方式', 'Processing mode', '処理方法'),
    (['summary', 'transcript-only', 'info-only'] as const).map((mode) => [mode, modeLabel(mode)]),
    settings.defaultMode,
    (defaultMode) => keep({ defaultMode }),
  );
  choice(
    tr('理解深度', 'Depth', '深さ'),
    [
      ['quick', tr('极速', 'Fast', '高速')],
      ['evidence', tr('证据', 'Evidence', '根拠付き')],
    ],
    settings.defaultProcessingDepth,
    (depth) => keep({ defaultProcessingDepth: depth }, { processingDepth: depth }),
  );
  choice(
    tr('输出语言', 'Output language', '出力言語'),
    (['zh', 'en', 'ja'] as const).map((language) => [language, languageLabel(language)]),
    settings.defaultLanguage,
    (defaultLanguage) => keep({ defaultLanguage }),
  );
  dropdown(
    tr('内容类型', 'Content type', '内容の種類'),
    [
      ['auto', tr('自动识别', 'Auto-detect', '自動判定')],
      ...['course', 'interview', 'tutorial', 'news', 'meeting', 'review', 'general'].map(
        (type): [string, string] => [type, contentTypeLabel(type)],
      ),
    ],
    settings.defaultContentType,
    (value) => {
      const contentType = value as RequestedContentType;
      const autoRoute = contentType === 'auto';
      return keep(
        { defaultContentType: contentType, autoRouteContent: autoRoute },
        { contentType, autoRoute },
      );
    },
  );

  const folder = settings.outputFolder || tr('当前文件夹', 'Current folder', '現在のフォルダ');
  const pickFolder = () => {
    const folders = plugin.app.vault
      .getAllLoadedFiles()
      .filter((file) => file instanceof TFolder)
      .map((file) => file.path)
      .sort();
    new FolderSelectModal(
      plugin.app,
      folders,
      fire(async (outputFolder: string) => {
        await keep({ outputFolder });
        ctx.renderAll();
      }),
    ).open();
  };
  plainButton(
    row(tr('保存位置', 'Save to', '保存先')),
    folder.length <= 22 ? folder : `…${folder.slice(-20)}`,
    pickFolder,
    'vs-link-btn',
    { title: folder },
  );

  const profiles = settings.webhookProfiles || [];
  if (profiles.length > 1) {
    dropdown(
      tr('处理后端', 'Backend', 'バックエンド'),
      profiles.map((profile) => [profile.id, profile.name || profile.url]),
      settings.activeWebhookId || profiles[0].id,
      async (id) => {
        await plugin.setActiveWebhook(id, { silent: false });
        ctx.renderAll();
      },
    );
  }

  const toggles = container.createDiv({ cls: 'vs-opt-checks' });
  const check = (
    label: string,
    title: string,
    value: boolean,
    onChange: (value: boolean) => unknown,
  ) => {
    const el = toggles.createEl('label', { cls: 'vs-check', attr: title ? { title } : {} });
    const box = el.createEl('input', { attr: { type: 'checkbox' } });
    box.checked = value;
    el.createSpan({ text: label });
    box.addEventListener(
      'change',
      fire(() => onChange(box.checked)),
    );
  };
  check(
    tr('学习卡', 'Learning cards', '学習カード'),
    '',
    settings.generateLearningArtifacts,
    async (value) => {
      await keep({ generateLearningArtifacts: value }, { generateLearning: value });
      ctx.renderAll();
    },
  );
  // Only shown with learning cards on; off by default, so their notes stay as they were.
  if (settings.generateLearningArtifacts) {
    check(
      tr('简答题', 'Short answers', '記述問題'),
      '',
      settings.learningSelfTestQuestions,
      (value) => keep({ learningSelfTestQuestions: value }),
    );
  }
  check(
    tr('先预览再写入', 'Preview before writing', '書き込む前にプレビュー'),
    tr(
      '结果先预览，确认后才写入笔记',
      'Show the result first and write the note only after you confirm',
      '結果を先に表示し、確認してからノートに書き込みます',
    ),
    settings.previewBeforeWrite === true,
    (value) => keep({ previewBeforeWrite: value }),
  );
  check(
    tr('观看判断', 'Watch verdict', '視聴判定'),
    tr(
      '输出值得看、建议略读或可以跳过',
      'Say whether it is worth watching, worth skimming or skippable',
      '全部見るか、要所だけ見るか、飛ばしてよいかを判定します',
    ),
    settings.attentionAssessmentEnabled,
    (value) => keep({ attentionAssessmentEnabled: value }, { attentionAssessment: value }),
  );
  check(
    tr('这次跳过缓存', 'Skip cache once', '今回は再処理'),
    tr(
      '强制重新处理，只对本次打开的侧栏有效',
      'Process again from scratch; applies only to this sidebar session',
      '最初から処理し直します。このサイドバーを開いている間だけ有効です',
    ),
    ctx.state.ignoreCache,
    (value) => {
      ctx.state.ignoreCache = value;
    },
  );
}

interface AdvancedFields {
  transcript: HTMLTextAreaElement;
  localFile: HTMLInputElement;
}

/**
 * The less used inputs (transcript, file name, episode range) behind one row of the options. Closed,
 * the row still names what is filled in, because a hidden transcript goes with the next Start.
 */
function renderSources(container: HTMLElement, ctx: ViewContext): HTMLElement {
  const { state } = ctx;
  const press = () => {
    state.sourcesOpen = !state.sourcesOpen;
    paint();
  };
  const toggle = plainButton(container, '', press, 'vs-sources-toggle');
  toggle.createSpan({
    text: tr('文稿、文件和分集', 'Transcript, file, episodes', '文字起こし・ファイル・話数'),
    cls: 'vs-fold-title',
  });
  const filled = toggle.createSpan({ cls: 'vs-fold-value' });
  setIcon(toggle.createSpan({ cls: 'vs-fold-chevron' }), 'chevron-right');
  const body = container.createDiv({ cls: 'vs-sources' });
  const paint = () => {
    const open = !!state.sourcesOpen;
    toggle.toggleClass('is-open', open);
    toggle.setAttr('aria-expanded', String(open));
    body.toggleClass('is-open', open);
    const parts = `${state.partsStart}–${state.partsEnd}`;
    const inside = [
      state.transcriptDraft.trim() && tr('有文稿', 'Transcript', '文字起こし'),
      state.localFileDraft.trim() && tr('有文件', 'File', 'ファイル'),
      state.partsEnabled && tr(`第 ${parts} 集`, `Ep. ${parts}`, `第 ${parts} 話`),
    ];
    filled.setText(open ? '' : inside.filter(Boolean).join(' · '));
  };
  paint();
  return body;
}

function renderAdvanced(
  container: HTMLElement,
  ctx: ViewContext,
  mainInput: HTMLTextAreaElement,
): AdvancedFields {
  const { state } = ctx;
  const transcriptRow = container.createDiv({ cls: 'vs-field' });
  const transcriptLabel = transcriptRow.createEl('label', {
    text: tr('手动文稿', 'Manual transcript', '文字起こし（手動）'),
    cls: `vs-field-label${state.transcriptFile ? ' has-file' : ''}`,
  });
  // A dropped subtitle file: its name next to the label says where the text came from.
  const file = state.transcriptFile;
  const fileTag =
    file && transcriptLabel.createSpan({ cls: 'vs-field-file', text: file, attr: { title: file } });
  const transcript = transcriptRow.createEl('textarea', {
    cls: 'vs-field-input vs-transcript-input',
    attr: {
      rows: '3',
      placeholder: tr(
        '在这里贴视频的文稿',
        "Paste the video's transcript here",
        'ここに動画の文字起こしを貼り付け',
      ),
    },
  });
  transcript.value = state.transcriptDraft;
  // Once the options are open, a second subtitle file is dropped where the first one went.
  bindDrop(transcript, ctx, mainInput, true);
  transcript.addEventListener('input', () => {
    state.transcriptDraft = transcript.value;
    // Emptied, or another text pasted over it: the file's name no longer belongs to this text.
    if (!state.transcriptFile) return;
    if (keepsSubtitleText(state.transcriptFileText || '', transcript.value)) return;
    state.transcriptFile = undefined;
    state.transcriptFileText = undefined;
    if (fileTag) fileTag.remove();
    transcriptLabel.removeClass('has-file');
  });

  const localRow = container.createDiv({ cls: 'vs-field' });
  localRow.createEl('label', {
    text: tr('本地文件', 'Local file', 'ローカルファイル'),
    cls: 'vs-field-label',
  });
  const localFile = localRow.createEl('input', {
    cls: 'vs-field-input vs-local-file-input',
    attr: {
      type: 'text',
      placeholder: tr(
        '例如 lecture-01.mp4，多个用逗号分隔',
        'For example lecture-01.mp4; separate several with commas',
        '例：lecture-01.mp4（複数ならカンマ区切り）',
      ),
    },
  });
  localFile.value = state.localFileDraft;
  localFile.addEventListener('input', () => {
    state.localFileDraft = localFile.value;
  });
  localRow.createDiv({
    text: tr(
      '先把文件放进后端文件夹的 uploads 里，这里只填文件名。',
      "Put the file in the backend's uploads folder first; type only its name here.",
      '先にバックエンドのフォルダの uploads にファイルを入れ、ここにはファイル名だけを入力します。',
    ),
    cls: 'vs-field-hint',
  });
  localFile.addEventListener('blur', () => {
    if (!isAbsoluteLocalPath(localFile.value)) return;
    toast(
      '这看起来是绝对路径。用 docker 时请改填 uploads 里的文件名或相对路径。',
      'This looks like an absolute path. With Docker, use the file name inside uploads or a relative path.',
      '絶対パスのようです。Docker を使う場合は、uploads 内のファイル名か相対パスを入力してください。',
    );
  });

  const partsRow = container.createDiv({ cls: 'vs-field vs-field-inline' });
  const partsToggle = partsRow.createEl('input', {
    attr: { type: 'checkbox', id: 'vs-parts-toggle' },
  });
  partsToggle.checked = state.partsEnabled;
  partsRow.createEl('label', {
    text: tr('按分集范围展开', 'Expand by episode range', 'エピソードの範囲で展開'),
    attr: { for: 'vs-parts-toggle' },
    cls: 'vs-field-label',
  });
  const numberInput = (value: number) =>
    partsRow.createEl('input', {
      cls: 'vs-num-input',
      attr: { type: 'number', min: '1', max: '1000', value: String(value) },
    });
  const partsStart = numberInput(state.partsStart);
  partsRow.createSpan({ text: tr('到', 'to', '〜'), cls: 'vs-field-hint' });
  const partsEnd = numberInput(state.partsEnd);
  const keepParts = () => {
    state.partsStart = parseInt(partsStart.value, 10) || 1;
    state.partsEnd = parseInt(partsEnd.value, 10) || state.partsStart;
  };
  partsStart.addEventListener('input', keepParts);
  partsEnd.addEventListener('input', keepParts);
  partsRow.toggleClass('is-off', !partsToggle.checked);
  partsToggle.addEventListener('change', () => {
    state.partsEnabled = partsToggle.checked;
    partsRow.toggleClass('is-off', !partsToggle.checked);
    if (!partsToggle.checked) return;
    // 链接里带 ?p=N 时，起点自动跟上（旧版的"从当前P往后处理"就是这个意思）
    const url = mainInput.value.match(/https?:\/\/\S+/)?.[0];
    const currentPart = url && VideoUtils.extractCurrentPFromUrl(url);
    if (!currentPart) return;
    partsStart.value = String(currentPart);
    partsEnd.value = String(currentPart + 4);
    keepParts();
  });

  return { transcript, localFile };
}

async function submit(
  ctx: ViewContext,
  input: HTMLTextAreaElement,
  fields: AdvancedFields,
  questionField: HTMLTextAreaElement | null,
) {
  const { state, plugin } = ctx;
  const submitted = { input: input.value, files: fields.localFile.value };
  const raw = submitted.input.trim();
  const transcript = fields.transcript.value.trim();
  const localFiles = submitted.files.trim();

  if (!raw && !transcript && !localFiles) {
    toast(
      '先粘贴一个链接、本地文件名或文稿',
      'Paste a link, a local file name or a transcript first',
      '先にリンク、ローカルファイル名、または文字起こしを貼り付けてください',
    );
    return;
  }

  let drafts = parseInput(raw, { transcript, localFiles, keepPartParam: !state.partsEnabled });

  // Before any expansion, which takes only the first link: a transcript with several links
  // would go to the first one whatever video it belongs to.
  const manyVideos = oneTranscriptForManyVideos(drafts, transcript);
  if (state.partsEnabled && !manyVideos) {
    const url = drafts.find((draft) => draft.source === 'url')?.input.url;
    if (!url) {
      toast(
        '按分集展开需要一条视频链接',
        'Expanding by episode needs a video link',
        'エピソードごとに展開するには動画のリンクが必要です',
      );
      return;
    }
    const start = Math.max(1, state.partsStart);
    const end = Math.max(start, state.partsEnd);
    if (end - start + 1 > 100) {
      toast(
        '一次最多展开 100 集',
        'At most 100 episodes at a time',
        '一度に展開できるのは 100 話までです',
      );
      return;
    }
    drafts = expandParts(url, start, end, { transcript, localFiles });
    if (drafts.length === 0) {
      toast(
        '无法从链接里识别视频 ID，改用逐条链接吧',
        'Cannot find a video ID in the link; use one link per episode instead',
        'リンクから動画 ID が見つかりません。1 話ずつリンクを入れてください',
      );
      return;
    }
    state.partsStart = start;
    state.partsEnd = end;
  }

  if (manyVideos || oneTranscriptForManyVideos(drafts, transcript)) {
    toast(
      '一份手动文稿只能配一个视频。一次只留一个链接，或先清空“手动文稿”。',
      'One manual transcript goes with one video. Keep one link at a time, or empty Manual transcript first.',
      '手動の文字起こしは 1 本の動画にだけ使えます。リンクを 1 つにするか、先に「文字起こし（手動）」を空にしてください。',
      8000,
    );
    return;
  }

  if (drafts.length === 0) {
    toast(
      '没解析出可处理的内容',
      'Nothing to process was found',
      '処理できる内容が見つかりませんでした',
    );
    return;
  }

  // 输入框里打了一小段既不是链接也不是路径的文字，多半是手滑，不该悄悄建一篇"文稿"笔记
  const fromText = drafts.length === 1 && drafts[0].source === 'transcript';
  if (fromText && !transcript && raw && raw.length < 40 && !raw.includes('\n')) {
    toast(
      `"${raw}" 不像链接或文件名。要当作文稿处理，请把内容贴进选项里的「手动文稿」。`,
      `"${raw}" does not look like a link or file name. To process it as a transcript, paste it into "Manual transcript" under the advanced options.`,
      `「${raw}」はリンクやファイル名ではないようです。文字起こしとして処理するなら、オプションの「文字起こし（手動）」に貼り付けてください。`,
      8000,
    );
    return;
  }

  // A dropped subtitle file names its note, instead of the first cue number of the SRT.
  const subtitleFile = state.transcriptFile;
  if (fromText && subtitleFile && keepsSubtitleText(state.transcriptFileText || '', transcript)) {
    drafts[0].title = subtitleTitle(subtitleFile);
    drafts[0].subtitleFile = subtitleFile;
  }

  if (drafts.length > 50) {
    toast('一次最多提交 50 条', 'At most 50 at a time', '一度に送れるのは 50 件までです');
    return;
  }

  const question = cleanQuestion(questionField?.value);
  if (question) drafts = withQuestion(drafts, question);
  state.questionNote = '';

  const waitingBefore = plugin.jobs.waitingForModel().length;
  const queued = await plugin.jobService.submit(drafts, ctx.submitOptions());
  // Links and files that need a backend nobody set up stay where they were typed, next to the
  // card that says why.
  const away = plugin.jobs.turnedAway();
  if (queued === 0 && away) {
    away.submitted = submitted;
    state.tab = 'jobs';
    ctx.renderPanels();
    revealNoBackendCard(input);
    return;
  }
  if (queued <= 0) return;

  input.value = away?.urls.join('\n') ?? '';
  fields.transcript.value = '';
  // Clears the dropped file's name from the label; the extra Start under the field has done its job.
  fields.transcript.dispatchEvent(new Event('input'));
  fields.transcript.parentElement?.querySelector('.vs-transcript-start')?.remove();
  fields.localFile.value = localFilesField(away);
  if (away) away.submitted = { input: input.value, files: fields.localFile.value };
  state.transcriptDraft = '';
  state.transcriptFile = undefined;
  state.transcriptFileText = undefined;
  state.localFileDraft = fields.localFile.value;
  // Links put back in the input keep the question with them; so does a batch where no item
  // could answer it. Items that went without it are counted under the field.
  const unasked = question ? plugin.jobService.unaskedQuestions() : 0;
  // A question the field did not send (it was hidden) is left as it was.
  if (question && !keepsQuestionDraft(!!away, unasked, queued)) {
    if (questionField) questionField.value = '';
    state.questionDraft = '';
  }
  state.questionNote = unasked > 0 ? unaskedText(unasked, interfaceLanguage()) : '';
  if (questionField) showQuestionNote(questionField, state.questionNote);
  input.dispatchEvent(new Event('input'));
  // 后端不在时已经有一条带“启动后端”的提示，不再叠一条“已提交”
  if (!plugin.jobs.isHeld()) {
    // A job that only waits for a model is not sent yet.
    const newlyWaiting = plugin.jobs.waitingForModel().length - waitingBefore;
    sayQueued(queued, Math.min(queued, Math.max(0, newlyWaiting)));
  }
  state.tab = 'jobs';
  ctx.renderPanels();
  if (away) revealNoBackendCard(input);
}

function sayQueued(queued: number, waiting: number) {
  const sent = queued - waiting;
  if (waiting === 0) {
    toast(
      `已提交 ${sent} 个任务`,
      sent === 1 ? 'Sent 1 job' : `Sent ${sent} jobs`,
      `${sent} 件を送信しました`,
    );
  } else if (sent === 0) {
    toast(
      `${waiting} 个任务等总结模型`,
      waiting === 1 ? '1 job waits for a model' : `${waiting} jobs wait for a model`,
      `${waiting} 件はモデル待ちです`,
    );
  } else {
    toast(
      `已提交 ${sent} 个，${waiting} 个等总结模型`,
      `Sent ${sent}; ${waiting} ${waiting === 1 ? 'waits' : 'wait'} for a model`,
      `${sent} 件を送信、${waiting} 件はモデル待ちです`,
    );
  }
}

function pickLocalFiles(ctx: ViewContext, input: HTMLTextAreaElement) {
  const picker = createEl('input', { type: 'file' });
  picker.multiple = true;
  picker.addEventListener('change', () => {
    const files = namedFiles(picker.files);
    if (files.length > 0) takeFiles(ctx, input, files);
  });
  picker.click();
}

/** The add box shows part of a long text; the question field, all of it. */
function fitHeight(field: HTMLTextAreaElement, min = 0, max = Infinity) {
  field.setCssStyles({ height: 'auto' });
  field.setCssStyles({ height: `${Math.min(max, Math.max(min, field.scrollHeight))}px` });
}
