import { tr } from '../../utils/i18n';
import { diagnoseSource } from '../../core/SourceHealth';
import { Notice, Platform, TFile } from 'obsidian';
import { ViewContext } from '../context';
import { Job } from '../../core/JobStore';
import { ProcessingHistory } from '../../types';
import {
  emptyState,
  formatClock,
  formatElapsed,
  formatRelative,
  iconButton,
  modeLabel,
  parseLocaleTime,
  platformText,
  showMenu,
  statusPill,
  textButton,
  thumbnail,
} from '../ui';
import { jobSourceLabel, normalizeRemoteCoverUrl } from '../../core/NoteIndex';
import { openSettings } from './ActionBar';
import { readableLive } from '../liveText';
import { captureShortcut, linkWantsPageCapture } from '../../core/LiteRunner';
import {
  modelWaitLabel,
  noBackendHint,
  renderModelWait,
  renderNoBackendCard,
} from './NoBackendCard';

import { fire } from '../../utils/fire';
import { errorMessage } from '../../utils/errors';
import type { WebhookHistoryEntry } from '../../types';
const RECENT_HISTORY_LIMIT = 3;
let historyExpanded = false;

/** 任务流：正在跑的、等确认的、最近跑完的，都在这一屏 */
export function renderJobsPanel(container: HTMLElement, ctx: ViewContext) {
  const jobs = ctx.plugin.jobs.getAll();
  const active = jobs.filter((job) => job.state === 'queued' || job.state === 'running');
  const review = jobs.filter((job) => job.state === 'review');
  const finished = jobs.filter(
    (job) => job.state === 'success' || job.state === 'error' || job.state === 'cancelled',
  );

  const away = ctx.plugin.jobs.turnedAway();
  if (away) renderNoBackendCard(container, ctx, away);

  if (active.length + review.length > 0) {
    section(
      container,
      tr(
        `进行中 ${active.length + review.length}`,
        `In progress ${active.length + review.length}`,
        `処理中 ${active.length + review.length}`,
      ),
    );
  }
  if (active.length > 0) {
    active.forEach((job) => renderActiveJob(container, ctx, job));
    if (active.some((job) => job.lite)) followLiveText(container, ctx);
  }

  if (review.length > 0) {
    review.forEach((job) => renderReviewJob(container, ctx, job));
  }

  const historyRows = buildHistoryRows(ctx, finished);
  if (historyRows.length > 0) {
    const header = section(container, tr('最近完成', 'Recently finished', '最近の完了'));
    iconButton(
      header,
      'history',
      tr('从 webhook 历史结果里取回', 'Fetched from webhook history', 'Webhook の履歴から取得'),
      (event) => {
        showWebhookHistoryMenu(ctx, event);
      },
    );
    iconButton(header, 'more-horizontal', tr('列表操作', 'List actions', '一覧の操作'), (event) => {
      // While the index is still reading notes, a title match may not be known yet.
      const missing = ctx.plugin.noteIndex.isScanning() ? 0 : ctx.plugin.missingHistory().length;
      showMenu(event, [
        {
          title: tr('清掉已完成的任务卡', 'Clear finished job cards', '完了したジョブカードを消去'),
          icon: 'eraser',
          onClick: () => {
            ctx.plugin.jobs.clearFinished();
            ctx.renderPanels();
          },
        },
        ...(missing > 0
          ? [
              {
                title: tr(
                  `清理找不到笔记的记录（${missing} 条）`,
                  `Remove records whose note is gone (${missing})`,
                  `ノートが見つからない記録を削除（${missing} 件）`,
                ),
                icon: 'file-x',
                onClick: async () => {
                  const removed = await ctx.plugin.pruneMissingHistory();
                  new Notice(
                    tr(
                      `已清理 ${removed} 条记录，笔记本身没动`,
                      `Removed ${removed} records; no note was touched`,
                      `${removed} 件の記録を削除しました。ノートには触れていません`,
                    ),
                  );
                  ctx.renderPanels();
                },
              },
            ]
          : []),
        {
          title: tr('清空处理历史', 'Clear processing history', '処理履歴を消去'),
          icon: 'trash',
          onClick: async () => {
            await ctx.plugin.clearProcessingHistory();
            ctx.renderPanels();
          },
        },
        {
          title: tr('清空结果缓存', 'Clear result cache', '結果のキャッシュを消去'),
          icon: 'database',
          onClick: async () => {
            try {
              const left = await ctx.plugin.api.clearCache();
              if (left > 0) {
                throw new Error(
                  tr(
                    `还有 ${left} 条的文件删不掉`,
                    `${left} entries could not be deleted`,
                    `${left} 件のファイルを削除できません`,
                  ),
                );
              }
              new Notice(tr('缓存已清空', 'Cache cleared', 'キャッシュを消去しました'));
            } catch (error) {
              new Notice(
                tr(
                  `清空缓存失败: ${error instanceof Error ? errorMessage(error) : error}`,
                  `Could not clear the cache: ${error instanceof Error ? errorMessage(error) : error}`,
                  `キャッシュを消去できませんでした：${error instanceof Error ? errorMessage(error) : error}`,
                ),
              );
            }
          },
        },
      ]);
    });
    const visibleHistory = historyExpanded
      ? historyRows.slice(0, 60)
      : historyRows.slice(0, RECENT_HISTORY_LIMIT);
    // 任务列表单独成一组
    const group = container.createDiv({ cls: 'vs-history-group ap-group' });
    visibleHistory.forEach((row) => renderHistoryRow(group, ctx, row));

    if (historyRows.length > RECENT_HISTORY_LIMIT) {
      const more = container.createEl('button', {
        text: historyExpanded
          ? tr('收起最近完成', 'Hide recent jobs', '最近のジョブを隠す')
          : tr(
              `显示更多 · 还有 ${historyRows.length - RECENT_HISTORY_LIMIT} 条`,
              `Show more · ${historyRows.length - RECENT_HISTORY_LIMIT} more`,
              `さらに表示 · あと ${historyRows.length - RECENT_HISTORY_LIMIT} 件`,
            ),
        cls: 'vs-more-btn vs-history-more',
        attr: { type: 'button' },
      });
      more.addEventListener('click', () => {
        historyExpanded = !historyExpanded;
        ctx.renderPanels();
      });
    }
  }

  if (!away && active.length === 0 && review.length === 0 && historyRows.length === 0) {
    const demo = {
      label: tr('看示例笔记', 'See an example note', 'サンプルノートを見る'),
      run: () => void ctx.plugin.openDemoNote(),
    };
    if (!ctx.plugin.hasBackend()) {
      emptyState(
        container,
        'plug-zap',
        tr('还没连上后端', 'No backend connected yet', 'バックエンド未設定'),
        undefined,
        {
          label: tr('打开首次配置', 'Open first-run setup', '初回設定を開く'),
          run: () => ctx.plugin.openSettingsPage(),
        },
        demo,
      );
      // The ways without a backend, between the title and the buttons.
      const empty = container.lastElementChild;
      const actions = empty?.querySelector('.vs-empty-actions');
      if (ctx.plugin.jobService.backendNeverSetUp() && empty instanceof HTMLElement && actions) {
        empty.insertBefore(noBackendHint(empty), actions);
      }
    } else {
      emptyState(
        container,
        'inbox',
        tr('还没有任务', 'No jobs yet', 'ジョブはまだありません'),
        tr(
          '在上面贴一条视频链接，或者到笔记库里挑一篇处理。',
          'Paste a video link above, or pick a note from the library.',
          '上に動画のリンクを貼るか、ライブラリからノートを選んで処理します。',
        ),
        demo,
      );
    }
  }
}

