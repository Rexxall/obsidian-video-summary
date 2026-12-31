import { Notice, Platform } from 'obsidian';
import { interfaceLanguage, tr } from '../../utils/i18n';
import { STRINGS } from '../../vendor/rex-ai-kit/index';
import { aiLang } from '../../core/AiKit';
import { captureShortcut } from '../../core/LiteRunner';
import {
  CAPTURE_STORE_URL,
  type NoBackendAction,
  type TurnedAway,
  noBackendActions,
  overlayInset,
  pastePlan,
  revealOffset,
} from '../../core/NoBackendPaths';
import type { Job } from '../../core/JobStore';
import { appendPhrased, iconButton } from '../ui';
import type { ViewContext } from '../context';

/** The summary model rows start at the provider. */
export function openModelSetting(ctx: ViewContext) {
  ctx.plugin.openSettingsAt(STRINGS[aiLang()].provider);
}

function openBackendSetting(ctx: ViewContext) {
  ctx.plugin.openSettingsAt(tr('连接', 'Connection'));
}

function openStorePage() {
  window.open(CAPTURE_STORE_URL, '_blank', 'noopener,noreferrer');
}

function title(away: TurnedAway): string {
  if (away.page) {
    return away.count > 1
      ? tr(
          `${away.count} 个网页要先选总结模型`,
          `${away.count} pages need a summary model`,
          `${away.count} 件のページには要約モデルが必要です`,
        )
      : tr(
          '这个网页要先选总结模型',
          'This page needs a summary model',
          'このページには要約モデルが必要です',
        );
  }
  if (away.unsupported) {
    return away.count > 1
      ? tr(
          `${away.count} 条链接的网站不支持`,
          `${away.count} links are from sites that are not supported`,
          `${away.count} 件のリンクは対応していないサイトです`,
        )
      : tr('不支持这个网站', 'This site is not supported', 'このサイトには対応していません');
  }
  if (away.count > 1) {
    return tr(
      `${away.count} 条要后端才能处理`,
      `${away.count} items need the backend`,
      `${away.count} 件にはバックエンドが必要です`,
    );
  }
  return away.local
    ? tr(
        '本地文件要后端才能处理',
        'A local file needs the backend',
        'ローカルファイルにはバックエンドが必要です',
      )
    : tr(
        '这条链接要后端才能处理',
        'This link needs the backend',
        'このリンクにはバックエンドが必要です',
      );
}

/**
 * Where the job card would be, after Start with no backend set up: the ways without one, and
 * setting one up. Stays until dismissed, acted on, or the next Start.
 */
export function renderNoBackendCard(container: HTMLElement, ctx: ViewContext, away: TurnedAway) {
  const modelReady = away.modelFree === true || ctx.plugin.liteReady();
  const heading = title(away);
  const card = container.createDiv({
    cls: 'vs-job-card vs-nobackend',
    // The interface language, so Japanese lines break between phrases (see styles.css).
    attr: { role: 'group', 'aria-label': heading, lang: interfaceLanguage() },
  });
  const head = card.createDiv({ cls: 'vs-nobackend-head' });
  head.createDiv({ cls: 'vs-nobackend-title', text: heading });
  iconButton(head, 'x', tr('关闭', 'Dismiss', '閉じる'), () => ctx.plugin.jobs.setTurnedAway(null));

  const done = () => ctx.plugin.jobs.setTurnedAway(null);
  noBackendActions(away, modelReady).forEach((action, index) => {
    const row = card.createDiv({ cls: 'vs-nobackend-row' });
    const text = rowText(action, away);
    if (text) appendPhrased(row.createDiv({ cls: 'vs-nobackend-text' }), text);
    const reopen = action === 'extension' && away.extensionOpened && away.urls.length === 1;
    const button = row.createEl('button', {
      text: reopen ? tr('打开视频', 'Open the video', '動画を開く') : buttonLabel(action),
      cls: index === 0 ? 'mod-cta' : '',
      attr: { type: 'button' },
    });
    button.addEventListener('click', () => {
      if (action === 'model') {
        openModelSetting(ctx);
        // A page only needs the model: its link is back in the box for Start.
        if (away.page) done();
        // Otherwise the card stays: once a model is ready it offers the paths that needed one.
        return;
      }
      if (action === 'extension') {
        // The card stays: once the extension is in, the same video is one click away, and
        // the card goes by itself when the extension sends it (see withoutCaptured).
        if (reopen) window.open(away.urls[0], '_blank', 'noopener,noreferrer');
        else openStorePage();
        if (!away.extensionOpened)
          ctx.plugin.jobs.setTurnedAway({ ...away, extensionOpened: true });
        return;
      }
      done();
      if (action === 'backend') openBackendSetting(ctx);
      if (action === 'paste') pasteTranscript(container, ctx, away);
    });
  });
}

