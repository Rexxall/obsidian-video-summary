import { Component, MarkdownRenderer, Notice, TFile, setIcon } from 'obsidian';
import type { SubmitOptions } from '../../core/JobService';
import type { Job } from '../../core/JobStore';
import { historyDetailTarget } from '../../core/NoteArtifactLinks';
import { jobSourceLabel, platformLabel } from '../../core/NoteIndex';
import { notePreviewMarkdown } from '../../core/NotePreview';
import { hasPoints } from '../../core/PointList';
import type { ProcessingHistory, VideoKnowledgeArtifact } from '../../types';
import { openPathInSystem } from '../../utils/desktop';
import { fire } from '../../utils/fire';
import { tr } from '../../utils/i18n';
import { safeExternalHttpUrl } from '../../utils/SafeExternalUrl';
import type { DetailTab, ViewContext } from '../context';
import { part, redrawPart } from '../redraw';
import { RunDetailsModal } from '../RunDetailsModal';
import {
  caughtText,
  copyText,
  coverFor,
  coverImage,
  emptyState,
  formatElapsed,
  formatRelative,
  iconButton,
  languageLabel,
  logLines,
  modeLabel,
  parseLocaleTime,
  platformText,
  safeCoverUrl,
  segmented,
  showMenu,
  statusPill,
  textButton,
  toast,
} from '../ui';
import { renderPointsPage } from './PointsPage';
import { mountPlayer, renderTranscriptPage } from './ReaderPanel';
import { renderSourceHealth } from './SourceHealthCard';

/** 详情层：有结果时视频在上、要点和文稿在下；没有结果时是失败原因和日志。 */
export function renderDetailPanel(container: HTMLElement, ctx: ViewContext) {
  const ref = ctx.state.detail;
  if (!ref) return;

  if (ref.kind === 'note') {
    renderStoredArtifactDetail(container, ctx, ref.path, ref.artifactId);
    return;
  }
  if (ref.kind === 'job') {
    const job = ctx.plugin.jobs.get(ref.id);
    if (job) renderJobDetail(container, ctx, job);
    else ctx.closeDetail();
    return;
  }

  const record = (ctx.plugin.settings.history || []).find(
    (item) => item.file === ref.file && item.time === ref.time,
  );
  if (!record) {
    ctx.closeDetail();
    return;
  }
  const file = ctx.plugin.resolveHistoryNote(record);
  const target = historyDetailTarget(
    record,
    file?.path,
    file ? ctx.plugin.noteRecords.recordIdFor(file.path) : undefined,
  );
  if (target) {
    ctx.state.detail = target;
    ctx.state.detailTab = 'auto';
    renderStoredArtifactDetail(container, ctx, target.path, target.artifactId);
    return;
  }
  renderRecordDetail(container, ctx, record);
}

function detailBar(head: HTMLElement, ctx: ViewContext): HTMLElement {
  const bar = part(head.createDiv({ cls: 'vs-detail-bar' }));
  iconButton(bar, 'arrow-left', tr('返回列表', 'Back to list', '一覧に戻る'), () =>
    ctx.closeDetail(),
  );
  return bar;
}

interface RunFacts {
  title: string;
  state: string;
  platform?: string;
  /** What to call the source; nothing when it is not known. */
  source: string;
  author?: string;
  mode: string;
  language?: string;
  when?: string;
  tookMs?: number;
  url?: string;
  cover?: string;
}

/**
 * A page without a player: the same bar as a result, the cover when there is one, and what the
 * run was. Returns the page's body.
 */
function renderPlainPage(container: HTMLElement, ctx: ViewContext, run: RunFacts): HTMLElement {
  const head = part(container.createDiv({ cls: 'vs-detail-head' }));
  detailBar(head, ctx);
  if (run.cover) {
    const box = head.createDiv({ cls: 'vs-reader-player' });
    coverImage(box, 'vs-reader-player-cover', run.cover, () => box.hide());
  }

  const body = part(container.createDiv({ cls: 'vs-detail-main' }));
  body.createDiv({ text: run.title, cls: 'vs-detail-title' });
  const meta = part(body.createDiv({ cls: 'vs-meta-line' }));
  const pill = (text?: string) => meta.createSpan({ text, cls: 'vs-meta-pill' });
  statusPill(meta, run.state);
  if (run.source) {
    const source = pill();
    platformText(source, run.platform, run.source);
    if (run.author) source.createSpan({ text: ` · ${run.author}` });
  }
  pill(`${modeLabel(run.mode)}${run.language ? ` · ${languageLabel(run.language)}` : ''}`);
  if (run.when) pill(run.when);
  if (run.tookMs !== undefined) {
    const took = formatElapsed(run.tookMs);
    pill(tr(`耗时 ${took}`, `Took ${took}`, `所要時間 ${took}`));
  }
  if (run.url) body.createDiv({ text: run.url, cls: 'vs-meta-link' });
  return body;
}