function section(container: HTMLElement, title: string): HTMLElement {
  const header = container.createDiv({ cls: 'vs-section-header' });
  header.createSpan({ text: title, cls: 'vs-section-title' });
  return header.createDiv({ cls: 'vs-section-actions' });
}

function renderActiveJob(container: HTMLElement, ctx: ViewContext, job: Job) {
  const card = container.createDiv({ cls: 'vs-job-card' });
  const body = card.createDiv({ cls: 'vs-job-body' });

  const media = mediaOf(ctx, job);
  thumbnail(body, { ...media, size: 'lg' });

  const info = body.createDiv({ cls: 'vs-job-info' });
  info.createDiv({
    text: displayTaskTitle(job.title),
    cls: 'vs-job-title',
    attr: { title: job.title },
  });
  const sub = info.createDiv({ cls: 'vs-job-sub' });
  platformText(sub, job.platform, jobSourceLabel(job));
  if (job.lite) {
    sub.createSpan({
      text: tr('轻量档', 'Light tier', 'ライトティア'),
      attr: {
        title: tr(
          '不经过后端，直接用你的总结模型',
          'Straight to your summary model, no backend',
          'バックエンドを使わず、要約モデルに直接送ります',
        ),
      },
    });
  }
  if (job.startedAt) {
    sub.createSpan({
      text: tr(
        `已用 ${formatClock(Date.now() - job.startedAt)}`,
        `${formatClock(Date.now() - job.startedAt)} so far`,
        `経過 ${formatClock(Date.now() - job.startedAt)}`,
      ),
      cls: 'vs-mono',
    });
  }
  if (!job.useCache) sub.createSpan({ text: tr('跳过缓存', 'Skip cache', 'キャッシュなし') });

  const side = body.createDiv({ cls: 'vs-job-side' });
  // n8n 是一次性请求拿不到中间态，这里就只说"处理中"，不编造阶段
  statusPill(side, job.state === 'queued' ? 'queued' : 'running', {
    label:
      modelWaitLabel(job, ctx) ??
      (job.state === 'queued'
        ? // A light-tier job never waits for the backend, only for a free slot.
          ctx.plugin.jobs.isHeld() && !job.lite
          ? tr('等待后端', 'Waiting for backend', 'バックエンド待ち')
          : tr('排队中', 'Queued', '待機中')
        : job.stageLabel || tr('处理中', 'Processing', '処理中')),
    title:
      job.stageLabel || job.lite || job.waitsForModel
        ? undefined
        : tr(
            '该后端不上报处理阶段，仅显示计时',
            'This backend does not report stages; only the timer is shown',
            'このバックエンドは進行段階を返さないため、経過時間だけを表示します',
          ),
  });
  iconButton(
    side,
    'x',
    tr('取消', 'Cancel', 'キャンセル'),
    fire(async () => {
      await ctx.plugin.jobService.cancel(job);
      ctx.renderPanels();
    }),
  );

  if (job.state === 'queued' && job.waitsForModel) {
    renderModelWait(card, ctx, job);
  } else {
    const bar = card.createDiv({ cls: 'vs-progress' });
    const fill = bar.createDiv({
      cls: `vs-progress-fill${job.progress === undefined ? ' is-indeterminate' : ''}`,
    });
    if (job.progress !== undefined) fill.style.width = `${Math.round(job.progress * 100)}%`;
  }

  // Held for a backend that is off, though the extension could send this one with captions.
  if (
    job.state === 'queued' &&
    !job.lite &&
    ctx.plugin.jobs.isHeld() &&
    linkWantsPageCapture(job.input, ctx.plugin.liteReady(), job.mode)
  ) {
    card.createDiv({
      cls: 'vs-job-hint',
      text: tr(
        `不想开后端：取消这条，在视频页按 ${captureShortcut(Platform.isMacOS)}。`,
        `No backend? Cancel this one and press ${captureShortcut(Platform.isMacOS)} on the video page.`,
        `バックエンドなしで進めるなら、これをキャンセルして動画ページで ${captureShortcut(Platform.isMacOS)} を押します。`,
      ),
    });
  }

  // Light tier: the note as it is being written, newest lines in view.
  if (job.liveText) {
    const live = card.createDiv({
      cls: 'vs-job-live',
      attr: {
        'aria-label': tr('正在写的笔记', 'The note being written', '書き込み中のノート'),
        'aria-busy': 'true',
        'data-job': job.id,
      },
    });
    live.createDiv({ cls: 'vs-job-live-text', text: readableLive(job.liveText) });
    window.requestAnimationFrame(() => {
      live.scrollTop = live.scrollHeight;
    });
  }
}