function rowText(action: NoBackendAction, away: TurnedAway): string {
  switch (action) {
    case 'model':
      // The title already says it.
      if (away.page) return '';
      return away.fromNote || away.capture
        ? tr(
            '选好总结模型后，在扩展发来的视频卡片上点“开始处理”。',
            'Choose a summary model, then click Start processing on the video card.',
            '要約モデルを選んでから、動画のカードで「処理を開始」を押してください。',
          )
        : tr(
            '贴文稿要先选总结模型。',
            'A pasted transcript needs a summary model.',
            '文字起こしの貼り付けには要約モデルが必要です。',
          );
    case 'extension': {
      const keys = captureShortcut(Platform.isMacOS);
      if (away.extensionOpened) {
        return tr(
          `装好后，在视频页按 ${keys}，这条会接着处理。`,
          `Once it is installed, press ${keys} on the video page and this one carries on.`,
          `入れたら動画ページで ${keys} を押すと、ここから続きます。`,
        );
      }
      return tr(
        `Chrome、Edge、Brave 可用：在视频页按 ${keys}，连字幕一起发来。`,
        `For Chrome, Edge or Brave: press ${keys} on the video page to send it with its captions.`,
        `Chrome・Edge・Brave なら、動画ページで ${keys} を押すと字幕ごと送れます。`,
      );
    }
    case 'paste':
      return away.youtube
        ? tr(
            'YouTube 的文稿在简介下方的“显示文字记录”。',
            'On YouTube it is under the description: Show transcript.',
            '文字起こしは、YouTube の説明欄の下にある「文字起こしを表示」から開けます。',
          )
        : '';
    default:
      return '';
  }
}

function buttonLabel(action: NoBackendAction): string {
  switch (action) {
    case 'model':
      return tr('选择模型', 'Choose a model', 'モデルを選ぶ');
    case 'extension':
      return tr('安装扩展', 'Get the extension', '拡張機能を入手');
    case 'paste':
      return tr('贴文稿', 'Paste a transcript', '文字起こしを貼り付け');
    default:
      return tr('设置后端', 'Set up backend', 'バックエンドを設定');
  }
}

/**
 * A link stays in the box and the transcript goes in the manual transcript field, so the note
 * keeps its link: one link at a time, the others stay on the card. A local file leaves its field
 * and the transcript goes in the box.
 */
function pasteTranscript(container: HTMLElement, ctx: ViewContext, away: TurnedAway) {
  const view = container.closest('.video-summary-view');
  const plan = pastePlan(away);
  const input = view?.querySelector<HTMLTextAreaElement>('textarea.vs-input');
  const typed = (input?.value ?? ctx.state.inputDraft).trim();
  const field = plan.clearFiles
    ? view?.querySelector<HTMLInputElement>('.vs-local-file-input')
    : null;
  const files = plan.clearFiles ? (field?.value ?? ctx.state.localFileDraft).trim() : '';
  if (
    (typed && typed !== away.submitted?.input.trim()) ||
    (files && files !== away.submitted?.files.trim())
  ) {
    new Notice(
      tr(
        '输入框里有新内容，先提交或清空再贴文稿',
        'Submit or clear the new content in the box before pasting a transcript.',
        '入力欄に新しい内容があります。送信または消去してから文字起こしを貼り付けてください。',
      ),
    );
    ctx.state.advancedOpen = true;
    ctx.state.sourcesOpen = true;
    ctx.renderAll();
    view?.querySelector<HTMLTextAreaElement>('.vs-transcript-input')?.focus();
    return;
  }
  if (plan.link) {
    ctx.state.inputDraft = plan.link;
    if (input) input.value = plan.link;
    ctx.state.advancedOpen = true;
    ctx.state.sourcesOpen = true;
    ctx.state.pasteFromCard = true;
    ctx.plugin.jobs.setTurnedAway(plan.rest);
    ctx.renderAll();
    view?.querySelector<HTMLTextAreaElement>('.vs-transcript-input')?.focus();
    return;
  }
  if (plan.clearFiles) {
    ctx.state.localFileDraft = '';
    if (field) field.value = '';
    // A file name typed in the box itself would still be taken before the transcript.
    if (
      typed &&
      away.files.some((name) => typed.split(/[\n,]/).some((part) => part.trim() === name))
    ) {
      ctx.state.inputDraft = '';
      if (input) input.value = '';
    }
    ctx.plugin.jobs.setTurnedAway(plan.rest);
    ctx.renderAll();
  }
  // A transcript already in the manual field is the one that runs: paste over it there, not in
  // the box, where it would be ignored.
  const manual = view?.querySelector<HTMLTextAreaElement>('.vs-transcript-input');
  if (manual?.value.trim() || ctx.state.transcriptDraft?.trim()) {
    ctx.state.advancedOpen = true;
    ctx.state.sourcesOpen = true;
    ctx.renderAll();
    const field = view?.querySelector<HTMLTextAreaElement>('.vs-transcript-input');
    field?.focus();
    field?.select();
    return;
  }
  const box = view?.querySelector<HTMLTextAreaElement>('textarea.vs-input');
  box?.focus();
  box?.select();
}