function errorBox(body: HTMLElement, text: string) {
  const box = body.createDiv({ cls: 'vs-error-box' });
  setIcon(box.createDiv({ cls: 'vs-error-icon' }), 'alert-triangle');
  box.createDiv({ text, cls: 'vs-error-text' });
}

function renderJobDetail(
  container: HTMLElement,
  ctx: ViewContext,
  job: Job,
  persistedArtifact = false,
) {
  if (job.result && job.state !== 'error') {
    renderResultDetail(container, ctx, job, persistedArtifact);
    return;
  }
  const entry = job.notePath ? ctx.plugin.noteIndex.get(job.notePath) : undefined;
  const platform = job.platform || entry?.platform;
  const body = renderPlainPage(container, ctx, {
    title: job.title,
    state: job.state,
    platform,
    source: jobSourceLabel({ platform, input: job.input }),
    author: job.result?.video_author,
    mode: job.mode,
    language: job.language,
    tookMs: job.startedAt ? (job.endedAt || Date.now()) - job.startedAt : undefined,
    url: job.input.url,
    cover: coverFor(ctx, entry, job.input.url, job.result?.video_cover),
  });

  const { error } = job;
  if (job.state === 'error' && error && !renderSourceHealth(body, ctx, job)) {
    errorBox(body, error);
    const actions = body.createDiv({ cls: 'vs-detail-actions' });
    textButton(
      actions,
      tr('重试（跳过缓存）', 'Retry (skip cache)', '再試行（キャッシュなし）'),
      () => {
        ctx.plugin.jobs.retry(job.id);
        ctx.closeDetail();
      },
      'is-primary is-fill',
    );
    textButton(actions, tr('复制错误', 'Copy error', 'エラーをコピー'), () => copyText(error));
    if (/cookie|登录|login|403|需要验证/i.test(error)) {
      textButton(
        actions,
        tr('打开 cookies 目录', 'Open cookies folder', 'cookies フォルダを開く'),
        () => openCookiesFolder(ctx),
      );
    }
  }
  renderLogs(body, job);
}