/** New text for a note being written goes straight into its box. */
function followLiveText(container: HTMLElement, ctx: ViewContext) {
  const off = ctx.plugin.jobs.subscribeLive((id, text) => {
    const live = Array.from(container.querySelectorAll<HTMLElement>('.vs-job-live')).find(
      (el) => el.dataset.job === id,
    );
    const body = live?.querySelector('.vs-job-live-text');
    if (!live || !body) return;
    // Keep following the end unless the person scrolled up to read.
    const atEnd = live.scrollHeight - live.scrollTop - live.clientHeight < 24;
    body.setText(readableLive(text));
    if (atEnd) live.scrollTop = live.scrollHeight;
  });
  ctx.registerPanelCleanup(off);
}

function renderReviewJob(container: HTMLElement, ctx: ViewContext, job: Job) {
  const card = container.createDiv({ cls: 'vs-job-card is-review' });
  const body = card.createDiv({ cls: 'vs-job-body' });

  const media = mediaOf(ctx, job);
  thumbnail(body, { ...media, size: 'lg' });

  const info = body.createDiv({ cls: 'vs-job-info' });
  info.createDiv({
    text: displayTaskTitle(job.title),
    cls: 'vs-job-title',
    attr: { title: job.title },
  });
  info.createDiv({ text: summarize(job), cls: 'vs-job-sub' });

  statusPill(
    body.createDiv({ cls: 'vs-job-side' }),
    'review',
    job.writeFailed ? { label: tr('待写入', 'Not written', '未書き込み') } : {},
  );
  // The model's result is kept: writing again costs no model call.
  if (job.writeFailed && job.error) {
    card.createDiv({ cls: 'vs-job-hint', text: job.error });
  }

  const actions = card.createDiv({ cls: 'vs-job-actions' });
  textButton(
    actions,
    tr('预览', 'Preview', 'プレビュー'),
    () => ctx.openDetail({ kind: 'job', id: job.id }),
    'is-primary is-fill',
  );
  textButton(
    actions,
    job.writeFailed
      ? tr('重新写入（不调 AI）', 'Write again (no AI call)', 'もう一度書き込む（AI は呼びません）')
      : tr('直接写入', 'Write now', '今すぐ書き込む'),
    fire(async () => {
      if (await ctx.plugin.jobService.writeResult(job)) {
        new Notice(tr('已写入笔记', 'Written to the note', 'ノートに書き込みました'));
        ctx.renderPanels();
      }
    }),
    'is-fill',
  );
  iconButton(
    actions,
    'trash-2',
    tr('丢弃结果', 'Discard result', '結果を破棄'),
    fire(async () => {
      await ctx.plugin.jobService.discardResult(job);
      ctx.renderPanels();
    }),
    'vs-icon-btn-boxed',
  );
}

