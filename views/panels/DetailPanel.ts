import { Component, MarkdownRenderer, Notice, TFile, setIcon } from 'obsidian';
import { DetailTab, ViewContext } from '../context';
import { Job } from '../../core/JobStore';
import { ProcessingHistory, VideoKnowledgeArtifact } from '../../types';
import {
  emptyState,
  formatElapsed,
  formatRelative,
  iconButton,
  MenuItemSpec,
  languageLabel,
  modeLabel,
  parseLocaleTime,
  platformClass,
  segmented,
  showMenu,
  statusMeta,
  statusPill,
  textButton,
} from '../ui';
import { jobSourceLabel, normalizeRemoteCoverUrl, platformLabel } from '../../core/NoteIndex';
import { sanitizeGeneratedMarkdownActiveResources } from '../../core/KnowledgeMarkdown';
import { mountPlayer, renderTranscriptPage } from './ReaderPanel';
import { renderPointsPage } from './PointsPage';
import { hasPoints } from '../../core/PointList';

import { fire } from '../../utils/fire';
import { errorMessage } from '../../utils/errors';
import { openPathInSystem } from '../../utils/desktop';
import { isPlaceholderCover, smallerCover } from '../../core/CoverPlaceholder';
import { safeExternalHttpUrl } from '../../utils/SafeExternalUrl';
import { tr } from '../../utils/i18n';
import { RunDetailsModal } from '../RunDetailsModal';
import { renderSourceHealth } from './SourceHealthCard';
import { historyDetailTarget } from '../../core/NoteArtifactLinks';

