import { Component, MarkdownRenderer, Notice, TFile, setIcon } from 'obsidian';
import { ViewContext } from '../context';
import { Job } from '../../core/JobStore';
import { ProcessingHistory, VideoKnowledgeArtifact } from '../../types';
import {
  emptyState,
  formatElapsed,
  formatRelative,
  iconButton,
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
import {
  renderEvidenceMarkdown,
  sanitizeGeneratedMarkdownActiveResources,
} from '../../core/KnowledgeMarkdown';
import { renderReaderPanel } from './ReaderPanel';

import { fire } from '../../utils/fire';
import { errorMessage } from '../../utils/errors';
import { openPathInSystem } from '../../utils/desktop';
import { isPlaceholderCover, smallerCover } from '../../core/CoverPlaceholder';
import { tr } from '../../utils/i18n';
import { contentTypeLabel } from '../../utils/labels';
import { renderSourceHealth } from './SourceHealthCard';
import { historyDetailTarget } from '../../core/NoteArtifactLinks';
/** 详情层：结果预览 + 写入方式 + 失败日志。写入笔记前能先看到要写什么。 */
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
    // The same tab a stored record opens on from the library: the read-along, not a write preview.
    ctx.state.detailTab = 'reader';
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
  banner.createSpan({ cls: 'vs-banner-bar' });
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
  // Open note (or Write note) sits under the title, not below the preview and the log.
  const actions = body.createDiv({ cls: 'vs-detail-actions' });

  renderKnowledgeSignals(body, ctx, job);

  if (job.state === 'error' && job.error && renderSourceHealth(body, ctx, job)) {
    actions.remove();
    renderLogs(body, job);
    return;
  }

  if (job.state === 'error' && job.error) {
    actions.remove();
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

  if (!job.result) {
    actions.remove();
    renderLogs(body, job);
    return;
  }

  segmented(
    body,
    [
      { value: 'reader', label: tr('陪读', 'Reader', 'リーダー') },
      { value: 'evidence', label: tr('证据', 'Evidence', '根拠') },
      { value: 'preview', label: tr('预览', 'Preview', 'プレビュー') },
      { value: 'transcript', label: tr('文稿', 'Transcript', '文字起こし') },
      { value: 'meta', label: tr('元数据', 'Metadata', 'メタデータ') },
      { value: 'logs', label: tr('日志', 'Log', 'ログ') },
    ],
    ctx.state.detailTab,
    (value) => {
      ctx.state.detailTab = value;
      ctx.renderPanels();
    },
  );

  const pane = body.createDiv({ cls: 'vs-detail-body' });
  switch (ctx.state.detailTab) {
    case 'reader':
      renderReaderPanel(pane, ctx, job);
      break;
    case 'evidence':
      renderEvidence(pane, ctx, job);
      break;
    case 'transcript':
      renderText(
        pane,
        job.result.video_transcript,
        tr(
          '这次没有返回文稿',
          'No transcript came back this time',
          '今回は文字起こしが返ってきませんでした',
        ),
      );
      break;
    case 'meta':
      renderText(
        pane,
        JSON.stringify(job.result, null, 2).slice(0, 8000),
        tr('没有元数据', 'No metadata', 'メタデータなし'),
      );
      break;
    case 'logs':
      renderLogs(pane, job);
      break;
    default:
      renderPreview(pane, ctx, job, persistedArtifact);
  }

  if (job.state === 'review') {
    const write = textButton(
      actions,
      tr('写入笔记', 'Write note', 'ノートに書き込む'),
      fire(async () => {
        if (await ctx.plugin.jobService.writeResult(job)) {
          new Notice(tr('已写入笔记', 'Written to the note', 'ノートに書き込みました'));
          ctx.closeDetail();
        }
      }),
      'is-primary is-fill has-icon',
    );
    prependIcon(write, 'check');
  } else if (job.notePath) {
    const open = textButton(
      actions,
      tr('打开笔记', 'Open note', 'ノートを開く'),
      fire(() => ctx.openNote(job.notePath!)),
      'is-primary is-fill has-icon',
    );
    prependIcon(open, 'file-text');
  }

  if (persistedArtifact) {
    const copy = textButton(
      actions,
      tr('复制工件 JSON', 'Copy artifact JSON', 'アーティファクトの JSON をコピー'),
      () => {
        void navigator.clipboard.writeText(JSON.stringify(job.result, null, 2));
        new Notice(
          tr('已复制工件 JSON', 'Artifact JSON copied', 'アーティファクトの JSON をコピーしました'),
        );
      },
    );
    prependIcon(copy, 'clipboard');
  } else {
    // 四个低频写入动作收进"更多"，不再六个按钮平铺
    const more = textButton(actions, tr('更多', 'More', 'その他'), () => undefined, 'has-caret');
    more.addEventListener('click', (event) => {
      showMenu(event, [
        {
          title: tr('新建笔记', 'New note', '新しいノート'),
          icon: 'file-plus',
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
        {
          title: tr('复制 JSON', 'Copy JSON', 'JSON をコピー'),
          icon: 'clipboard',
          onClick: () => {
            void navigator.clipboard.writeText(JSON.stringify(job.result, null, 2));
            new Notice(tr('已复制 JSON', 'JSON copied', 'JSON をコピーしました'));
          },
        },
      ]);
    });
    prependCaret(more);

    if (job.state === 'review') {
      iconButton(
        actions,
        'trash-2',
        tr('丢弃结果', 'Discard result', '結果を破棄'),
        fire(async () => {
          await ctx.plugin.jobService.discardResult(job);
          ctx.closeDetail();
        }),
        'vs-icon-btn-boxed is-danger',
      );
    }
  }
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
    tr('正在加载同步陪读…', 'Loading the reader…', 'リーダーを読み込み中…'),
    tr(
      '从本地 sidecar 恢复时间轴和重点',
      'Restoring the timeline and highlights from the local sidecar',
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
        tr('无法打开同步陪读', 'Cannot open the reader', 'リーダーを開けません'),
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

function renderKnowledgeSignals(body: HTMLElement, ctx: ViewContext, job: Job) {
  const result = job.result;
  if (!result) return;
  const hasSignals =
    result.content_type ||
    result.attention ||
    result.visual_evidence?.length ||
    result.learning ||
    job.input.processingDepth;
  if (!hasSignals) return;

  const signals = body.createDiv({ cls: 'vs-knowledge-signals' });
  if (result.content_type) {
    const route = signals.createDiv({ cls: 'vs-signal' });
    const icon = route.createSpan({ cls: 'vs-signal-icon' });
    setIcon(icon, 'route');
    route.createSpan({
      text: tr(
        `结构 · ${contentTypeLabel(result.content_type)}`,
        `Structure · ${contentTypeLabel(result.content_type)}`,
        `構成 · ${contentTypeLabel(result.content_type)}`,
      ),
    });
  }
  if (result.attention) {
    const decision = signals.createDiv({
      cls: `vs-signal is-attention is-${result.attention.action}`,
    });
    const icon = decision.createSpan({ cls: 'vs-signal-icon' });
    setIcon(
      icon,
      result.attention.action === 'watch'
        ? 'eye'
        : result.attention.action === 'skim'
          ? 'scan'
          : 'skip-forward',
    );
    const score =
      typeof result.attention.score === 'number'
        ? ` · ${Math.round(result.attention.score * 100)}`
        : '';
    decision.createSpan({ text: `${attentionLabel(result.attention.action)}${score}` });
  }
  if (result.visual_evidence?.length) {
    const visual = signals.createDiv({ cls: 'vs-signal is-visual' });
    const icon = visual.createSpan({ cls: 'vs-signal-icon' });
    setIcon(icon, 'scan-eye');
    visual.createSpan({
      text: tr(
        `真实画面证据 · ${result.visual_evidence.length}`,
        `Real visual evidence · ${result.visual_evidence.length}`,
        `画面からの根拠 · ${result.visual_evidence.length}`,
      ),
    });
  }
  const learningCount =
    (result.learning?.flashcards?.length || 0) + (result.learning?.questions?.length || 0);
  if (learningCount > 0) {
    const learning = signals.createDiv({ cls: 'vs-signal is-learning' });
    const icon = learning.createSpan({ cls: 'vs-signal-icon' });
    setIcon(icon, 'graduation-cap');
    learning.createSpan({
      text: tr(
        `学习练习 · ${learningCount}`,
        `Learning exercises · ${learningCount}`,
        `学習問題 · ${learningCount}`,
      ),
    });
  }

  if (result.attention) {
    const card = body.createDiv({
      cls: `vs-attention-card is-${result.attention.action}`,
    });
    const heading = card.createDiv({ cls: 'vs-attention-heading' });
    heading.createSpan({ text: attentionLabel(result.attention.action) });
    if (typeof result.attention.confidence === 'number') {
      heading.createSpan({
        text: tr(
          `置信 ${Math.round(result.attention.confidence * 100)}%`,
          `Confidence ${Math.round(result.attention.confidence * 100)}%`,
          `確信度 ${Math.round(result.attention.confidence * 100)}%`,
        ),
        cls: 'vs-attention-confidence',
      });
    }
    card.createDiv({ text: result.attention.rationale, cls: 'vs-attention-rationale' });
    const ranges = result.attention.must_watch || [];
    if (ranges.length > 0) {
      card.createDiv({
        text: tr(
          `优先看 ${ranges
            .slice(0, 3)
            .map((range) => `${formatShortTime(range.start)}–${formatShortTime(range.end)}`)
            .join('、')}`,
          `Watch first ${ranges
            .slice(0, 3)
            .map((range) => `${formatShortTime(range.start)}–${formatShortTime(range.end)}`)
            .join(', ')}`,
          `先に見る：${ranges
            .slice(0, 3)
            .map((range) => `${formatShortTime(range.start)}–${formatShortTime(range.end)}`)
            .join('、')}`,
        ),
        cls: 'vs-attention-ranges',
      });
    }
    if (result.attention.limitations?.length) {
      card.createDiv({
        text: tr(
          `限制：${result.attention.limitations.slice(0, 2).join('；')}`,
          `Limits: ${result.attention.limitations.slice(0, 2).join('; ')}`,
          `限界：${result.attention.limitations.slice(0, 2).join('、')}`,
        ),
        cls: 'vs-hint',
      });
    }
  }

  if (job.state !== 'success' && job.state !== 'review') return;
  const actionRow = body.createDiv({ cls: 'vs-signal-actions' });
  if (!result.attention) {
    textButton(
      actionRow,
      tr('先做观看判断', 'Get a watch verdict first', '先に視聴判定を出す'),
      fire(() => queueKnowledgeUpgrade(ctx, job, 'quick')),
      'has-icon',
    );
  }
  if (learningCount > 0 && job.notePath) {
    const review = textButton(
      actionRow,
      tr(
        `开始复习 · ${learningCount}`,
        `Start review · ${learningCount}`,
        `復習を始める · ${learningCount}`,
      ),
      () => {
        const file = ctx.plugin.app.vault.getAbstractFileByPath(job.notePath || '');
        if (!(file instanceof TFile)) {
          new Notice(
            tr(
              '目标笔记已不存在',
              'The target note no longer exists',
              '対象のノートがもうありません',
            ),
          );
          return;
        }
        void ctx.plugin.openLearningReviewForFile(file);
      },
      'has-icon',
    );
    prependIcon(review, 'graduation-cap');
  } else if (learningCount === 0 && job.notePath) {
    const generate = textButton(
      actionRow,
      tr('生成学习卡', 'Make study cards', '学習カードを作る'),
      fire(() => queueLearningUpgrade(ctx, job)),
      'has-icon',
    );
    prependIcon(generate, 'graduation-cap');
  }
  if (actionRow.childElementCount === 0) actionRow.remove();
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

function attentionLabel(action: 'watch' | 'skim' | 'skip'): string {
  return {
    watch: tr('值得完整观看', 'Worth watching in full', '全部見る価値あり'),
    skim: tr('建议选段浏览', 'Skim selected parts', '要所だけ見る'),
    skip: tr('可以跳过', 'Can skip', '飛ばしてよい'),
  }[action];
}

function formatShortTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function renderEvidence(container: HTMLElement, ctx: ViewContext, job: Job) {
  if (!job.result) return;
  const markdown = renderEvidenceMarkdown(
    job.result,
    job.input.url || job.result.artifact?.source_url,
  );
  const markdownEl = container.createDiv({ cls: 'vs-markdown vs-evidence-map' });
  void MarkdownRenderer.render(
    ctx.plugin.app,
    markdown,
    markdownEl,
    job.notePath || '',
    panelComponent(ctx),
  );
}

function prependIcon(button: HTMLElement, icon: string) {
  const holder = createSpan({ cls: 'vs-btn-icon' });
  setIcon(holder, icon);
  button.prepend(holder);
}

function prependCaret(button: HTMLElement) {
  const holder = createSpan({ cls: 'vs-btn-caret' });
  setIcon(holder, 'chevron-down');
  button.append(holder);
}

function renderPreview(body: HTMLElement, ctx: ViewContext, job: Job, persisted = false) {
  const result = job.result;
  if (!result) return;

  // A stored record keeps the timeline and transcript, not the note body: say where the body is
  // instead of counting it as 0 characters, which reads as lost content. Open note sits right
  // above the tabs, so the card does not repeat it.
  if (persisted && !result.note && !result.summary) {
    const card = body.createDiv({ cls: 'vs-write-card' });
    setIcon(card.createDiv({ cls: 'vs-write-icon' }), 'file-text');
    const text = card.createDiv({ cls: 'vs-write-text' });
    text.createDiv({
      text: tr('正文在笔记里', 'The body is in the note', '本文はノートにあります'),
    });
    if (result.video_transcript) {
      text.createDiv({
        text: tr(
          `这里存着时间轴和文稿（${result.video_transcript.length.toLocaleString()} 字）`,
          `Kept here: the timeline and transcript (${result.video_transcript.length.toLocaleString()} characters)`,
          `ここにはタイムラインと文字起こし（${result.video_transcript.length.toLocaleString()} 文字）を保存しています`,
        ),
      });
    }
    return;
  }

  const fields: string[] = [];
  if (result.video_title) fields.push('title');
  if (result.video_author) fields.push('author');
  if (result.video_duration) fields.push('duration');
  if (result.summary) fields.push('summary');

  const diff = body.createDiv({ cls: 'vs-write-card' });
  const diffIcon = diff.createDiv({ cls: 'vs-write-icon' });
  setIcon(diffIcon, 'file-diff');
  const diffText = diff.createDiv({ cls: 'vs-write-text' });
  diffText.createDiv({
    text: tr(
      `将写入 frontmatter：${fields.join(' · ') || '无'}`,
      `Will write to frontmatter: ${fields.join(' · ') || 'nothing'}`,
      `frontmatter に書き込む項目：${fields.join(' · ') || 'なし'}`,
    ),
  });
  diffText.createDiv({
    text: tr(
      `正文 ${(result.note || result.summary || '').length.toLocaleString()} 字${
        result.video_transcript
          ? ` · 文稿 ${result.video_transcript.length.toLocaleString()} 字`
          : ''
      }`,
      `Body ${(result.note || result.summary || '').length.toLocaleString()} characters${
        result.video_transcript
          ? ` · transcript ${result.video_transcript.length.toLocaleString()} characters`
          : ''
      }`,
      `本文 ${(result.note || result.summary || '').length.toLocaleString()} 文字${
        result.video_transcript
          ? ` · 文字起こし ${result.video_transcript.length.toLocaleString()} 文字`
          : ''
      }`,
    ),
  });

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

function renderText(container: HTMLElement, text: string | undefined, empty: string) {
  if (!text) {
    container.createDiv({ text: empty, cls: 'vs-hint' });
    return;
  }
  container.createEl('pre', { text: text.slice(0, 20000), cls: 'vs-pre' });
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