/** 任务对应笔记的封面/时长（拿不到就用占位斜纹） */
function mediaOf(
  ctx: ViewContext,
  job: Job,
): { cover?: string; duration?: string; platform?: string } {
  const entry = job.notePath ? ctx.plugin.noteIndex.get(job.notePath) : undefined;
  const resultCover = safeCoverUrl(job.result?.video_cover);
  if (!resultCover && entry && !entry.cover) ctx.plugin.noteIndex.ensureCover(entry.path);
  if (!resultCover && !entry?.cover && job.input.url) {
    ctx.plugin.noteIndex.ensureCoverForUrl(job.input.url);
  }
  return {
    cover: resultCover || entry?.cover || ctx.plugin.noteIndex.coverForUrl(job.input.url),
    duration: entry?.duration || job.result?.video_duration,
    platform: job.platform || entry?.platform,
  };
}

interface HistoryRow {
  key: string;
  title: string;
  state: 'success' | 'error' | 'cancelled';
  time: number;
  mode: string;
  platform?: string;
  error?: string;
  durationMs?: number;
  job?: Job;
  record?: ProcessingHistory;
}

function buildHistoryRows(ctx: ViewContext, finishedJobs: Job[]): HistoryRow[] {
  const rows: HistoryRow[] = finishedJobs.map((job) => ({
    key: job.id,
    title: job.title,
    state: job.state === 'success' ? 'success' : job.state === 'error' ? 'error' : 'cancelled',
    time: job.endedAt || job.createdAt,
    mode: job.mode,
    platform: job.platform,
    error: job.error,
    durationMs: job.endedAt && job.startedAt ? job.endedAt - job.startedAt : undefined,
    job,
  }));

  const seen = new Set(rows.map((row) => `${row.title}|${Math.floor(row.time / 1000)}`));
  const history = ctx.plugin.settings.history || [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const record = history[index];
    const time = parseLocaleTime(record.time) ?? 0;
    const key = `${record.file}|${Math.floor(time / 1000)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      key: `h-${record.file}-${record.time}`,
      title: record.file,
      state: record.result === 'success' ? 'success' : 'error',
      time,
      mode: record.mode,
      platform: record.platform,
      error: record.error,
      durationMs: record.durationMs,
      record,
    });
  }

  return rows.sort((a, b) => b.time - a.time);
}

function renderHistoryRow(container: HTMLElement, ctx: ViewContext, row: HistoryRow) {
  const item = container.createDiv({ cls: 'vs-row' });
  const noteFile = noteFor(ctx, row);
  const entry = noteFile ? ctx.plugin.noteIndex.get(noteFile.path) : undefined;
  const sourceUrl = row.job?.input.url || row.record?.url;
  const resultCover = safeCoverUrl(row.job?.result?.video_cover);
  if (!resultCover && entry && !entry.cover) ctx.plugin.noteIndex.ensureCover(entry.path);
  if (!resultCover && !entry?.cover && sourceUrl) {
    ctx.plugin.noteIndex.ensureCoverForUrl(sourceUrl);
  }
  thumbnail(item, {
    cover: resultCover || entry?.cover || ctx.plugin.noteIndex.coverForUrl(sourceUrl),
    duration: entry?.duration,
    platform: row.platform || entry?.platform,
  });

  const body = item.createDiv({ cls: 'vs-row-body' });
  const displayTitle = displayTaskTitle(row.title);
  body.createDiv({
    text: displayTitle,
    cls: 'vs-row-title',
    attr: { title: displayTitle === row.title ? '' : row.title },
  });

  if (row.state === 'error' && row.error) {
    // 列表只给可行动的一句摘要，避免 URL、本机路径或后端响应直接铺在侧栏。
    // 原始错误仍保留在任务详情、日志和“复制失败原因”操作里。
    body.createDiv({
      text: summarizeError(row.error),
      cls: 'vs-row-sub is-error',
      attr: {
        title: tr(
          '点击任务查看完整失败详情',
          'Click the job for the full failure details',
          'ジョブをクリックすると失敗の詳細を見られます',
        ),
      },
    });
  } else {
    const sub = body.createDiv({ cls: 'vs-row-sub' });
    if (row.state === 'success' && !noteFile) {
      sub.addClass('is-gone');
      sub.createSpan({
        text: tr(
          '笔记已改名或删除',
          'Note renamed or deleted',
          'ノートが名前変更または削除されています',
        ),
      });
    }
    if (row.time) sub.createSpan({ text: formatRelative(row.time) });
    if (row.durationMs) sub.createSpan({ text: formatElapsed(row.durationMs), cls: 'vs-mono' });
    if (!row.time && !row.durationMs) sub.createSpan({ text: modeLabel(row.mode) });
  }

  const openDetails = () => {
    if (row.job) {
      ctx.openDetail({ kind: 'job', id: row.job.id });
    } else if (row.record) {
      ctx.openDetail({ kind: 'history', file: row.record.file, time: row.record.time });
    }
  };
  // A finished job opens its note; the details are one button away. Failed and cancelled
  // jobs, and a finished one whose note is gone, open the details.
  const notePath = row.state === 'success' ? (noteFile?.path ?? null) : null;
  body.addEventListener('click', () => {
    if (notePath) void ctx.openNote(notePath);
    else openDetails();
  });
  body.tabIndex = 0;
  body.setAttribute('role', 'button');
  body.setAttribute(
    'aria-label',
    notePath
      ? tr(
          `打开笔记：${displayTitle}`,
          `Open the note: ${displayTitle}`,
          `ノートを開く：${displayTitle}`,
        )
      : tr(
          `查看任务详情：${displayTitle}`,
          `Job details: ${displayTitle}`,
          `ジョブの詳細：${displayTitle}`,
        ),
  );
  body.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    body.click();
  });

  // 状态胶囊即动作：失败行点一下就是跳过缓存重跑
  const statePill =
    row.state === 'error'
      ? statusPill(item, 'error', {
          label: tr('重试', 'Retry', '再試行'),
          title: tr(
            '跳过缓存重新处理',
            'Process again, skipping the cache',
            'キャッシュを使わずにもう一度処理します',
          ),
          onClick: () => void rerun(ctx, row),
        })
      : statusPill(item, row.state, {
          label:
            row.state === 'success'
              ? tr('完成', 'Done', '完了')
              : tr('已取消', 'Cancelled', 'キャンセル済み'),
        });
  statePill.addClass('vs-row-status');

  if (row.state === 'error' && row.error) renderNextStep(container, ctx, row);

  const actions = item.createDiv({ cls: 'vs-row-actions' });
  if (notePath)
    iconButton(actions, 'info', tr('任务详情', 'Job details', 'ジョブの詳細'), openDetails);
  iconButton(
    actions,
    'more-horizontal',
    tr('更多操作', 'More actions', 'その他の操作'),
    (event) => {
      showMenu(event, [
        ...(noteFile
          ? [
              {
                title: tr('打开笔记', 'Open note', 'ノートを開く'),
                icon: 'file-text',
                onClick: () => void ctx.openNote(noteFile.path),
              },
            ]
          : []),
        {
          title: tr('重跑（跳过缓存）', 'Run again (skip cache)', 'もう一度実行（キャッシュなし）'),
          icon: 'refresh-cw',
          onClick: () => rerun(ctx, row),
        },
        {
          title: tr('复制失败原因', 'Copy the failure reason', '失敗の理由をコピー'),
          icon: 'clipboard',
          disabled: !row.error,
          onClick: () => {
            void navigator.clipboard.writeText(row.error || '');
            new Notice(tr('已复制', 'Copied', 'コピーしました'));
          },
        },
      ]);
    },
  );
}

/** 失败行下面给一个能直接做的下一步；认不出原因时不加 */
function renderNextStep(container: HTMLElement, ctx: ViewContext, row: HistoryRow) {
  const url = row.job?.input.url || row.record?.url || '';
  const diagnosis = diagnoseSource(row.error || '', { isLink: !!url, url });
  if (!diagnosis) return;
  const strip = container.createDiv({ cls: 'vs-next-step' });
  if (diagnosis.problem === 'backend') {
    strip.createSpan({
      text: tr(
        '处理服务没有连上',
        'The backend is not connected',
        'バックエンドに接続していません',
      ),
    });
    textButton(strip, tr('重新检测 →', 'Check again →', 'もう一度確認 →'), () => {
      document.querySelector<HTMLButtonElement>('.vs-backend-line')?.click();
    });
    return;
  }
  if (diagnosis.problem === 'login' && (row.job?.platform || row.record?.platform) === 'bilibili') {
    strip.createSpan({
      text: tr('需要登录 B 站', 'Needs a Bilibili login', 'Bilibili へのログインが必要です'),
    });
    textButton(strip, tr('打开设置 →', 'Open settings →', '設定を開く →'), () => openSettings(ctx));
    return;
  }
  strip.createSpan({
    text:
      diagnosis.problem === 'rate-limit'
        ? tr(
            '请求太频繁，过 10 分钟再试',
            'Too many requests; try again in 10 minutes',
            'リクエストが多すぎます。10 分後に再試行してください',
          )
        : tr(
            '拿不到文稿，可以贴一份接着总结',
            'No transcript; paste one to finish',
            '文字起こしがありません。貼り付けると完了できます',
          ),
  });
  textButton(strip, tr('贴文稿 →', 'Paste a transcript →', '文字起こしを貼り付け →'), () => {
    if (row.job) {
      // 同一个任务接着跑：标题、笔记、来源链接不变
      ctx.state.pasteForJob = row.job.id;
      ctx.openDetail({ kind: 'job', id: row.job.id });
      return;
    }
    ctx.state.inputDraft = url;
    ctx.state.advancedOpen = true;
    ctx.state.sourcesOpen = true;
    ctx.renderAll();
    window.setTimeout(() => {
      document.querySelector<HTMLTextAreaElement>('.vs-fold .vs-transcript-input')?.focus();
    }, 0);
  });
}

const NO_TRANSCRIPT =
  /无字幕|没有字幕|未找到字幕|字幕不可用|no subtitles?|no captions?|subtitles? not (?:found|available)|transcript (?:not available|unavailable)|没有文稿/;

/** 历史里保留原始文件名用于重跑；列表只隐藏时间戳和机器式前缀。 */
function displayTaskTitle(raw: string): string {
  // The prefixes new jobs get in each interface language (see InputParser).
  const match = raw.match(
    /^(文稿(?:处理)?|Transcript|文字起こし|本地文件|Local file|ローカルファイル|YouTube视频|YouTube|B站视频|Bilibili)_(?:\d{8}_\d{6}_)?(.+)$/,
  );
  if (!match) return raw;

  const transcript = tr('文稿', 'Transcript', '文字起こし');
  const local = tr('本地', 'Local', 'ローカル');
  const sourceLabel: Record<string, string> = {
    文稿: transcript,
    文稿处理: transcript,
    Transcript: transcript,
    文字起こし: transcript,
    本地文件: local,
    'Local file': local,
    ローカルファイル: local,
    YouTube视频: 'YouTube',
    YouTube: 'YouTube',
    B站视频: tr('B站', 'Bilibili', 'Bilibili'),
    Bilibili: tr('B站', 'Bilibili', 'Bilibili'),
  };
  const title = match[2]
    .replace(/_\d{13}$/, '')
    .replace(/_/g, ' ')
    .trim();
  return title ? `${sourceLabel[match[1]]} · ${title}` : raw;
}

/** 后端封面只允许受信平台的 HTTPS 图片；本机/私网资源必须先本地化。 */
function safeCoverUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cover = value.trim();
  if (!cover) return undefined;
  const remote = normalizeRemoteCoverUrl(cover);
  return remote;
}

/** 把可能包含 URL、路径和服务端原文的错误压成稳定、安全的一句话。 */
function summarizeError(raw: string): string {
  const error = raw.toLowerCase();

  if (NO_TRANSCRIPT.test(error)) {
    return tr('没有字幕', 'No subtitles', '字幕なし');
  }
  if (/cookie|登录|login|session|需要验证|扫码|验证码/.test(error)) {
    return tr(
      '登录状态已失效 · 更新凭证后重试',
      'Login expired · update the credentials and retry',
      'ログインの期限切れ · 認証情報を更新して再試行',
    );
  }
  if (/429|rate.?limit|too many requests|请求过于频繁|限流|quota/.test(error)) {
    return tr(
      '请求过于频繁 · 稍后重试',
      'Too many requests · try again later',
      'リクエストが多すぎます · 時間をおいて再試行',
    );
  }
  if (/401|unauthorized|api.?key|鉴权|授权失败|invalid.?key/.test(error)) {
    return tr(
      '服务授权失败 · 检查密钥配置',
      'Auth failed · check the key',
      '認証に失敗 · キーを確認',
    );
  }
  if (/403|forbidden|拒绝访问|access denied/.test(error)) {
    return tr(
      '访问被拒绝 · 检查账号权限',
      "Access denied · check the account's permissions",
      'アクセスが拒否されました · アカウントの権限を確認',
    );
  }
  if (/404|webhook.*(?:不存在|not found)|workflow.*(?:未激活|inactive)/.test(error)) {
    return tr(
      '处理流程未启用 · 检查 Webhook',
      'Workflow not active · check the webhook',
      'ワークフローが無効 · Webhook を確認',
    );
  }
  if (/空响应|empty response|no response body/.test(error)) {
    return tr(
      '服务端未返回内容 · 检查处理流程',
      'The backend returned nothing · check the workflow',
      'バックエンドから何も返ってきません · ワークフローを確認',
    );
  }
  if (/json|返回格式|unexpected token|parse response/.test(error)) {
    return tr(
      '服务返回格式异常 · 查看详情',
      'The backend returned a bad format · see details',
      'バックエンドの応答形式が不正 · 詳細を表示',
    );
  }
  if (/timeout|timed out|etimedout|超时|aborterror/.test(error)) {
    return tr(
      '连接超时 · 检查服务或网络',
      'Timed out · check the backend or network',
      'タイムアウト · バックエンドかネットワークを確認',
    );
  }
  if (/econnrefused|enotfound|network|failed to fetch|fetch failed|无法连接|连接失败/.test(error)) {
    return tr(
      '无法连接处理服务 · 检查后端',
      'Cannot reach the backend · check it',
      'バックエンドに接続できません · 状態を確認',
    );
  }
  if (/cookie|download|下载|video unavailable|视频不可用|解析视频|提取视频/.test(error)) {
    return tr(
      '视频读取失败 · 查看详情',
      'Could not read the video · see details',
      '動画を読み込めません · 詳細を表示',
    );
  }
  if (/enoent|eacces|permission denied|本地文件|local file|文件不存在/.test(error)) {
    return tr(
      '本机文件无法读取 · 检查路径权限',
      'Cannot read the local file · check its path and permissions',
      'ローカルファイルを読めません · パスと権限を確認',
    );
  }
  if (/model|模型|gemini|openai|anthropic/.test(error)) {
    return tr(
      '模型处理失败 · 查看详情',
      'The model failed · see details',
      'モデルでエラー · 詳細を表示',
    );
  }
  return tr('处理失败 · 点击查看详情', 'Failed · click for details', '失敗 · クリックで詳細');
}

async function rerun(ctx: ViewContext, row: HistoryRow) {
  // A failed job runs again in place; a finished one keeps its note (submitRerun makes a copy).
  if (row.job && row.job.state !== 'success') {
    ctx.plugin.jobs.retry(row.job.id);
    ctx.renderPanels();
    return;
  }
  const file = noteFor(ctx, row);
  if (!file) {
    new Notice(
      tr(
        `这篇笔记已改名或删除：${row.title}`,
        `This note was renamed or deleted: ${row.title}`,
        `このノートは名前変更または削除されています：${row.title}`,
      ),
    );
    return;
  }
  await ctx.plugin.jobService.submitRerun(file, { ...ctx.submitOptions(), useCache: false });
  ctx.renderPanels();
}

/** The note a finished job wrote, if it is still there, followed through renames. */
function noteFor(ctx: ViewContext, row: HistoryRow): TFile | null {
  const written = row.job?.notePath;
  const file = written ? ctx.plugin.app.vault.getAbstractFileByPath(written) : null;
  if (file instanceof TFile) return file;
  return ctx.plugin.resolveHistoryNote({
    file: row.title,
    path: row.record?.path,
    url: row.job?.input.url || row.record?.url,
  });
}

function summarize(job: Job): string {
  const result = job.result;
  if (!result) return tr('等待确认', 'Waiting for confirmation', '確認待ち');
  const bits: string[] = [];
  if (result.video_title) bits.push(result.video_title);
  if (result.video_duration) bits.push(result.video_duration);
  if (result.summary)
    bits.push(
      tr(
        `总结 ${result.summary.length} 字`,
        `Summary ${result.summary.length} chars`,
        `要約 ${result.summary.length} 文字`,
      ),
    );
  if (result.video_transcript)
    bits.push(
      tr(
        `文稿 ${result.video_transcript.length} 字`,
        `Transcript ${result.video_transcript.length} chars`,
        `文字起こし ${result.video_transcript.length} 文字`,
      ),
    );
  return (
    bits.join(' · ') ||
    tr(
      '结果已就绪，等待写入',
      'Result ready; waiting to be written',
      '結果が出ました。書き込み待ちです',
    )
  );
}

/** 从 api 的 webhook 结果历史里取回一条：建新笔记、写入当前笔记或插到当前笔记末尾 */
function showWebhookHistoryMenu(ctx: ViewContext, event: MouseEvent) {
  const history = ctx.plugin.api.getWebhookHistory();
  if (!history || history.length === 0) {
    new Notice(
      tr(
        '还没有可复用的 webhook 结果',
        'No reusable webhook result yet',
        '再利用できる Webhook の結果はまだありません',
      ),
    );
    return;
  }
  showMenu(
    event,
    history.slice(0, 12).map((entry, index) => ({
      title: tr(
        `${index + 1}. ${entry.result.video_title || entry.input.url || '未命名'}`,
        `${index + 1}. ${entry.result.video_title || entry.input.url || 'untitled'}`,
        `${index + 1}. ${entry.result.video_title || entry.input.url || '無題'}`,
      ),
      icon: 'file-plus',
      onClick: () => showWebhookEntryActions(ctx, entry, event),
    })),
  );
}

function showWebhookEntryActions(ctx: ViewContext, entry: WebhookHistoryEntry, event: MouseEvent) {
  showMenu(event, [
    {
      title: tr('新建笔记', 'New note', '新しいノート'),
      icon: 'file-plus',
      onClick: async () => {
        await ctx.plugin.jobService.createNoteFromJson(
          JSON.stringify({ ...entry.result, input: entry.input }),
          entry.language,
          true,
        );
        ctx.renderPanels();
      },
    },
    {
      title: tr('应用到当前笔记', 'Apply to the current note', '現在のノートに適用'),
      icon: 'save',
      onClick: async () => {
        await ctx.plugin.jobService.applyToActiveNote(entry.result, entry.mode);
        ctx.renderPanels();
      },
    },
    {
      title: tr(
        '插到当前笔记末尾',
        'Insert at the end of the current note',
        '現在のノートの末尾に挿入',
      ),
      icon: 'text-cursor-input',
      onClick: () => ctx.plugin.jobService.insertIntoActiveNote(entry.result),
    },
    {
      title: tr('复制 JSON', 'Copy JSON', 'JSON をコピー'),
      icon: 'clipboard',
      onClick: () => {
        void navigator.clipboard.writeText(JSON.stringify(entry.result, null, 2));
        new Notice(tr('已复制', 'Copied', 'コピーしました'));
      },
    },
  ]);
}
