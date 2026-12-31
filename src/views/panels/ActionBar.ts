import { Notice, TFile, TFolder, setIcon } from 'obsidian';
import { ViewContext } from '../context';
import {
  iconButton,
  languageLabel,
  modeLabel,
  platformText,
  segmented,
  showMenu,
  statusMeta,
  textButton,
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
import {
  ProcessingDepth,
  ProcessingMode,
  RequestedContentType,
  SupportedLanguage,
} from '../../types';
import { VideoUtils } from '../../utils/VideoUtils';
import { liveJobForNote, noteDisplayStatus } from '../noteStatus';

import { fire } from '../../utils/fire';
import { interfaceLanguage, tr } from '../../utils/i18n';
import { BackendHealthModal } from '../BackendHealthModal';
import { faultReason, statusClass, statusWord } from '../backendText';

/** “选项”行右侧的摘要：只要文稿 / 总结（极速）/ 证据（保留时间轴）。 */
type QuickMode = 'transcript' | 'summary' | 'evidence';

function currentQuickMode(ctx: ViewContext): QuickMode | null {
  const settings = ctx.plugin.settings;
  if (settings.defaultMode === 'transcript-only') return 'transcript';
  if (settings.defaultMode !== 'summary') return null;
  return settings.defaultProcessingDepth === 'quick' ? 'summary' : 'evidence';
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
  });
  autoGrow(input);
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
    ask.setAttr('aria-pressed', questionOut ? 'true' : 'false');
    ask.toggleClass('is-active', questionOut);
  }
  iconButton(
    boxBar,
    'folder-open',
    tr('选择本机音视频', 'Choose a local audio or video file', 'この PC の音声・動画を選ぶ'),
    () => pickLocalFiles(ctx, input),
    'vs-add-file',
  );
  const submitBtn = boxBar.createEl('button', {
    text: tr('开始', 'Start', '開始'),
    cls: 'vs-primary-btn',
    attr: { type: 'button' },
  });
  bindFileDrop(box, ctx, input);

  // 模式、学习卡和其余默认值收进一行“选项”展开行，右侧写当前选择
  const quick = currentQuickMode(ctx);
  const quickLabels: Record<QuickMode, string> = {
    transcript: tr('只要文稿', 'Transcript only', '文字起こしのみ'),
    summary: tr('总结', 'Summary', '要約'),
    evidence: tr('证据', 'Evidence', '根拠付き'),
  };
  const fold = root.createDiv({ cls: `vs-fold${state.advancedOpen ? ' is-open' : ''}` });
  const foldToggle = fold.createEl('button', {
    cls: 'vs-fold-toggle',
    attr: { type: 'button', 'aria-expanded': state.advancedOpen ? 'true' : 'false' },
  });
  foldToggle.createSpan({ text: tr('选项', 'Options', 'オプション'), cls: 'vs-fold-title' });
  foldToggle.createSpan({
    cls: 'vs-fold-value',
    text: [
      quick ? quickLabels[quick] : modeLabel(ctx.plugin.settings.defaultMode),
      ctx.plugin.settings.generateLearningArtifacts
        ? tr('学习卡', 'Study cards', '学習カード')
        : '',
    ]
      .filter(Boolean)
      .join(' · '),
  });
  setIcon(foldToggle.createSpan({ cls: 'vs-fold-chevron' }), 'chevron-right');
  foldToggle.addEventListener('click', () => {
    state.advancedOpen = !state.advancedOpen;
    ctx.renderAll();
  });
  const foldBody = fold.createDiv({ cls: 'vs-fold-body' });

  renderOptions(foldBody, ctx);
  const advancedFields = renderAdvanced(renderSources(foldBody, ctx), ctx, input);
  // Sent here from the no-backend card: the Start at the top is scrolled away, so one more sits
  // under the transcript field until the next Start.
  if (state.pasteFromCard) {
    const again = advancedFields.transcript.insertAdjacentElement(
      'afterend',
      createEl('button', {
        text: tr('开始', 'Start', '開始'),
        cls: 'vs-primary-btn vs-transcript-start',
        attr: { type: 'button' },
      }),
    );
    again?.addEventListener('click', () => submitBtn.click());
  }

  renderContextStrip(root, ctx);

  submitBtn.addEventListener(
    'click',
    fire(async () => {
      submitBtn.disabled = true;
      try {
        state.pasteFromCard = false;
        await submit(ctx, input, advancedFields, question);
      } finally {
        submitBtn.disabled = false;
      }
    }),
  );

  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submitBtn.click();
    }
  });
  // The question is one line: Enter starts, like the add box's ⌘/Ctrl+Enter, and never breaks it.
  question?.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      submitBtn.click();
    }
  });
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
  const fit = () => {
    field.setCssStyles({ height: 'auto' });
    field.setCssStyles({ height: `${field.scrollHeight}px` });
  };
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
  field.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && !field.value) {
      event.preventDefault();
      state.questionOpen = false;
      ctx.renderAll();
    }
  });
  return field;
}