/** The player stays on top; below it, the points and the transcript follow the same playback. */
function renderResultDetail(
  container: HTMLElement,
  ctx: ViewContext,
  job: Job,
  persisted: boolean,
) {
  const { result } = job;
  if (!result) return;
  const entry = job.notePath ? ctx.plugin.noteIndex.get(job.notePath) : undefined;

  const page = container.createDiv({ cls: 'vs-detail' });
  const head = page.createDiv({ cls: 'vs-detail-head' });
  const bar = renderDetailBar(head, ctx, job, persisted);
  ctx.state.redrawBar = () => redrawPart(bar, renderDetailBar(createDiv(), ctx, job, persisted));
  ctx.registerPanelCleanup(() => {
    ctx.state.redrawBar = undefined;
  });

  const player = mountPlayer(
    head.createDiv({ cls: 'vs-reader-player' }),
    ctx,
    job,
    safeCoverUrl(result.video_cover) || entry?.cover,
  );

  head.createDiv({ text: job.title, cls: 'vs-detail-title', attr: { title: job.title } });
  const facts = [
    jobSourceLabel({ platform: job.platform || entry?.platform, input: job.input }),
    result.video_author,
    result.video_duration || entry?.duration,
  ].filter(Boolean);
  head.createDiv({ text: facts.join(' · '), cls: 'vs-detail-meta' });

  const body = page.createDiv({ cls: 'vs-detail-scroll' });
  const pages = new Map<DetailTab, { label: string; el: HTMLElement; shown?: () => void }>();
  const addPage = (tab: DetailTab, label: string) => {
    const el = body.createDiv({ cls: 'vs-detail-page', attr: { role: 'tabpanel' } });
    pages.set(tab, { label, el });
    return el;
  };

  // Text that is in no note yet has nowhere else to be read before it is written.
  if (job.state === 'review' || !job.notePath) {
    renderPreview(addPage('body', tr('正文', 'Note', '本文')), ctx, job);
  }
  const followers: Array<(seconds: number) => void> = [];
  if (hasPoints(result)) {
    const points = renderPointsPage(addPage('points', tr('要点', 'Points', '要点')), ctx, result, {
      onSeek: (seconds) => player.seek(seconds),
      canSeek: player.canSeek,
    });
    followers.push((seconds) => points.follow(seconds));
  }
  const transcriptEl = addPage('transcript', tr('文稿', 'Transcript', '文字起こし'));
  const transcript = renderTranscriptPage(transcriptEl, ctx, job, player);
  followers.push((seconds) => transcript.follow(seconds));
  ctx.registerPanelCleanup(
    player.onTimeChange((seconds) => followers.forEach((follow) => follow(seconds))),
  );

  const preferred: DetailTab = pages.has('body')
    ? 'body'
    : result.evidence_claims?.length
      ? 'points'
      : 'transcript';
  const wanted = ctx.state.detailTab;
  let active = pages.has(wanted) ? wanted : preferred;

  const tabRow = head.createDiv({ cls: 'vs-detail-tabs' });
  const show = (tab: DetailTab, focus = false) => {
    active = tab;
    ctx.state.detailTab = tab;
    pages.forEach((item, key) => {
      item.el.hidden = key !== tab;
    });
    body.scrollTop = 0;
    drawTabs(focus);
    if (tab === 'transcript') transcript.shown();
  };
  const drawTabs = (focus: boolean) => {
    tabRow.empty();
    if (pages.size > 1) {
      const tabs = segmented(
        tabRow,
        [...pages].map(([value, item]) => ({ value, label: item.label })),
        active,
        (value) => show(value, true),
      );
      if (focus) tabs.querySelector<HTMLElement>('.is-active')?.focus();
    } else {
      tabRow.createSpan({ text: pages.get(active)?.label ?? '', cls: 'vs-page-heading' });
    }
    if (result.video_segments?.length) {
      iconButton(
        tabRow,
        'search',
        tr('搜索文稿', 'Search the transcript', '文字起こしを検索'),
        () => {
          if (active !== 'transcript') show('transcript');
          transcript.openSearch();
        },
        'vs-detail-search',
      );
    }
  };
  show(active);

  const { artifact } = result;
  if (!artifact?.artifact_id) return;
  const open = {
    artifactId: artifact.artifact_id,
    transcriptHash: artifact.transcript_hash,
    jump: (seconds: number) => {
      player.seek(seconds);
      if (active === 'transcript') transcript.shown();
    },
  };
  ctx.state.openVideo = open;
  ctx.registerPanelCleanup(() => {
    if (ctx.state.openVideo === open) ctx.state.openVideo = undefined;
  });
}

function renderDetailBar(head: HTMLElement, ctx: ViewContext, job: Job, persisted: boolean) {
  const bar = detailBar(head, ctx);
  if (job.state === 'review') {
    textButton(
      bar,
      tr('写入笔记', 'Write note', 'ノートに書き込む'),
      fire(async () => {
        if (await ctx.plugin.jobService.writeResult(job)) {
          toast('已写入笔记', 'Written to the note', 'ノートに書き込みました');
          ctx.closeDetail();
        }
      }),
      'is-primary',
    );
  } else if (job.notePath) {
    const open = tr('打开笔记', 'Open note', 'ノートを開く');
    textButton(
      bar,
      open,
      fire(() => ctx.openNote(job.notePath!)),
      'is-primary',
    );
  }
  iconButton(bar, 'more-horizontal', tr('更多', 'More', 'その他'), (event) =>
    showMenu(event, detailMenu(ctx, job, persisted)),
  );
  return bar;
}