/** On a job that only waits for a summary model: what is missing and where to choose it. */
export function renderModelWait(card: HTMLElement, ctx: ViewContext, job: Job) {
  const row = card.createDiv({
    cls: 'vs-nobackend-row',
    attr: { lang: interfaceLanguage() },
  });
  const ready = ctx.plugin.liteReady();
  if (!ready) {
    row.createDiv({
      cls: 'vs-nobackend-text',
      text: job.awaitingWrite
        ? tr(
            '请先选择总结模型。',
            'Choose a summary model first.',
            '先に要約モデルを選んでください。',
          )
        : tr('文稿可以先看。', 'The transcript is ready to read.', '文字起こしは先に読めます。'),
    });
  }
  const button = row.createEl('button', {
    text: ready
      ? tr('开始处理', 'Start processing', '処理を開始')
      : tr('选择模型', 'Choose a model', 'モデルを選ぶ'),
    cls: 'mod-cta',
    attr: { type: 'button' },
  });
  button.addEventListener('click', () => {
    if (ready) ctx.plugin.jobService.startModelJob(job.id);
    else openModelSetting(ctx);
  });
}

/** The pill on such a job. */
export function modelWaitLabel(job: Job, ctx: ViewContext): string | undefined {
  if (!job.waitsForModel) return undefined;
  return ctx.plugin.liteReady()
    ? tr('等待开始', 'Ready to start', '開始待ち')
    : tr('等总结模型', 'Waiting for a model', 'モデル待ち');
}

/** The empty panel with no backend: the two ways without one, in a line. */
export function noBackendHint(parent: HTMLElement) {
  const hint = parent.createDiv({ cls: 'vs-empty-hint', attr: { lang: interfaceLanguage() } });
  hint.appendText(
    tr(
      '不装后端也行：在上面贴文稿，或用',
      'No backend? Paste a transcript above, or use the ',
      'バックエンドがなくても、上に文字起こしを貼り付けるか、',
    ),
  );
  hint.createEl('a', {
    text: tr('浏览器扩展', 'browser extension', 'ブラウザ拡張機能'),
    href: CAPTURE_STORE_URL,
    attr: { target: '_blank', rel: 'noopener' },
  });
  hint.appendText(tr('。', '.', 'で送れば使えます。'));
  return hint;
}

/**
 * After Start (or See options): the card may be below the fold, in a short panel, so Start would
 * seem to do nothing. Scrolls it into view below the sticky tabs and above Obsidian's floating
 * status bar, measured now; instantly under reduced motion.
 */
export function revealNoBackendCard(from: Element | null) {
  const view = from?.closest('.video-summary-view') ?? null;
  const card = view?.querySelector('.vs-nobackend');
  if (!(view instanceof HTMLElement) || !card) return;
  const box = view.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  const tabs = view.querySelector('.vs-tab-row');
  // The tabs do not stick in a translucent window (see styles.css).
  const bar =
    tabs && getComputedStyle(tabs).position === 'sticky' ? tabs.getBoundingClientRect().height : 0;
  const visible = {
    left: box.left,
    right: box.right,
    top: box.top,
    bottom: box.top + view.clientHeight,
  };
  const statusBar = view.ownerDocument.querySelector('.status-bar');
  const inset = overlayInset(visible, statusBar ? statusBar.getBoundingClientRect() : null);
  const offset = revealOffset(
    { top: rect.top - box.top, bottom: rect.bottom - box.top },
    view.clientHeight,
    bar,
    inset,
  );
  if (offset === 0) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  view.scrollTo({ top: view.scrollTop + offset, behavior: still ? 'auto' : 'smooth' });
}