/** The line right under the question field saying which items went without it; '' removes it. */
function showQuestionNote(field: HTMLTextAreaElement, text: string) {
  const next = field.nextElementSibling;
  const current = next?.hasClass('vs-question-note') ? (next as HTMLElement) : null;
  if (!text) {
    current?.remove();
    return;
  }
  if (current) {
    current.setText(text);
    return;
  }
  const note = field.ownerDocument.createElement('div');
  note.addClass('vs-question-note');
  note.setAttr('role', 'status');
  note.setText(text);
  field.insertAdjacentElement('afterend', note);
}

/**
 * 拖进来的本机文件只取文件名：后端（docker/n8n）只认 uploads 目录里的文件名。
 * 字幕和文稿文件（.srt / .vtt / .txt）例外：在本机读出内容，填进「手动文稿」，轻量档不用后端就能处理。
 * 从 Obsidian 文件列表拖来的库内字幕也一样；库内的音视频照旧不拦。
 */
function bindFileDrop(box: HTMLElement, ctx: ViewContext, input: HTMLTextAreaElement) {
  box.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files') && !draggedVaultSubtitles(ctx).length) return;
    event.preventDefault();
    box.addClass('is-drop');
  });
  box.addEventListener('dragleave', () => box.removeClass('is-drop'));
  box.addEventListener('drop', (event) => {
    box.removeClass('is-drop');
    const vaultSubtitles = draggedVaultSubtitles(ctx);
    if (vaultSubtitles.length) {
      event.preventDefault();
      event.stopPropagation();
      loadVaultSubtitles(ctx, vaultSubtitles, box);
      return;
    }
    const files = Array.from(event.dataTransfer?.files || []).filter((file) => !!file.name);
    if (files.length === 0) return;
    event.preventDefault();
    takeFiles(ctx, input, files);
  });
}

/**
 * The transcript field takes dropped subtitle files only (Finder or the vault's file list). Other
 * drags (media, text) are not touched, so the field behaves as it did before for them.
 */
function bindSubtitleDrop(field: HTMLElement, ctx: ViewContext, input: HTMLTextAreaElement) {
  const carriesSubtitles = (event: DragEvent) =>
    draggedVaultSubtitles(ctx).length > 0 ||
    mayCarrySubtitles(Array.from(event.dataTransfer?.items || []));
  field.addEventListener('dragover', (event) => {
    if (!carriesSubtitles(event)) return;
    event.preventDefault();
    field.addClass('is-drop');
  });
  field.addEventListener('dragleave', () => field.removeClass('is-drop'));
  field.addEventListener('drop', (event) => {
    field.removeClass('is-drop');
    const vaultSubtitles = draggedVaultSubtitles(ctx);
    const files = Array.from(event.dataTransfer?.files || []).filter((file) => !!file.name);
    if (!vaultSubtitles.length && !files.some((file) => isSubtitleFileName(file.name))) return;
    event.preventDefault();
    event.stopPropagation();
    if (vaultSubtitles.length) {
      loadVaultSubtitles(ctx, vaultSubtitles, field);
      return;
    }
    takeFiles(ctx, input, files);
  });
}