function detailMenu(
  ctx: ViewContext,
  job: Job,
  persisted: boolean,
): Parameters<typeof showMenu>[1] {
  const { result } = job;
  if (!result) return [];
  const { jobService } = ctx.plugin;
  const url = safeExternalHttpUrl(job.input.url || result.artifact?.source_url || '');
  const { video_transcript: transcript, learning } = result;
  const cards = (learning?.flashcards?.length || 0) + (learning?.questions?.length || 0);
  const study = job.state === 'success' || job.state === 'review';
  const copy = (text: string, done: string) => async () => {
    await navigator.clipboard.writeText(text);
    new Notice(done);
  };
  return [
    !!url && {
      title: tr('在浏览器里打开视频', 'Open the video in the browser', '動画をブラウザで開く'),
      icon: 'external-link',
      onClick: () => void window.open(url, '_blank', 'noopener,noreferrer'),
    },
    study &&
      !!job.notePath &&
      (cards > 0
        ? {
            title: tr(`开始复习 · ${cards}`, `Start review · ${cards}`, `復習を始める · ${cards}`),
            icon: 'graduation-cap',
            onClick: async () => {
              const file = targetNote(ctx, job);
              if (file) await ctx.plugin.openLearningReviewForFile(file);
            },
          }
        : {
            title: tr('生成学习卡', 'Make study cards', '学習カードを作る'),
            icon: 'graduation-cap',
            onClick: () =>
              queueUpgrade(
                ctx,
                job,
                {
                  processingDepth: job.input.processingDepth || 'evidence',
                  attentionAssessment: Boolean(result.attention),
                  generateLearning: true,
                },
                tr(
                  '已提交学习卡生成任务',
                  'Sent to generate learning cards',
                  '学習カードの生成に送りました',
                ),
              ),
          }),
    study &&
      !result.attention && {
        title: tr('判断值不值得看', 'Check if it is worth watching', '見る価値を判定する'),
        icon: 'eye',
        onClick: () =>
          queueUpgrade(
            ctx,
            job,
            { processingDepth: 'quick', attentionAssessment: true, generateLearning: false },
            tr(
              '已提交快速观看判断',
              'Sent for a quick worth-watching check',
              '見る価値の簡易判定に送りました',
            ),
          ),
      },
    // 三个低频写入动作：只有刚处理完的结果才有
    !persisted && {
      title: tr('新建笔记', 'New note', '新しいノート'),
      icon: 'file-plus',
      separatorBefore: true,
      onClick: async () => {
        await jobService.createNoteFromResult(job);
        ctx.refresh();
      },
    },
    !persisted && {
      title: tr('应用到当前笔记', 'Apply to the current note', '現在のノートに適用'),
      icon: 'save',
      onClick: () => jobService.applyToActiveNote(result, job.mode),
    },
    !persisted && {
      title: tr(
        '插入当前笔记末尾',
        'Insert at the end of the current note',
        '現在のノートの末尾に挿入',
      ),
      icon: 'text-cursor-input',
      onClick: () => jobService.insertIntoActiveNote(result),
    },
    !!transcript && {
      title: tr('复制文稿', 'Copy transcript', '文字起こしをコピー'),
      icon: 'copy',
      separatorBefore: true,
      onClick: copy(
        transcript,
        tr('已复制文稿', 'Transcript copied', '文字起こしをコピーしました'),
      ),
    },
    {
      title: tr('复制数据（JSON）', 'Copy data (JSON)', 'データをコピー（JSON）'),
      icon: 'braces',
      separatorBefore: !transcript,
      onClick: copy(
        JSON.stringify(result, null, 2),
        tr('已复制数据', 'Data copied', 'データをコピーしました'),
      ),
    },
    {
      title: tr('处理记录', 'About this run', '処理の記録'),
      icon: 'file-clock',
      onClick: () => new RunDetailsModal(ctx.plugin.app, job, persisted).open(),
    },
    job.state === 'review' && {
      title: tr('丢弃结果', 'Discard result', '結果を破棄'),
      icon: 'trash-2',
      separatorBefore: true,
      onClick: async () => {
        await jobService.discardResult(job);
        ctx.closeDetail();
      },
    },
  ];
}