/** 详情层：有结果时视频在上、要点和文稿在下；没有结果时是失败原因和日志。 */
export function renderDetailPanel(container: HTMLElement, ctx: ViewContext) {
  const ref = ctx.state.detail;
  if (!ref) return;

  if (ref.kind === 'job') {
    const job = ctx.plugin.jobs.get(ref.id);
    if (!job) {
      ctx.closeDetail();
      return;
    }
    renderJobDetail(container, ctx, job);
    return;
  }

  if (ref.kind === 'note') {
    renderStoredArtifactDetail(container, ctx, ref.path, ref.artifactId);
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

/** 封面横幅：返回、状态、时长都压在图上，省掉一整行 chrome */
function renderBanner(
  container: HTMLElement,
  ctx: ViewContext,
  options: { status: string; platform?: string; cover?: string; duration?: string },
) {
  const banner = container.createDiv({
    cls: `vs-banner ${platformClass(options.platform)}`,
  });
  // Shown only when there is no usable cover (.is-empty)
  setIcon(banner.createSpan({ cls: 'vs-banner-icon', attr: { 'aria-hidden': 'true' } }), 'play');
  if (options.cover) {
    const img = banner.createEl('img', {
      cls: 'vs-banner-img',
      attr: {
        src: options.cover,
        alt: '',
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      },
    });
    let src = options.cover;
    // A YouTube cover too large for this video: try the next size before giving up.
    const drop = () => {
      const smaller = smallerCover(src);
      if (smaller) {
        src = smaller;
        img.src = smaller;
        return;
      }
      img.remove();
      banner.addClass('is-empty');
    };
    img.addEventListener('error', drop);
    // YouTube's grey 120×90 stand-in is not a cover
    img.addEventListener('load', () => {
      if (isPlaceholderCover(src, img.naturalWidth, img.naturalHeight)) drop();
    });
  } else {
    banner.addClass('is-empty');
  }
  iconButton(
    banner,
    'arrow-left',
    tr('返回列表', 'Back to list', '一覧に戻る'),
    () => ctx.closeDetail(),
    'vs-banner-back',
  );
  statusPill(banner, options.status, { label: statusMeta(options.status).label }).addClass(
    'vs-banner-pill',
  );
  if (options.duration) {
    banner.createSpan({ text: options.duration, cls: 'vs-banner-time' });
  }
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
  const duration = job.result?.video_duration || entry?.duration;
  const resultCover = safeCoverUrl(job.result?.video_cover);
  if (!resultCover && entry && !entry.cover) ctx.plugin.noteIndex.ensureCover(entry.path);
  if (!resultCover && !entry?.cover && job.input.url) {
    ctx.plugin.noteIndex.ensureCoverForUrl(job.input.url);
  }

  renderBanner(container, ctx, {
    status: job.state,
    platform: job.platform || entry?.platform,
    cover: resultCover || entry?.cover || ctx.plugin.noteIndex.coverForUrl(job.input.url),
    duration,
  });

  const body = container.createDiv({ cls: 'vs-detail-main' });
  body.createDiv({ text: job.title, cls: 'vs-detail-title' });

  const meta = body.createDiv({ cls: 'vs-meta-line' });
  const platformPill = meta.createSpan({ cls: 'vs-meta-pill' });
  platformPill.createSpan({
    text: jobSourceLabel({ platform: job.platform || entry?.platform, input: job.input }),
    cls: `vs-platform ${platformClass(job.platform || entry?.platform)}`,
  });
  if (job.result?.video_author) platformPill.createSpan({ text: ` · ${job.result.video_author}` });
  meta.createSpan({
    text: `${modeLabel(job.mode)} · ${languageLabel(job.language)}`,
    cls: 'vs-meta-pill',
  });
  if (job.startedAt) {
    meta.createSpan({
      text: tr(
        `耗时 ${formatElapsed((job.endedAt || Date.now()) - job.startedAt)}`,
        `Took ${formatElapsed((job.endedAt || Date.now()) - job.startedAt)}`,
        `所要時間 ${formatElapsed((job.endedAt || Date.now()) - job.startedAt)}`,
      ),
      cls: 'vs-meta-pill',
    });
  }
  if (job.input.url) body.createDiv({ text: job.input.url, cls: 'vs-meta-link' });

  if (job.state === 'error' && job.error && renderSourceHealth(body, ctx, job)) {
    renderLogs(body, job);
    return;
  }

  if (job.state === 'error' && job.error) {
    const errorBox = body.createDiv({ cls: 'vs-error-box' });
    const icon = errorBox.createDiv({ cls: 'vs-error-icon' });
    setIcon(icon, 'alert-triangle');
    errorBox.createDiv({ text: job.error, cls: 'vs-error-text' });

    const errorActions = body.createDiv({ cls: 'vs-detail-actions' });
    textButton(
      errorActions,
      tr('重试（跳过缓存）', 'Retry (skip cache)', '再試行（キャッシュなし）'),
      () => {
        ctx.plugin.jobs.retry(job.id);
        ctx.closeDetail();
      },
      'is-primary is-fill',
    );
    textButton(errorActions, tr('复制错误', 'Copy error', 'エラーをコピー'), () => {
      void navigator.clipboard.writeText(job.error || '');
      new Notice(tr('已复制', 'Copied', 'コピーしました'));
    });
    if (isCookieError(job.error)) {
      textButton(
        errorActions,
        tr('打开 cookies 目录', 'Open cookies folder', 'cookies フォルダを開く'),
        () => openCookiesFolder(ctx),
      );
    }
    renderLogs(body, job);
    return;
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
  renderDetailBar(head, ctx, job, persisted);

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
}

function renderDetailBar(head: HTMLElement, ctx: ViewContext, job: Job, persisted: boolean) {
  const bar = head.createDiv({ cls: 'vs-detail-bar' });
  iconButton(bar, 'arrow-left', tr('返回列表', 'Back to list', '一覧に戻る'), () =>
    ctx.closeDetail(),
  );
  if (job.state === 'review') {
    textButton(
      bar,
      tr('写入笔记', 'Write note', 'ノートに書き込む'),
      fire(async () => {
        if (await ctx.plugin.jobService.writeResult(job)) {
          new Notice(tr('已写入笔记', 'Written to the note', 'ノートに書き込みました'));
          ctx.closeDetail();
        }
      }),
      'is-primary',
    );
  } else if (job.notePath) {
    textButton(
      bar,
      tr('打开笔记', 'Open note', 'ノートを開く'),
      fire(() => ctx.openNote(job.notePath!)),
      'is-primary',
    );
  }
  iconButton(bar, 'more-horizontal', tr('更多', 'More', 'その他'), (event) =>
    showMenu(event, detailMenu(ctx, job, persisted)),
  );
}

function detailMenu(ctx: ViewContext, job: Job, persisted: boolean): MenuItemSpec[] {
  const { result } = job;
  if (!result) return [];
  const items: MenuItemSpec[] = [];
  const url = safeExternalHttpUrl(job.input.url || result.artifact?.source_url || '');
  if (url) {
    items.push({
      title: tr('在浏览器里打开视频', 'Open the video in the browser', '動画をブラウザで開く'),
      icon: 'external-link',
      onClick: () => void window.open(url, '_blank', 'noopener,noreferrer'),
    });
  }
  items.push(...studyMenu(ctx, job));
  if (!persisted) items.push(...writeMenu(ctx, job));

  const copy = (text: string, done: string) => async () => {
    await navigator.clipboard.writeText(text);
    new Notice(done);
  };
  if (result.video_transcript) {
    items.push({
      title: tr('复制文稿', 'Copy transcript', '文字起こしをコピー'),
      icon: 'copy',
      separatorBefore: true,
      onClick: copy(
        result.video_transcript,
        tr('已复制文稿', 'Transcript copied', '文字起こしをコピーしました'),
      ),
    });
  }
  items.push(
    {
      title: tr('复制数据（JSON）', 'Copy data (JSON)', 'データをコピー（JSON）'),
      icon: 'braces',
      separatorBefore: !result.video_transcript,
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
  );
  if (job.state === 'review') {
    items.push({
      title: tr('丢弃结果', 'Discard result', '結果を破棄'),
      icon: 'trash-2',
      separatorBefore: true,
      onClick: async () => {
        await ctx.plugin.jobService.discardResult(job);
        ctx.closeDetail();
      },
    });
  }
  return items;
}

function studyMenu(ctx: ViewContext, job: Job): MenuItemSpec[] {
  if (job.state !== 'success' && job.state !== 'review') return [];
  const { result } = job;
  const items: MenuItemSpec[] = [];
  const count =
    (result?.learning?.flashcards?.length || 0) + (result?.learning?.questions?.length || 0);
  if (count > 0 && job.notePath) {
    items.push({
      title: tr(`开始复习 · ${count}`, `Start review · ${count}`, `復習を始める · ${count}`),
      icon: 'graduation-cap',
      onClick: async () => {
        const file = ctx.plugin.app.vault.getAbstractFileByPath(job.notePath || '');
        if (file instanceof TFile) {
          await ctx.plugin.openLearningReviewForFile(file);
          return;
        }
        new Notice(
          tr(
            '目标笔记已不存在',
            'The target note no longer exists',
            '対象のノートがもうありません',
          ),
        );
      },
    });
  } else if (job.notePath) {
    items.push({
      title: tr('生成学习卡', 'Make study cards', '学習カードを作る'),
      icon: 'graduation-cap',
      onClick: () => queueLearningUpgrade(ctx, job),
    });
  }
  if (!result?.attention) {
    items.push({
      title: tr('判断值不值得看', 'Check if it is worth watching', '見る価値を判定する'),
      icon: 'eye',
      onClick: () => queueKnowledgeUpgrade(ctx, job, 'quick'),
    });
  }
  return items;
}

/** 四个低频写入动作：只有刚处理完的结果才有 */
function writeMenu(ctx: ViewContext, job: Job): MenuItemSpec[] {
  return [
    {
      title: tr('新建笔记', 'New note', '新しいノート'),
      icon: 'file-plus',
      separatorBefore: true,
      onClick: async () => {
        await ctx.plugin.jobService.createNoteFromResult(job);
        ctx.renderPanels();
      },
    },
    {
      title: tr('应用到当前笔记', 'Apply to the current note', '現在のノートに適用'),
      icon: 'save',
      onClick: async () => {
        if (job.result) await ctx.plugin.jobService.applyToActiveNote(job.result, job.mode);
      },
    },
    {
      title: tr(
        '插入当前笔记末尾',
        'Insert at the end of the current note',
        '現在のノートの末尾に挿入',
      ),
      icon: 'text-cursor-input',
      onClick: async () => {
        if (job.result) await ctx.plugin.jobService.insertIntoActiveNote(job.result);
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
  emptyState(
    container,
    'loader',
    tr('正在打开…', 'Opening…', '開いています…'),
    tr(
      '正在读取时间轴和重点',
      'Reading the timeline and highlights',
      'ローカルの記録からタイムラインとハイライトを復元しています',
    ),
  );
  let active = true;
  ctx.registerPanelCleanup(() => {
    active = false;
  });

  void ctx.plugin.artifactStore
    .load(artifactId)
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
        error instanceof Error ? errorMessage(error) : String(error),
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
      url: artifact.source.url,
      localFile: artifact.source.local_file,
      artifactId: artifact.artifact_id,
      processingDepth: artifact.provenance.processing_depth,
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
      transcript_source: artifact.provenance.transcript_source,
      timing_quality: artifact.timing_quality,
      video_segments: artifact.segments,
      evidence_claims: artifact.claims,
      visual_evidence: artifact.visual_evidence,
      content_type: artifact.content_type,
      attention: artifact.attention,
      learning: artifact.learning,
      related_notes: artifact.related_notes,
      artifact: {
        ...artifact.provenance,
        artifact_id: artifact.artifact_id,
        source_url: artifact.source.url,
        source_hash: artifact.source.source_hash,
      },
    },
  };
}

async function queueKnowledgeUpgrade(ctx: ViewContext, job: Job, depth: 'quick') {
  if (!job.notePath) {
    new Notice(
      tr(
        '先把结果保存为笔记，才能追加处理',
        'Save the result as a note before adding processing',
        '処理を追加する前に、結果をノートとして保存してください',
      ),
    );
    return;
  }
  const file = ctx.plugin.app.vault.getAbstractFileByPath(job.notePath);
  if (!(file instanceof TFile)) {
    new Notice(
      tr('目标笔记已不存在', 'The target note no longer exists', '対象のノートがもうありません'),
    );
    return;
  }
  const queued = await ctx.plugin.jobService.submitFile(file, {
    ...ctx.submitOptions(),
    processingDepth: depth,
    attentionAssessment: true,
    generateLearning: false,
    previewBeforeWrite: true,
    useCache: true,
  });
  if (!queued) return;
  ctx.state.tab = 'jobs';
  ctx.closeDetail();
  new Notice(
    tr(
      '已提交快速观看判断',
      'Sent for a quick worth-watching check',
      '見る価値の簡易判定に送りました',
    ),
  );
}

async function queueLearningUpgrade(ctx: ViewContext, job: Job) {
  if (!job.notePath) {
    new Notice(
      tr(
        '先把结果保存为笔记，才能生成学习卡',
        'Save the result as a note before generating learning cards',
        '学習カードを作る前に、結果をノートとして保存してください',
      ),
    );
    return;
  }
  const file = ctx.plugin.app.vault.getAbstractFileByPath(job.notePath);
  if (!(file instanceof TFile)) {
    new Notice(
      tr('目标笔记已不存在', 'The target note no longer exists', '対象のノートがもうありません'),
    );
    return;
  }
  const queued = await ctx.plugin.jobService.submitFile(file, {
    ...ctx.submitOptions(),
    processingDepth: job.input.processingDepth || 'evidence',
    attentionAssessment: Boolean(job.result?.attention),
    generateLearning: true,
    previewBeforeWrite: true,
    useCache: true,
  });
  if (!queued) return;
  ctx.state.tab = 'jobs';
  ctx.closeDetail();
  new Notice(
    tr('已提交学习卡生成任务', 'Sent to generate learning cards', '学習カードの生成に送りました'),
  );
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

  const markdown = sanitizeGeneratedMarkdownActiveResources(
    [
      result.summary ? tr(`## 总结\n\n${result.summary}`, `## Summary\n\n${result.summary}`) : '',
      result.note ? tr(`## 笔记\n\n${result.note}`, `## Notes\n\n${result.note}`) : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  );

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
  void MarkdownRenderer.render(
    ctx.plugin.app,
    markdown.slice(0, 6000),
    markdownEl,
    job.notePath || '',
    panelComponent(ctx),
  );
}

function renderRecordDetail(container: HTMLElement, ctx: ViewContext, record: ProcessingHistory) {
  const entry = ctx.plugin.noteIndex.getAll().find((item) => item.basename === record.file);
  if (entry && !entry.cover) ctx.plugin.noteIndex.ensureCover(entry.path);
  if (!entry?.cover && record.url) ctx.plugin.noteIndex.ensureCoverForUrl(record.url);
  renderBanner(container, ctx, {
    status: record.result,
    platform: record.platform || entry?.platform,
    cover: entry?.cover || ctx.plugin.noteIndex.coverForUrl(record.url),
    duration: entry?.duration,
  });

  const body = container.createDiv({ cls: 'vs-detail-main' });
  body.createDiv({ text: record.file, cls: 'vs-detail-title' });

  const meta = body.createDiv({ cls: 'vs-meta-line' });
  if (record.platform || entry?.platform) {
    const pill = meta.createSpan({ cls: 'vs-meta-pill' });
    pill.createSpan({
      text: platformLabel(record.platform || entry?.platform),
      cls: `vs-platform ${platformClass(record.platform || entry?.platform)}`,
    });
  }
  meta.createSpan({
    text: `${modeLabel(record.mode)}${record.language ? ` · ${languageLabel(record.language)}` : ''}`,
    cls: 'vs-meta-pill',
  });
  const time = parseLocaleTime(record.time);
  meta.createSpan({ text: time ? formatRelative(time) : record.time, cls: 'vs-meta-pill' });
  if (record.durationMs) {
    meta.createSpan({
      text: tr(
        `耗时 ${formatElapsed(record.durationMs)}`,
        `Took ${formatElapsed(record.durationMs)}`,
        `所要時間 ${formatElapsed(record.durationMs)}`,
      ),
      cls: 'vs-meta-pill',
    });
  }
  if (record.url) body.createDiv({ text: record.url, cls: 'vs-meta-link' });

  if (record.error) {
    const errorBox = body.createDiv({ cls: 'vs-error-box' });
    const icon = errorBox.createDiv({ cls: 'vs-error-icon' });
    setIcon(icon, 'alert-triangle');
    errorBox.createDiv({ text: record.error, cls: 'vs-error-text' });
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

function safeCoverUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cover = value.trim();
  if (!cover) return undefined;
  return normalizeRemoteCoverUrl(cover);
}

function renderLogs(container: HTMLElement, job: Job) {
  const box = container.createDiv({ cls: 'vs-log-box' });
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
  job.logs
    .slice()
    .reverse()
    .forEach((entry) => {
      const line = box.createDiv({ cls: 'vs-log-line' });
      line.createSpan({
        text: new Date(entry.time).toLocaleTimeString('zh-CN'),
        cls: 'vs-log-time',
      });
      line.createSpan({ text: entry.text, cls: 'vs-log-text' });
    });
}

function isCookieError(error: string): boolean {
  return /cookie|登录|login|403|需要验证/i.test(error);
}

function openCookiesFolder(ctx: ViewContext) {
  const path = ctx.plugin.settings.cookiesDirPath;
  if (!path) {
    new Notice(
      tr(
        '还没配置 cookies 目录，先去插件设置里填',
        'No cookies folder yet; set it in the plugin settings first',
        'cookies フォルダがまだありません。先にプラグインの設定で指定してください',
      ),
    );
    return;
  }
  // 桌面端才有 shell；移动端直接提示
  if (!openPathInSystem(path)) {
    new Notice(tr(`cookies 目录：${path}`, `Cookies folder: ${path}`, `cookies フォルダ：${path}`));
  }
}

/** Markdown 渲染挂在当前面板的生命周期上，面板重画时一并卸载，不挂在插件实例上。 */
function panelComponent(ctx: ViewContext): Component {
  const component = new Component();
  component.load();
  ctx.registerPanelCleanup(() => component.unload());
  return component;
}