/** Subtitle files go into the transcript field; the rest are filled in by name, as before. */
function takeFiles(ctx: ViewContext, input: HTMLTextAreaElement, files: File[]) {
  const { subtitles, others } = splitSubtitleFiles(files);
  if (others.length) {
    appendFileNames(
      ctx,
      input,
      others.map((file) => file.name),
    );
  }
  if (subtitles.length) {
    void loadSubtitleFile(
      ctx,
      subtitles.map((file) => ({
        name: file.name,
        size: file.size,
        read: () => file.arrayBuffer(),
      })),
      input.closest('.video-summary-view'),
    );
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

function loadVaultSubtitles(ctx: ViewContext, files: TFile[], from: HTMLElement) {
  void loadSubtitleFile(
    ctx,
    files.map((file) => ({
      name: file.name,
      size: file.stat.size,
      read: () => ctx.plugin.app.vault.readBinary(file),
    })),
    from.closest('.video-summary-view'),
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
    new Notice(
      tr(
        `${source.name} 太大，不像字幕文件`,
        `${source.name} is too large for a subtitle file`,
        `${source.name} は字幕ファイルにしては大きすぎます`,
      ),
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
    new Notice(
      tr(
        `${source.name} 是空的或读不出来`,
        `${source.name} is empty or cannot be read`,
        `${source.name} は空か、読み込めません`,
      ),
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
  ctx.state.transcriptDraft = text;
  ctx.state.transcriptFile = source.name;
  ctx.state.transcriptFileText = text;
  ctx.state.advancedOpen = true;
  ctx.state.sourcesOpen = true;
  // The transcript field sits low in the options, away from the Start at the top: put a Start
  // under it (as Paste a transcript on the no-backend card does) and bring it into view.
  ctx.state.pasteFromCard = true;
  ctx.renderAll();
  view?.querySelector('.vs-transcript-start')?.scrollIntoView({ block: 'center' });
  if (sources.length > 1) {
    new Notice(
      tr(
        `一次处理一个字幕文件，先用 ${source.name}`,
        `One subtitle file at a time; using ${source.name}`,
        `字幕ファイルは 1 つずつ処理します。${source.name} を使います`,
      ),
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
  const status = line.createEl('button', {
    cls: 'vs-backend-line',
    attr: { type: 'button' },
  });
  const dot = status.createSpan({ cls: 'vs-backend-dot' });
  // The state word never truncates; only the reason after it does (see styles.css).
  const label = status.createSpan({ cls: 'vs-backend-word' });
  const because = status.createSpan({ cls: 'vs-backend-reason' });
  const start = line.createEl('button', {
    cls: 'vs-backend-start',
    text: tr('启动后端', 'Start backend', 'バックエンドを起動'),
    attr: {
      type: 'button',
      'aria-label': tr(
        '打开 Docker 并启动后端容器',
        'Open Docker and start the backend container',
        'Docker を開いてバックエンドのコンテナを起動します',
      ),
    },
  });

  const paint = () => {
    const snapshot = backend.monitor.snapshot();
    const endpoint = backend.endpoint();
    dot.className = `vs-backend-dot ${statusClass(snapshot, ctx.plugin.liteReady())}`;
    const word = tr(
      `后端${statusWord(snapshot, ctx.plugin.liteReady())}`,
      `Backend ${statusWord(snapshot, ctx.plugin.liteReady())}`,
      `バックエンド：${statusWord(snapshot, ctx.plugin.liteReady())}`,
    );
    const reason =
      snapshot.status === 'offline' && snapshot.diagnosis?.fault !== 'not-configured'
        ? faultReason(snapshot.diagnosis, endpoint)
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
    start.toggle(
      backend.canStart() &&
        snapshot.status === 'offline' &&
        snapshot.diagnosis?.fault === 'unreachable',
    );
    ctx.setBackendState(snapshot.status === 'starting' ? 'is-checking' : `is-${snapshot.status}`);
  };
  paint();
  const off = backend.monitor.subscribe(() => {
    if (!line.isConnected) {
      off();
      return;
    }
    paint();
  });
  ctx.registerHeaderCleanup?.(off);
  const offLite = ctx.plugin.onLiteReadyChange(() => {
    if (!line.isConnected) {
      offLite();
      return;
    }
    paint();
    if (ctx.plugin.jobs.waitingForModel().length) ctx.renderPanels();
  });
  ctx.registerHeaderCleanup?.(offLite);

  status.addEventListener('click', () => new BackendHealthModal(ctx.plugin.app, ctx.plugin).open());
  start.addEventListener(
    'click',
    fire(() => backend.start()),
  );
  // 侧栏打开时顺手看一眼；一分钟内查过就不再发请求
  void backend.monitor.check(60_000);
}

/** “···”：不常用但保留的入口，都转给已有命令 */
function showMoreMenu(ctx: ViewContext, event: MouseEvent) {
  const run = (id: string) => {
    const commands = (
      ctx.plugin.app as unknown as { commands?: { executeCommandById(id: string): boolean } }
    ).commands;
    commands?.executeCommandById(`${ctx.plugin.manifest.id}:${id}`);
  };
  showMenu(event, [
    {
      title: tr('批量处理视频', 'Batch process videos', '動画を一括処理'),
      icon: 'list-plus',
      onClick: () => run('batch'),
    },
    {
      title: tr('处理所有待处理视频', 'Process all pending videos', '未処理の動画をすべて処理'),
      icon: 'zap',
      onClick: () => run('process-all-pending'),
    },
    {
      title: tr('复习到期的学习卡', 'Review due learning cards', '期限の来た学習カードを復習'),
      icon: 'brain',
      onClick: () => run('learning-review-due'),
    },
    {
      title: tr(
        '搜索跨模态视频记忆',
        'Search video memory across media',
        'メディアをまたいで動画の記憶を検索',
      ),
      icon: 'search',
      onClick: () => run('memory-search'),
    },
    {
      title: tr('多视频论点实验室', 'Multi-video claim lab', '複数動画の主張ラボ'),
      icon: 'flask-conical',
      onClick: () => run('claim-lab'),
    },
    {
      title: tr(
        '生成或更新视频库 Base',
        'Create or update the video library Base',
        '動画ライブラリの Base を作成・更新',
      ),
      icon: 'table',
      onClick: () => run('generate-base'),
    },
    {
      title: tr('测试处理后端', 'Test the backend', 'バックエンドをテスト'),
      icon: 'plug',
      onClick: () => run('test-connection'),
    },
    {
      title: tr('插件设置', 'Plugin settings', 'プラグインの設定'),
      icon: 'settings',
      onClick: () => openSettings(ctx),
    },
  ]);
}

export function openSettings(ctx: ViewContext) {
  const settingApi = (
    ctx.plugin.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }
  ).setting;
  if (settingApi) {
    settingApi.open();
    settingApi.openTabById(ctx.plugin.manifest.id);
  }
}

/** Brings the current-note row up to date in place; the box above it keeps its text and focus. */
export function refreshContextStrip(header: HTMLElement, ctx: ViewContext) {
  const shown = header.querySelector('.vs-context-strip');
  if (!shown) return;
  const host = createDiv();
  renderContextStrip(host, ctx);
  const fresh = host.firstElementChild;
  if (!fresh) shown.remove();
  else if (fresh.textContent !== shown.textContent) shown.replaceWith(fresh);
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
  const strip = root.createDiv({ cls: 'vs-context-strip' });
  const icon = strip.createDiv({ cls: 'vs-context-icon' });
  setIcon(icon, 'file-text');

  const body = strip.createDiv({ cls: 'vs-context-body' });
  body.createDiv({ text: activeFile.basename, cls: 'vs-context-title' });
  const sub = body.createDiv({ cls: 'vs-context-sub' });
  sub.createSpan({ text: tr('当前笔记 · ', 'Current note · ', '現在のノート · ') });
  sub.createSpan({ text: meta.label, cls: `vs-state-text ${meta.cls}` });
  if (entry?.platform) {
    sub.createSpan({ text: ' · ' });
    platformText(sub, entry.platform, platformLabel(entry.platform));
  }

  const liveJob = entry ? liveJobForNote(ctx.plugin.jobs, entry.path) : undefined;
  if (entry?.artifactId && status === 'success') {
    const artifactId = entry.artifactId;
    textButton(
      strip,
      tr('陪读', 'Read along', '同期して読む'),
      () => ctx.openDetail({ kind: 'note', path: entry.path, artifactId }),
      'vs-context-action',
    );
  }
  if (status === 'review' && liveJob) {
    textButton(
      strip,
      tr('确认', 'Confirm', '確定'),
      () => ctx.openDetail({ kind: 'job', id: liveJob.id }),
      'vs-context-action',
    );
  } else if (status !== 'running' && status !== 'queued') {
    textButton(
      strip,
      status === 'success' || status === 'interrupted'
        ? tr('重跑', 'Run again', 'もう一度実行')
        : tr('处理', 'Process', '処理する'),
      fire(async () => {
        await ctx.plugin.jobService.submitRerun(activeFile, ctx.submitOptions());
        ctx.state.tab = 'jobs';
        ctx.renderPanels();
      }),
      'vs-context-action',
    );
  }
}

/** “选项”展开行里的默认值：一行一个，标签在左，当前值在右 */
function renderOptions(container: HTMLElement, ctx: ViewContext) {
  const { plugin } = ctx;
  const settings = plugin.settings;
  const row = (label: string) => {
    const el = container.createDiv({ cls: 'vs-opt' });
    el.createSpan({ text: label, cls: 'vs-opt-label' });
    return el.createDiv({ cls: 'vs-opt-value' });
  };

  const modeHost = row(tr('处理方式', 'Processing mode', '処理方法'));
  segmented<ProcessingMode>(
    modeHost,
    (['summary', 'transcript-only', 'info-only'] as ProcessingMode[]).map((mode) => ({
      value: mode,
      label: modeLabel(mode),
    })),
    settings.defaultMode,
    fire(async (mode) => {
      settings.defaultMode = mode;
      await plugin.saveSettings();
      ctx.renderAll();
    }),
  );

  const depthLabels: Record<'quick' | 'evidence', string> = {
    quick: tr('极速', 'Fast', '高速'),
    evidence: tr('证据', 'Evidence', '根拠付き'),
  };
  segmented<ProcessingDepth>(
    row(tr('理解深度', 'Depth', '深さ')),
    (['quick', 'evidence'] as const).map((depth) => ({
      value: depth,
      label: depthLabels[depth],
    })),
    settings.defaultProcessingDepth,
    fire(async (depth) => {
      settings.defaultProcessingDepth = depth;
      plugin.api.setAnalysisDefaults({ processingDepth: depth });
      await plugin.saveSettings();
      ctx.renderAll();
    }),
  );

  segmented<SupportedLanguage>(
    row(tr('输出语言', 'Output language', '出力言語')),
    (['zh', 'en', 'ja'] as SupportedLanguage[]).map((language) => ({
      value: language,
      label: languageLabel(language),
    })),
    settings.defaultLanguage,
    fire(async (language) => {
      settings.defaultLanguage = language;
      await plugin.saveSettings();
      ctx.renderAll();
    }),
  );

  const contentLabels: Record<RequestedContentType, string> = {
    auto: tr('自动识别', 'Auto-detect', '自動判定'),
    course: tr('课程', 'Lecture', '講義'),
    interview: tr('访谈', 'Interview', 'インタビュー'),
    tutorial: tr('教程', 'Tutorial', 'チュートリアル'),
    news: tr('新闻', 'News', 'ニュース'),
    meeting: tr('会议', 'Meeting', '会議'),
    review: tr('评测', 'Review', 'レビュー'),
    general: tr('通用', 'General', '一般'),
  };
  const contentSelect = row(tr('内容类型', 'Content type', '内容の種類')).createEl('select', {
    cls: 'dropdown',
  });
  (Object.keys(contentLabels) as RequestedContentType[]).forEach((value) =>
    contentSelect.createEl('option', { text: contentLabels[value], attr: { value } }),
  );
  contentSelect.value = settings.defaultContentType;
  contentSelect.addEventListener(
    'change',
    fire(async () => {
      const contentType = contentSelect.value as RequestedContentType;
      settings.defaultContentType = contentType;
      settings.autoRouteContent = contentType === 'auto';
      plugin.api.setAnalysisDefaults({ contentType, autoRoute: settings.autoRouteContent });
      await plugin.saveSettings();
    }),
  );

  const folderBtn = row(tr('保存位置', 'Save to', '保存先')).createEl('button', {
    text: shortenPath(
      settings.outputFolder || tr('当前文件夹', 'Current folder', '現在のフォルダ'),
    ),
    cls: 'vs-link-btn',
    attr: {
      type: 'button',
      title: settings.outputFolder || tr('当前文件夹', 'Current folder', '現在のフォルダ'),
    },
  });
  folderBtn.addEventListener('click', (event) => {
    event.preventDefault();
    const folders = plugin.app.vault
      .getAllLoadedFiles()
      .filter((file): file is TFolder => file instanceof TFolder)
      .map((folder) => folder.path)
      .sort();
    new FolderSelectModal(
      plugin.app,
      folders,
      fire(async (selected: string) => {
        settings.outputFolder = selected;
        await plugin.saveSettings();
        ctx.renderAll();
      }),
    ).open();
  });

  const profiles = settings.webhookProfiles || [];
  if (profiles.length > 1) {
    const backendSelect = row(tr('处理后端', 'Backend', 'バックエンド')).createEl('select', {
      cls: 'dropdown',
    });
    profiles.forEach((profile) => {
      backendSelect.createEl('option', {
        text: profile.name || profile.url,
        attr: { value: profile.id },
      });
    });
    backendSelect.value = settings.activeWebhookId || profiles[0]?.id || '';
    backendSelect.addEventListener(
      'change',
      fire(async () => {
        await plugin.setActiveWebhook(backendSelect.value, { silent: false });
        ctx.renderAll();
      }),
    );
  }

  const toggles = container.createDiv({ cls: 'vs-opt-checks' });
  const check = (
    label: string,
    title: string,
    value: boolean,
    onChange: (value: boolean) => Promise<void>,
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
      settings.generateLearningArtifacts = value;
      plugin.api.setAnalysisDefaults({ generateLearning: value });
      await plugin.saveSettings();
      ctx.renderAll();
    },
  );
  // Only shown with learning cards on; off by default, so their notes stay as they were.
  if (settings.generateLearningArtifacts) {
    check(
      tr('简答题', 'Short answers', '記述問題'),
      '',
      settings.learningSelfTestQuestions,
      async (value) => {
        settings.learningSelfTestQuestions = value;
        await plugin.saveSettings();
      },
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
    async (value) => {
      settings.previewBeforeWrite = value;
      await plugin.saveSettings();
    },
  );
  check(
    tr('观看判断', 'Watch verdict', '視聴判定'),
    tr(
      '输出值得看、建议略读或可以跳过',
      'Say whether it is worth watching, worth skimming or skippable',
      '全部見るか、要所だけ見るか、飛ばしてよいかを判定します',
    ),
    settings.attentionAssessmentEnabled,
    async (value) => {
      settings.attentionAssessmentEnabled = value;
      plugin.api.setAnalysisDefaults({ attentionAssessment: value });
      await plugin.saveSettings();
    },
  );
  check(
    tr('这次跳过缓存', 'Skip cache once', '今回は再処理'),
    tr(
      '强制重新处理，只对本次打开的侧栏有效',
      'Process again from scratch; applies only to this sidebar session',
      '最初から処理し直します。このサイドバーを開いている間だけ有効です',
    ),
    ctx.state.ignoreCache,
    async (value) => {
      ctx.state.ignoreCache = value;
    },
  );
}

interface AdvancedFields {
  transcript: HTMLTextAreaElement;
  localFile: HTMLInputElement;
  partsToggle: HTMLInputElement;
  partsStart: HTMLInputElement;
  partsEnd: HTMLInputElement;
}

/**
 * The less used inputs (transcript, file name, episode range) behind one row of the options. Closed,
 * the row still names what is filled in, because a hidden transcript goes with the next Start.
 */
function renderSources(container: HTMLElement, ctx: ViewContext): HTMLElement {
  const { state } = ctx;
  const toggle = container.createEl('button', {
    cls: 'vs-sources-toggle',
    attr: { type: 'button' },
  });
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
    toggle.setAttr('aria-expanded', open ? 'true' : 'false');
    body.toggleClass('is-open', open);
    filled.setText(
      open
        ? ''
        : [
            state.transcriptDraft.trim() ? tr('有文稿', 'Transcript', '文字起こし') : '',
            state.localFileDraft.trim() ? tr('有文件', 'File', 'ファイル') : '',
            state.partsEnabled
              ? tr(
                  `第 ${state.partsStart}–${state.partsEnd} 集`,
                  `Ep. ${state.partsStart}–${state.partsEnd}`,
                  `第 ${state.partsStart}–${state.partsEnd} 話`,
                )
              : '',
          ]
            .filter(Boolean)
            .join(' · '),
    );
  };
  paint();
  toggle.addEventListener('click', () => {
    state.sourcesOpen = !state.sourcesOpen;
    paint();
  });
  return body;
}

function renderAdvanced(
  container: HTMLElement,
  ctx: ViewContext,
  mainInput: HTMLTextAreaElement,
): AdvancedFields {
  const transcriptRow = container.createDiv({ cls: 'vs-field' });
  const transcriptLabel = transcriptRow.createEl('label', {
    text: tr('手动文稿', 'Manual transcript', '文字起こし（手動）'),
    cls: 'vs-field-label',
  });
  // A dropped subtitle file: its name next to the label says where the text came from.
  transcriptLabel.toggleClass('has-file', !!ctx.state.transcriptFile);
  const fileTag = ctx.state.transcriptFile
    ? transcriptLabel.createSpan({
        cls: 'vs-field-file',
        text: ctx.state.transcriptFile,
        attr: { title: ctx.state.transcriptFile },
      })
    : null;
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
  transcript.value = ctx.state.transcriptDraft;
  // Once the options are open, a second subtitle file is dropped where the first one went.
  bindSubtitleDrop(transcript, ctx, mainInput);
  transcript.addEventListener('input', () => {
    ctx.state.transcriptDraft = transcript.value;
    // Emptied, or another text pasted over it: the file's name no longer belongs to this text.
    if (
      ctx.state.transcriptFile &&
      !keepsSubtitleText(ctx.state.transcriptFileText || '', transcript.value)
    ) {
      ctx.state.transcriptFile = undefined;
      ctx.state.transcriptFileText = undefined;
      fileTag?.remove();
      transcriptLabel.removeClass('has-file');
    }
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
  localFile.value = ctx.state.localFileDraft;
  localFile.addEventListener('input', () => {
    ctx.state.localFileDraft = localFile.value;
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
    if (isAbsoluteLocalPath(localFile.value)) {
      new Notice(
        tr(
          '这看起来是绝对路径。用 docker 时请改填 uploads 里的文件名或相对路径。',
          'This looks like an absolute path. With Docker, use the file name inside uploads or a relative path.',
          '絶対パスのようです。Docker を使う場合は、uploads 内のファイル名か相対パスを入力してください。',
        ),
      );
    }
  });

  const partsRow = container.createDiv({ cls: 'vs-field vs-field-inline' });
  const partsToggle = partsRow.createEl('input', {
    attr: { type: 'checkbox', id: 'vs-parts-toggle' },
  });
  partsToggle.checked = ctx.state.partsEnabled;
  partsRow.createEl('label', {
    text: tr('按分集范围展开', 'Expand by episode range', 'エピソードの範囲で展開'),
    attr: { for: 'vs-parts-toggle' },
    cls: 'vs-field-label',
  });
  const partsStart = partsRow.createEl('input', {
    cls: 'vs-num-input',
    attr: { type: 'number', min: '1', max: '1000', value: String(ctx.state.partsStart) },
  });
  partsRow.createSpan({ text: tr('到', 'to', '〜'), cls: 'vs-field-hint' });
  const partsEnd = partsRow.createEl('input', {
    cls: 'vs-num-input',
    attr: { type: 'number', min: '1', max: '1000', value: String(ctx.state.partsEnd) },
  });
  const keepParts = () => {
    ctx.state.partsStart = parseInt(partsStart.value, 10) || 1;
    ctx.state.partsEnd = parseInt(partsEnd.value, 10) || ctx.state.partsStart;
  };
  partsStart.addEventListener('input', keepParts);
  partsEnd.addEventListener('input', keepParts);
  partsRow.toggleClass('is-off', !partsToggle.checked);
  partsToggle.addEventListener('change', () => {
    ctx.state.partsEnabled = partsToggle.checked;
    partsRow.toggleClass('is-off', !partsToggle.checked);
    if (!partsToggle.checked) return;
    // 链接里带 ?p=N 时，起点自动跟上（旧版的"从当前P往后处理"就是这个意思）
    const url = (mainInput.value.match(/https?:\/\/\S+/) || [])[0];
    const currentPart = url ? VideoUtils.extractCurrentPFromUrl(url) : null;
    if (currentPart) {
      partsStart.value = String(currentPart);
      partsEnd.value = String(currentPart + 4);
      keepParts();
    }
  });

  return { transcript, localFile, partsToggle, partsStart, partsEnd };
}

async function submit(
  ctx: ViewContext,
  input: HTMLTextAreaElement,
  fields: AdvancedFields,
  questionField: HTMLTextAreaElement | null = null,
) {
  const submitted = { input: input.value, files: fields.localFile.value };
  const raw = submitted.input.trim();
  const transcript = fields.transcript.value.trim();
  const localFiles = submitted.files.trim();

  if (!raw && !transcript && !localFiles) {
    new Notice(
      tr(
        '先粘贴一个链接、本地文件名或文稿',
        'Paste a link, a local file name or a transcript first',
        '先にリンク、ローカルファイル名、または文字起こしを貼り付けてください',
      ),
    );
    return;
  }

  let drafts = parseInput(raw, {
    transcript,
    localFiles,
    keepPartParam: !fields.partsToggle.checked,
  });

  // Before any expansion, which takes only the first link: a transcript with several links
  // would go to the first one whatever video it belongs to.
  const manyVideos = oneTranscriptForManyVideos(drafts, transcript);
  if (fields.partsToggle.checked && !manyVideos) {
    const url = drafts.find((draft) => draft.source === 'url')?.input.url;
    if (!url) {
      new Notice(
        tr(
          '按分集展开需要一条视频链接',
          'Expanding by episode needs a video link',
          'エピソードごとに展開するには動画のリンクが必要です',
        ),
      );
      return;
    }
    const start = Math.max(1, parseInt(fields.partsStart.value, 10) || 1);
    const end = Math.max(start, parseInt(fields.partsEnd.value, 10) || start);
    if (end - start + 1 > 100) {
      new Notice(
        tr(
          '一次最多展开 100 集',
          'At most 100 episodes at a time',
          '一度に展開できるのは 100 話までです',
        ),
      );
      return;
    }
    const expanded = expandParts(url, start, end, { transcript, localFiles });
    if (expanded.length === 0) {
      new Notice(
        tr(
          '无法从链接里识别视频 ID，改用逐条链接吧',
          'Cannot find a video ID in the link; use one link per episode instead',
          'リンクから動画 ID が見つかりません。1 話ずつリンクを入れてください',
        ),
      );
      return;
    }
    drafts = expanded;
    ctx.state.partsStart = start;
    ctx.state.partsEnd = end;
  }

  if (manyVideos || oneTranscriptForManyVideos(drafts, transcript)) {
    new Notice(
      tr(
        '一份手动文稿只能配一个视频。一次只留一个链接，或先清空“手动文稿”。',
        'One manual transcript goes with one video. Keep one link at a time, or empty Manual transcript first.',
        '手動の文字起こしは 1 本の動画にだけ使えます。リンクを 1 つにするか、先に「文字起こし（手動）」を空にしてください。',
      ),
      8000,
    );
    return;
  }

  if (drafts.length === 0) {
    new Notice(
      tr(
        '没解析出可处理的内容',
        'Nothing to process was found',
        '処理できる内容が見つかりませんでした',
      ),
    );
    return;
  }

  // 输入框里打了一小段既不是链接也不是路径的文字，多半是手滑，不该悄悄建一篇"文稿"笔记
  const looksAccidental =
    drafts.length === 1 &&
    drafts[0].source === 'transcript' &&
    !transcript &&
    raw.length > 0 &&
    raw.length < 40 &&
    !raw.includes('\n');
  if (looksAccidental) {
    new Notice(
      tr(
        `"${raw}" 不像链接或文件名。要当作文稿处理，请把内容贴进选项里的「手动文稿」。`,
        `"${raw}" does not look like a link or file name. To process it as a transcript, paste it into "Manual transcript" under the advanced options.`,
        `「${raw}」はリンクやファイル名ではないようです。文字起こしとして処理するなら、オプションの「文字起こし（手動）」に貼り付けてください。`,
      ),
      8000,
    );
    return;
  }

  // A dropped subtitle file names its note, instead of the first cue number of the SRT.
  const subtitleFile = ctx.state.transcriptFile;
  if (
    subtitleFile &&
    keepsSubtitleText(ctx.state.transcriptFileText || '', transcript) &&
    drafts.length === 1 &&
    drafts[0].source === 'transcript'
  ) {
    drafts[0].title = subtitleTitle(subtitleFile);
    drafts[0].subtitleFile = subtitleFile;
  }

  if (drafts.length > 50) {
    new Notice(tr('一次最多提交 50 条', 'At most 50 at a time', '一度に送れるのは 50 件までです'));
    return;
  }

  const question = cleanQuestion(questionField?.value);
  if (question) drafts = withQuestion(drafts, question);
  ctx.state.questionNote = '';

  const waitingBefore = ctx.plugin.jobs.waitingForModel().length;
  const queued = await ctx.plugin.jobService.submit(drafts, ctx.submitOptions());
  // Links and files that need a backend nobody set up stay where they were typed, next to the
  // card that says why.
  const away = ctx.plugin.jobs.turnedAway();
  if (queued === 0 && away) {
    away.submitted = submitted;
    ctx.state.tab = 'jobs';
    ctx.renderPanels();
    revealNoBackendCard(input);
    return;
  }
  if (queued > 0) {
    input.value = away?.urls.join('\n') ?? '';
    fields.transcript.value = '';
    // Clears the dropped file's name from the label; the extra Start under the field has done its job.
    fields.transcript.dispatchEvent(new Event('input'));
    fields.transcript.parentElement?.querySelector('.vs-transcript-start')?.remove();
    fields.localFile.value = localFilesField(away);
    if (away) away.submitted = { input: input.value, files: fields.localFile.value };
    ctx.state.inputDraft = input.value;
    ctx.state.transcriptDraft = '';
    ctx.state.transcriptFile = undefined;
    ctx.state.transcriptFileText = undefined;
    ctx.state.localFileDraft = fields.localFile.value;
    // Links put back in the input keep the question with them; so does a batch where no item
    // could answer it. Items that went without it are counted under the field.
    const unasked = question ? ctx.plugin.jobService.unaskedQuestions() : 0;
    // A question the field did not send (it was hidden) is left as it was.
    if (question && !keepsQuestionDraft(!!away, unasked, queued)) {
      if (questionField) questionField.value = '';
      ctx.state.questionDraft = '';
    }
    ctx.state.questionNote = unasked > 0 ? unaskedText(unasked, interfaceLanguage()) : '';
    if (questionField) showQuestionNote(questionField, ctx.state.questionNote);
    input.dispatchEvent(new Event('input'));
    // 后端不在时已经有一条带“启动后端”的提示，不再叠一条“已提交”
    if (!ctx.plugin.jobs.isHeld()) {
      // A job that only waits for a model is not sent yet.
      const waiting = Math.min(
        queued,
        Math.max(0, ctx.plugin.jobs.waitingForModel().length - waitingBefore),
      );
      new Notice(sentText(queued - waiting, waiting));
    }
    ctx.state.tab = 'jobs';
    ctx.renderPanels();
    if (away) revealNoBackendCard(input);
  }
}

function sentText(sent: number, waiting: number): string {
  if (waiting === 0) {
    return tr(
      `已提交 ${sent} 个任务`,
      sent === 1 ? 'Sent 1 job' : `Sent ${sent} jobs`,
      `${sent} 件を送信しました`,
    );
  }
  if (sent === 0) {
    return tr(
      `${waiting} 个任务等总结模型`,
      waiting === 1 ? '1 job waits for a model' : `${waiting} jobs wait for a model`,
      `${waiting} 件はモデル待ちです`,
    );
  }
  return tr(
    `已提交 ${sent} 个，${waiting} 个等总结模型`,
    `Sent ${sent}; ${waiting} ${waiting === 1 ? 'waits' : 'wait'} for a model`,
    `${sent} 件を送信、${waiting} 件はモデル待ちです`,
  );
}

function pickLocalFiles(ctx: ViewContext, input: HTMLTextAreaElement) {
  const picker = createEl('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.addEventListener('change', () => {
    const files = Array.from(picker.files || []).filter((file) => !!file.name);
    if (files.length > 0) takeFiles(ctx, input, files);
  });
  picker.click();
}

// 浏览器只给得到文件名，不给完整路径；n8n/docker 场景本来也只认 uploads 里的文件名
function appendFileNames(ctx: ViewContext, input: HTMLTextAreaElement, names: string[]) {
  const current = input.value.trim();
  input.value = current ? `${current}\n${names.join('\n')}` : names.join('\n');
  ctx.state.inputDraft = input.value;
  input.dispatchEvent(new Event('input'));
  new Notice(
    tr(
      `已填入 ${names.length} 个文件名，确认它们在后端可访问的目录里`,
      `Filled in ${names.length} file names; make sure they are in a folder the backend can read`,
      `${names.length} 件のファイル名を入れました。バックエンドが読めるフォルダにあるか確認してください`,
    ),
  );
}

function autoGrow(input: HTMLTextAreaElement) {
  const resize = () => {
    input.setCssStyles({ height: 'auto' });
    input.setCssStyles({ height: `${Math.min(140, Math.max(32, input.scrollHeight))}px` });
  };
  input.addEventListener('input', resize);
  resize();
}

function shortenPath(path: string): string {
  if (path.length <= 22) return path;
  return `…${path.slice(-20)}`;
}

export function isProcessableFile(file: TFile | null): boolean {
  return !!file && file.extension === 'md';
}