function renderStoredArtifactDetail(
  container: HTMLElement,
  ctx: ViewContext,
  notePath: string,
  artifactId: string,
) {
  // Most records open at once; the waiting page would only flash by.
  const waiting = window.setTimeout(
    () =>
      emptyState(
        container,
        'loader',
        tr('正在打开…', 'Opening…', '開いています…'),
        tr(
          '正在读取时间轴和重点',
          'Reading the timeline and highlights',
          'タイムラインとハイライトを読み込んでいます',
        ),
      ),
    300,
  );
  let active = true;
  ctx.registerPanelCleanup(() => {
    active = false;
    window.clearTimeout(waiting);
  });

  void ctx.plugin.artifactStore
    .load(artifactId)
    .finally(() => window.clearTimeout(waiting))
    .then((artifact) => {
      const ref = ctx.state.detail;
      if (
        !active ||
        ref?.kind !== 'note' ||
        ref.path !== notePath ||
        ref.artifactId !== artifactId
      ) {
        return;
      }
      container.empty();
      renderJobDetail(container, ctx, artifactToJob(artifact, notePath), true);
    })
    .catch((error) => {
      if (!active) return;
      container.empty();
      emptyState(
        container,
        'alert-triangle',
        tr('打不开这条记录', 'Cannot open this record', 'この記録を開けません'),
        caughtText(error),
      );
      const actions = container.createDiv({ cls: 'vs-detail-actions' });
      textButton(
        actions,
        tr('返回笔记库', 'Back to library', 'ライブラリに戻る'),
        () => ctx.closeDetail(),
        'is-primary',
      );
      textButton(
        actions,
        tr('打开笔记', 'Open note', 'ノートを開く'),
        fire(() => ctx.openNote(notePath)),
      );
    });
}

function artifactToJob(artifact: VideoKnowledgeArtifact, notePath: string): Job {
  const { source, provenance } = artifact;
  const createdAt = Date.parse(artifact.created_at) || Date.now();
  const endedAt = Date.parse(artifact.updated_at) || createdAt;
  return {
    id: `artifact-${artifact.artifact_id}`,
    title:
      artifact.title ||
      notePath.split('/').pop()?.replace(/\.md$/i, '') ||
      tr('视频工件', 'Video artifact', '動画アーティファクト'),
    notePath,
    input: {
      url: source.url,
      localFile: source.local_file,
      artifactId: artifact.artifact_id,
      processingDepth: provenance.processing_depth,
    },
    mode: 'summary',
    language: 'zh',
    useCache: true,
    state: 'success',
    createdAt,
    endedAt,
    logs: [],
    platform: artifact.platform,
    result: {
      video_title: artifact.title,
      video_author: artifact.author,
      video_duration: artifact.duration,
      video_cover: artifact.cover,
      video_platform: artifact.platform,
      video_transcript: artifact.transcript,
      transcript_source: provenance.transcript_source,
      timing_quality: artifact.timing_quality,
      video_segments: artifact.segments,
      evidence_claims: artifact.claims,
      visual_evidence: artifact.visual_evidence,
      content_type: artifact.content_type,
      attention: artifact.attention,
      learning: artifact.learning,
      related_notes: artifact.related_notes,
      artifact: {
        ...provenance,
        artifact_id: artifact.artifact_id,
        source_url: source.url,
        source_hash: source.source_hash,
      },
    },
  };
}

/** The note of a result; says so when it is gone. */
function targetNote(ctx: ViewContext, job: Job): TFile | null {
  const file = ctx.plugin.app.vault.getAbstractFileByPath(job.notePath || '');
  if (file instanceof TFile) return file;
  toast('目标笔记已不存在', 'The target note no longer exists', '対象のノートがもうありません');
  return null;
}

/** Runs the note again for something its result does not have yet, shown before it is written. */
async function queueUpgrade(
  ctx: ViewContext,
  job: Job,
  options: Partial<SubmitOptions>,
  sent: string,
) {
  if (!job.notePath) {
    toast(
      '先把结果保存为笔记，才能追加处理',
      'Save the result as a note before adding processing',
      '処理を追加する前に、結果をノートとして保存してください',
    );
    return;
  }
  const file = targetNote(ctx, job);
  if (!file) return;
  const queued = await ctx.plugin.jobService.submitFile(file, {
    ...ctx.submitOptions(),
    ...options,
    previewBeforeWrite: true,
    useCache: true,
  });
  if (!queued) return;
  ctx.state.tab = 'jobs';
  ctx.closeDetail();
  new Notice(sent);
}

function renderPreview(body: HTMLElement, ctx: ViewContext, job: Job) {
  const result = job.result;
  if (!result) return;

  const fields = [
    result.video_title && tr('标题', 'title', 'タイトル'),
    result.video_author && tr('作者', 'author', '作者'),
    result.video_duration && tr('时长', 'duration', '長さ'),
    result.summary && tr('总结', 'summary', '要約'),
  ].filter(Boolean);
  if (fields.length > 0) {
    const names = fields.join(tr('、', ', ', '、'));
    body.createDiv({
      text: tr(
        `下面是要写进笔记的正文。属性里另写：${names}`,
        `This is the text that goes into the note. Properties also get: ${names}`,
        `ノートに書き込む本文です。プロパティにも書き込みます：${names}`,
      ),
      cls: 'vs-hint',
    });
  }

  const markdown = notePreviewMarkdown(ctx.plugin.jobService.previewText(job));
  const markdownEl = body.createDiv({ cls: 'vs-markdown' });
  if (!markdown) {
    markdownEl.setText(
      tr(
        '这次没有返回可写入的正文',
        'Nothing writable came back this time',
        '今回は書き込める内容が返ってきませんでした',
      ),
    );
    return;
  }
  // Markdown 渲染挂在当前面板的生命周期上，面板重画时一并卸载，不挂在插件实例上。
  const component = new Component();
  component.load();
  ctx.registerPanelCleanup(() => component.unload());
  void MarkdownRenderer.render(ctx.plugin.app, markdown, markdownEl, job.notePath || '', component);
}

function renderRecordDetail(container: HTMLElement, ctx: ViewContext, record: ProcessingHistory) {
  const entry = ctx.plugin.noteIndex.getAll().find((item) => item.basename === record.file);
  const platform = record.platform || entry?.platform;
  const time = parseLocaleTime(record.time);
  const body = renderPlainPage(container, ctx, {
    title: record.file,
    state: record.result,
    platform,
    source: platform ? platformLabel(platform) : '',
    mode: record.mode,
    language: record.language,
    when: time ? formatRelative(time) : record.time,
    tookMs: record.durationMs || undefined,
    url: record.url,
    cover: coverFor(ctx, entry, record.url),
  });

  if (record.error) {
    errorBox(body, record.error);
  } else if (record.result === 'error') {
    body.createDiv({
      text: tr(
        '这条记录是旧版本写的，没有保存失败原因。重跑一次就能看到具体错误。',
        'This record was written by an older version without the failure reason. Run it again to see the error.',
        'この記録は失敗の理由を残さない旧バージョンで書かれました。エラーを見るには、もう一度実行してください。',
      ),
      cls: 'vs-hint',
    });
  }

  const actions = body.createDiv({ cls: 'vs-detail-actions' });
  const file = ctx.plugin.resolveHistoryNote(record);
  if (file) {
    textButton(
      actions,
      tr('打开笔记', 'Open note', 'ノートを開く'),
      fire(() => ctx.openNote(file.path)),
      'is-primary is-fill',
    );
    textButton(
      actions,
      tr('重跑（跳过缓存）', 'Run again (skip cache)', 'もう一度実行（キャッシュなし）'),
      fire(async () => {
        await ctx.plugin.jobService.submitRerun(file, { ...ctx.submitOptions(), useCache: false });
        ctx.closeDetail();
      }),
    );
  } else {
    body.createDiv({
      text: tr(
        `这篇笔记后来改名、移走或删掉了，记录里只留了当时的名字：${record.file}`,
        `The note was renamed, moved or deleted since; the record only kept its name then: ${record.file}`,
        `ノートはその後、名前変更・移動・削除されています。記録には当時の名前だけが残っています：${record.file}`,
      ),
      cls: 'vs-hint',
    });
  }
}

function renderLogs(container: HTMLElement, job: Job) {
  const box = part(container.createDiv({ cls: 'vs-log-box' }));
  if (job.logs.length === 0) {
    emptyState(
      box,
      'file-clock',
      tr('没有日志', 'No log', 'ログなし'),
      tr(
        '只有会上报进度的后端才会写日志',
        'Only backends that report progress write a log',
        '進行状況を返すバックエンドだけがログを書きます',
      ),
    );
    return;
  }
  logLines(box, job.logs, 'zh-CN');
}

function openCookiesFolder(ctx: ViewContext) {
  const path = ctx.plugin.settings.cookiesDirPath;
  if (!path) {
    toast(
      '还没配置 cookies 目录，先去插件设置里填',
      'No cookies folder yet; set it in the plugin settings first',
      'cookies フォルダがまだありません。先にプラグインの設定で指定してください',
    );
    return;
  }
  // 桌面端才有 shell；移动端直接提示
  if (!openPathInSystem(path)) {
    toast(`cookies 目录：${path}`, `Cookies folder: ${path}`, `cookies フォルダ：${path}`);
  }
}
