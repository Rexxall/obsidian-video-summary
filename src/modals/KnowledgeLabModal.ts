import { App, Modal, TFile, TFolder, normalizePath, setIcon } from 'obsidian';
import type VideoSummaryPlugin from '../main';
import type { VideoKnowledgeArtifact } from '../types';
import { buildClaimLabReport, upsertClaimLabMarkdown } from '../core/ClaimLab';
import { formatTimestamp, stableHash } from '../core/KnowledgeModel';
import {
  CrossModalMemoryIndex,
  applyReviewedRelationSuggestion,
  suggestArtifactRelation,
  type ArtifactRelationSuggestion,
  type MemorySearchFilters,
  type MemorySearchResult,
  type TextHighlightRange,
} from '../core/CrossModalMemory';
import { safeExternalHttpUrl, safeManagedVaultImagePath } from '../utils/SafeExternalUrl';

import { errorMessage } from '../utils/errors';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';
import { contentTypeLabel } from '../utils/labels';
import { noteMenuEntries } from '../core/NoteMenuLabels';
import { isCopyArtifactId } from '../core/RecordOwnership';
export type KnowledgeLabMode = 'memory' | 'claim-lab';

/**
 * One artifact-first entry point for features 7 and 8.
 *
 * It never scans arbitrary Markdown notes. Both modes load the canonical
 * persisted artifacts, so a restart or renamed note cannot silently change the
 * underlying evidence set.
 */
export class KnowledgeLabModal extends Modal {
  private artifacts: VideoKnowledgeArtifact[] = [];
  private disposed = false;

  constructor(
    app: App,
    private readonly plugin: VideoSummaryPlugin,
    private readonly mode: KnowledgeLabMode,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('ap', 'ap-modal', 'vs-knowledge-lab-modal');
    this.contentEl.empty();
    this.contentEl.addClass('vs-modal', 'vs-knowledge-lab');
    this.contentEl.createEl('h2', {
      text:
        this.mode === 'memory'
          ? tr('跨模态视频记忆搜索', 'Search video memory across media')
          : tr('多视频论点实验室', 'Multi-video claim lab'),
    });
    if (this.mode !== 'memory') {
      this.contentEl.createEl('p', {
        cls: 'vs-knowledge-lab-intro',
        text: tr(
          '选择至少两个已持久化工件，生成保留真实证据与复核状态的可编辑 Markdown。',
          'Pick at least two saved artifacts to build editable Markdown that keeps real evidence and review status.',
        ),
      });
    }
    const loading = this.contentEl.createDiv({
      cls: 'vs-knowledge-lab-loading',
      text: tr('正在读取本地知识工件…', 'Reading local knowledge artifacts…'),
    });
    void this.loadAndRender(loading);
  }

  onClose(): void {
    this.disposed = true;
    this.contentEl.empty();
  }

  private async loadAndRender(loading: HTMLElement): Promise<void> {
    try {
      this.artifacts = await this.plugin.artifactStore.list();
      if (this.disposed) return;
      loading.remove();
      if (this.artifacts.length === 0) {
        emptyText(
          this.contentEl,
          '还没有持久化的视频知识工件。请先处理至少一个视频。',
          'No saved video knowledge artifacts yet. Process at least one video first.',
        );
        return;
      }
      if (this.mode === 'memory') this.renderMemorySearch();
      else this.renderClaimLab();
    } catch (error) {
      if (this.disposed) return;
      // The loading line may be gone already when drawing is what failed.
      this.contentEl.appendChild(loading);
      loading.setText(
        tr(`读取失败：${errorMessage(error)}`, `Could not read: ${errorMessage(error)}`),
      );
    }
  }

  private renderMemorySearch(): void {
    const index = this.plugin.memoryIndex || new CrossModalMemoryIndex();
    index.rebuild(this.artifacts);

    const controls = this.contentEl.createDiv({ cls: 'vs-memory-controls' });
    const query = controls.createEl('input', {
      cls: 'vs-memory-query',
      attr: {
        type: 'search',
        placeholder: tr(
          '搜索概念、原话、画面文字或主张…',
          'Search concepts, quotes, on-screen text or claims…',
        ),
        'aria-label': tr('搜索视频记忆', 'Search video memory'),
      },
    });
    const searchButton = controls.createEl('button', {
      text: tr('搜索', 'Search'),
      cls: 'mod-cta',
    });

    const filtersEl = this.contentEl.createDiv({ cls: 'vs-memory-filters' });
    const author = labeledInput(filtersEl, tr('作者', 'Author'), tr('任意作者', 'Any author'));
    const platforms = this.artifacts.flatMap((artifact) => artifact.platform?.trim() || []);
    const platform = labeledSelect(filtersEl, tr('平台', 'Platform'), [
      '',
      ...[...new Set(platforms)].sort((left, right) => left.localeCompare(right)),
    ]);
    const contentType = labeledSelect(
      filtersEl,
      tr('类型', 'Type'),
      ['', 'course', 'interview', 'tutorial', 'news', 'meeting', 'review', 'general'],
      contentTypeLabel,
    );
    const courseId = labeledInput(
      filtersEl,
      tr('课程 ID', 'Course ID'),
      tr('任意课程', 'Any course'),
    );
    const dateField = labeledSelect(
      filtersEl,
      tr('日期字段', 'Date field'),
      ['either', 'generated', 'updated'],
      dateFieldLabel,
    );
    const dateFrom = labeledInput(filtersEl, tr('起始日期', 'From'), '', 'date');
    const dateTo = labeledInput(filtersEl, tr('结束日期', 'To'), '', 'date');

    const relationRow = this.contentEl.createDiv({ cls: 'vs-memory-relation-source' });
    relationRow.createEl('label', {
      text: tr('关系建议来源（可选）', 'Relation suggestions from (optional)'),
    });
    const sourceArtifact = relationRow.createEl('select', {
      attr: { 'aria-label': tr('关系建议来源工件', 'Artifact to suggest relations from') },
    });
    sourceArtifact.createEl('option', {
      text: tr('不生成关系建议', 'No relation suggestions'),
      value: '',
    });
    this.artifacts.forEach((artifact) => {
      sourceArtifact.createEl('option', {
        text: artifact.title || artifact.artifact_id,
        value: artifact.artifact_id,
      });
    });

    const status = this.contentEl.createDiv({
      cls: 'vs-memory-status',
      text: tr(
        `已索引 ${index.getRecordCount()} 条本地证据记录`,
        `Indexed ${index.getRecordCount()} local evidence records`,
      ),
    });
    const resultsEl = this.contentEl.createDiv({ cls: 'vs-memory-results' });

    const execute = () => {
      const filters: MemorySearchFilters = {
        author: author.value || undefined,
        platform: platform.value || undefined,
        content_type: (contentType.value || undefined) as MemorySearchFilters['content_type'],
        course_id: courseId.value || undefined,
        date_field: dateField.value as MemorySearchFilters['date_field'],
        date_from: dateFrom.value || undefined,
        date_to: dateTo.value || undefined,
      };
      const results = index.search(query.value, { filters, limit: 50 });
      status.setText(
        query.value.trim()
          ? tr(`${results.length} 条`, `${results.length} found`)
          : tr('请输入搜索词', 'Enter a search term'),
      );
      this.renderMemoryResults(resultsEl, results, index, sourceArtifact.value || undefined);
    };
    searchButton.onclick = execute;
    query.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') execute();
    });
    query.focus();
  }

  private renderMemoryResults(
    container: HTMLElement,
    results: readonly MemorySearchResult[],
    index: CrossModalMemoryIndex,
    sourceArtifactId?: string,
  ): void {
    container.empty();
    if (results.length === 0) {
      emptyText(
        container,
        '没有匹配的持久化证据。可以减少过滤条件或换一个搜索词。',
        'No saved evidence matches. Remove filters or try another term.',
      );
      return;
    }

    const relationTargets = new Set<string>();
    results.forEach((result) => {
      const card = container.createDiv({ cls: 'vs-memory-result' });
      const heading = card.createDiv({ cls: 'vs-memory-result-heading' });
      const targetUrl =
        safeExternalHttpUrl(result.timestamp_url) || safeExternalHttpUrl(result.source_url);
      if (targetUrl) {
        heading.createEl('a', {
          text: `${result.title}${result.timestamp !== null ? ` · ${formatTimestamp(result.timestamp)}` : ''}`,
          href: targetUrl,
          attr: { target: '_blank', rel: 'noopener' },
        });
      } else {
        heading.createEl('strong', { text: result.title });
      }
      const [icon, label] = evidenceTypeView(result.evidence_type);
      setIcon(
        heading.createSpan({
          cls: 'vs-memory-evidence-type',
          attr: { 'aria-label': label, title: label },
        }),
        icon,
      );
      heading.createSpan({
        cls: 'vs-memory-score',
        text: result.score.toFixed(2),
        attr: { title: tr('确定性本地评分', 'Deterministic local score') },
      });
      // The same video in several notes shows as one result; the count opens any of them.
      // It comes last so its list can open right-aligned under it.
      if (result.notes.length > 1) this.renderNotesChip(card, heading, result);

      const snippet = card.createEl('p', { cls: 'vs-memory-snippet' });
      renderHighlightedText(snippet, result.snippet, result.highlights);
      const claimState = result.evidence_type === 'claim' && result.claim_review_state;
      card.createDiv({
        cls: 'vs-memory-meta',
        text: [
          result.author,
          result.platform,
          result.content_type && contentTypeLabel(result.content_type),
          claimState && tr(`主张状态 ${claimState}`, `Claim state ${claimState}`),
          ...result.course_ids,
        ]
          .filter(Boolean)
          .join(' · '),
      });
      const details = card.createEl('details', { cls: 'vs-memory-score-details' });
      details.createEl('summary', { text: tr('为什么排在这里', 'Why it ranks here') });
      const list = details.createEl('ul');
      result.score_explanation.forEach((component) => {
        list.createEl('li', { text: component.explanation });
      });

      this.renderKeyframe(card, result);

      if (
        sourceArtifactId &&
        sourceArtifactId !== result.artifact_id &&
        !relationTargets.has(result.artifact_id)
      ) {
        const source = index.getArtifact(sourceArtifactId);
        const target = index.getArtifact(result.artifact_id);
        // Two notes of the same video are not a relation to review.
        if (source && target && source.source.source_hash !== target.source.source_hash) {
          relationTargets.add(result.artifact_id);
          this.renderRelationReview(card, suggestArtifactRelation(source, target));
        }
      }
    });
  }

  /** "N notes" for a result several notes hold: only notes that are really there are counted. */
  private renderNotesChip(
    card: HTMLElement,
    heading: HTMLElement,
    result: MemorySearchResult,
  ): void {
    // Each note that owns one of these records (NoteRecords); records without a note are left out.
    const recordOf = new Map<string, string>();
    const files = result.notes.flatMap((note) => {
      const path = this.plugin.noteRecords.noteFor(note.artifact_id);
      const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
      if (!(file instanceof TFile)) return [];
      recordOf.set(file.path, note.artifact_id);
      return [file];
    });
    const isCopy = (file: TFile) => {
      const id = recordOf.get(file.path) || '';
      return isCopyArtifactId(id, id.replace(/-n[0-9a-f]{8}$/, ''));
    };
    // The list sits in the card, so it has room for longer names than a menu.
    const notes = noteMenuEntries(files, 64);
    if (notes.length < 2) return;
    const chip = heading.createEl('button', {
      cls: 'vs-memory-notes',
      attr: {
        type: 'button',
        title: notes.map((note) => note.file.path).join('\n'),
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
      },
    });
    chip.createSpan({ text: tr(`${notes.length} 篇笔记`, `${notes.length} notes`) });
    setIcon(chip.createSpan({ cls: 'vs-memory-notes-caret' }), 'chevron-down');
    // The list opens inside the card, right under the chip: it covers no result and stays in the dialog.
    let list: HTMLElement | null = null;
    const close = () => {
      list?.remove();
      list = null;
      chip.setAttr('aria-expanded', 'false');
    };
    chip.addEventListener('click', (event) => {
      if (list) {
        close();
        return;
      }
      list = card.createDiv({ cls: 'vs-memory-notes-list', attr: { role: 'menu' } });
      heading.after(list);
      chip.setAttr('aria-expanded', 'true');
      for (const note of notes) {
        const item = list.createEl('button', {
          cls: 'vs-memory-notes-item',
          attr: { type: 'button', role: 'menuitem', title: note.file.path },
        });
        // A re-run copy shows as a copy; the note it came from as a plain note.
        setIcon(item.createSpan(), isCopy(note.file) ? 'copy' : 'file-text');
        item.createSpan({ text: note.label });
        item.addEventListener('click', () => {
          this.close();
          void this.app.workspace.getLeaf(false).openFile(note.file);
        });
      }
      list.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        close();
        chip.focus();
      });
      // Opened from the keyboard (no pointer click), focus moves into the list.
      if (event.detail === 0) list.querySelector<HTMLButtonElement>('button')?.focus();
    });
  }

  private renderKeyframe(card: HTMLElement, result: MemorySearchResult): void {
    const path = safeManagedVaultImagePath(result.keyframe?.path, result.media_asset_root);
    const file = path && this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(file instanceof TFile)) return;
    const src = this.app.vault.getResourcePath(file);
    if (!src) return;
    card.createEl('img', {
      cls: 'vs-memory-keyframe',
      attr: {
        src,
        alt: tr(`关键帧：${result.title}`, `Key frame: ${result.title}`),
        loading: 'lazy',
      },
    });
  }

  private renderRelationReview(card: HTMLElement, suggestion: ArtifactRelationSuggestion): void {
    const relation = RELATION_LABELS[suggestion.relation];
    const confidence = Math.round(suggestion.confidence * 100);
    const review = card.createDiv({ cls: 'vs-relation-review' });
    review.createEl('strong', {
      text: tr(
        `关系建议：${relation} · ${confidence}%`,
        `Relation suggestion: ${relation} · ${confidence}%`,
      ),
    });
    review.createEl('p', { text: suggestion.reason });
    const pending = review.createEl('p', {
      cls: 'vs-relation-pending',
      text: tr(
        '状态：仅建议，尚未写入工件',
        'Status: suggestion only, not written to the artifact',
      ),
    });
    const reviewButton = review.createEl('button', {
      text: tr('审阅这条建议', 'Review this suggestion'),
    });
    reviewButton.onclick = () => {
      reviewButton.disabled = true;
      const gate = review.createDiv({ cls: 'vs-relation-confirm-gate' });
      gate.createEl('p', {
        text: tr(
          `确认后才会把“${relation}”写入来源工件的 related_notes。是否确认？`,
          `"${relation}" will be written to the source artifact's related_notes only after you confirm. Confirm?`,
        ),
      });
      const confirm = gate.createEl('button', {
        text: tr('确认写入关系', 'Confirm and write'),
        cls: 'mod-cta',
      });
      const cancel = gate.createEl('button', { text: tr('取消', 'Cancel') });
      cancel.onclick = () => {
        gate.remove();
        reviewButton.disabled = false;
      };
      confirm.onclick = async () => {
        confirm.disabled = true;
        cancel.disabled = true;
        try {
          await applyReviewedRelationSuggestion(this.plugin.artifactStore, suggestion, true);
          gate.setText(
            tr('已确认并原子写入 related_notes。', 'Confirmed and written to related_notes.'),
          );
          pending.setText(tr('状态：已由用户确认并写入', 'Status: confirmed by you and written'));
        } catch (error) {
          gate.setText(
            tr(`写入失败：${errorMessage(error)}`, `Could not write: ${errorMessage(error)}`),
          );
          reviewButton.disabled = false;
        }
      };
    };
  }

  private renderClaimLab(): void {
    if (this.artifacts.length < 2) {
      emptyText(
        this.contentEl,
        '至少需要两个持久化工件。请先处理更多视频。',
        'At least two saved artifacts are needed. Process more videos first.',
      );
      return;
    }

    const toolbar = this.contentEl.createDiv({ cls: 'vs-claim-lab-toolbar' });
    const title = labeledInput(
      toolbar,
      tr('实验室标题', 'Lab title'),
      tr('多视频论点实验室', 'Multi-video claim lab'),
    );
    const artifactSearch = labeledInput(
      toolbar,
      tr('筛选工件', 'Filter artifacts'),
      tr('按标题、作者或平台过滤', 'Filter by title, author or platform'),
    );
    const count = toolbar.createSpan({ cls: 'vs-claim-lab-count' });
    const list = this.contentEl.createDiv({ cls: 'vs-claim-lab-artifacts' });
    const selected = new Set<string>();

    const showCount = () =>
      count.setText(tr(`已选择 ${selected.size} 个工件`, `${selected.size} artifacts selected`));
    const renderList = () => {
      list.empty();
      const keyword = artifactSearch.value.trim().toLocaleLowerCase();
      this.artifacts
        .filter((artifact) =>
          [artifact.title, artifact.author, artifact.platform, artifact.artifact_id]
            .filter(Boolean)
            .join(' ')
            .toLocaleLowerCase()
            .includes(keyword),
        )
        .forEach((artifact) => {
          const row = list.createEl('label', { cls: 'vs-claim-lab-artifact' });
          const checkbox = row.createEl('input', {
            attr: { type: 'checkbox', value: artifact.artifact_id },
          });
          checkbox.checked = selected.has(artifact.artifact_id);
          const copy = row.createDiv();
          copy.createEl('strong', { text: artifact.title || artifact.artifact_id });
          copy.createSpan({
            text: [
              artifact.author,
              artifact.platform,
              tr(`${artifact.claims.length} 条主张`, `${artifact.claims.length} claims`),
              tr(`${artifact.segments.length} 个时间段`, `${artifact.segments.length} segments`),
            ]
              .filter(Boolean)
              .join(' · '),
          });
          checkbox.onchange = () => {
            if (checkbox.checked) selected.add(artifact.artifact_id);
            else selected.delete(artifact.artifact_id);
            showCount();
          };
        });
    };
    renderList();
    showCount();
    artifactSearch.addEventListener('input', renderList);

    const actions = this.contentEl.createDiv({ cls: 'vs-claim-lab-actions' });
    const generate = actions.createEl('button', {
      text: tr('生成 / 更新论点实验室', 'Build / update the claim lab'),
      cls: 'mod-cta',
    });
    const status = actions.createSpan();
    generate.onclick = async () => {
      if (selected.size < 2) {
        notify('请至少选择两个持久化工件', 'Pick at least two saved artifacts');
        return;
      }
      generate.disabled = true;
      status.setText(tr('正在生成本地证据矩阵…', 'Building the local evidence matrix…'));
      try {
        const artifacts = this.artifacts.filter((artifact) => selected.has(artifact.artifact_id));
        const report = buildClaimLabReport(artifacts, {
          title: title.value.trim() || undefined,
        });
        const file = await this.saveClaimLab(report);
        status.setText(tr(`已保存：${file.path}`, `Saved: ${file.path}`));
        await this.app.workspace.getLeaf('tab').openFile(file);
        this.close();
      } catch (error) {
        status.setText(
          tr(`生成失败：${errorMessage(error)}`, `Could not build it: ${errorMessage(error)}`),
        );
        generate.disabled = false;
      }
    };
  }

  private async saveClaimLab(report: ReturnType<typeof buildClaimLabReport>): Promise<TFile> {
    const baseFolder = normalizePath(
      `${this.plugin.settings.outputFolder || '视频总结'}/知识实验室`,
    );
    await ensureFolder(this.app, baseFolder);
    const path = normalizePath(
      `${baseFolder}/论点实验室-${stableHash(report.artifact_ids.join('|'))}.md`,
    );
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (!existing) return this.app.vault.create(path, upsertClaimLabMarkdown('', report));
    if (!(existing instanceof TFile)) throw new Error(`目标路径不是 Markdown 文件：${path}`);
    const before = await this.app.vault.read(existing);
    const after = upsertClaimLabMarkdown(before, report);
    if (after !== before) await this.app.vault.modify(existing, after);
    return existing;
  }
}

async function ensureFolder(app: App, folderPath: string): Promise<void> {
  let current = '';
  for (const part of folderPath.split('/').filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);
    if (!existing) {
      await app.vault.createFolder(current);
    } else if (!(existing instanceof TFolder)) {
      throw new Error(`无法创建文件夹，路径已被文件占用：${current}`);
    }
  }
}

function emptyText(container: HTMLElement, zh: string, en: string): void {
  container.createEl('p', { cls: 'vs-knowledge-lab-empty', text: tr(zh, en) });
}

function labeledField(container: HTMLElement, label: string): HTMLElement {
  const field = container.createEl('label', { cls: 'vs-knowledge-field' });
  field.createSpan({ text: label });
  return field;
}

function labeledInput(
  container: HTMLElement,
  label: string,
  placeholder: string,
  type = 'text',
): HTMLInputElement {
  return labeledField(container, label).createEl('input', {
    attr: { type, placeholder, 'aria-label': label },
  });
}

function dateFieldLabel(value: string): string {
  return (
    {
      either: tr('任一日期', 'Either date'),
      generated: tr('生成日期', 'Created'),
      updated: tr('更新日期', 'Updated'),
    }[value] || value
  );
}

/** The icon and the name of a kind of evidence. */
function evidenceTypeView(type: MemorySearchResult['evidence_type']): [string, string] {
  const views: Record<typeof type, [string, string]> = {
    title: ['heading', tr('标题', 'Title')],
    transcript: ['quote', tr('文稿', 'Transcript')],
    'visual-text': ['type', tr('画面文字', 'On-screen text')],
    'visual-evidence': ['image', tr('画面证据', 'Visual evidence')],
    ocr: ['scan-text', tr('OCR 文字', 'OCR text')],
    claim: ['flag', tr('主张', 'Claim')],
  };
  return views[type];
}

function labeledSelect(
  container: HTMLElement,
  label: string,
  values: readonly string[],
  labelOf: (value: string) => string = (value) => value,
): HTMLSelectElement {
  const select = labeledField(container, label).createEl('select', {
    attr: { 'aria-label': label },
  });
  values.forEach((value) => {
    select.createEl('option', {
      value,
      text: value ? labelOf(value) : tr('全部', 'All'),
    });
  });
  return select;
}

function renderHighlightedText(
  element: HTMLElement,
  text: string,
  rawRanges: readonly TextHighlightRange[],
): void {
  const inText = (position: number) => Math.max(0, Math.min(text.length, position));
  const ranges = rawRanges
    .map((range) => ({ start: inText(range.start), end: inText(range.end) }))
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start);
  let cursor = 0;
  ranges.forEach(({ start, end }) => {
    if (start > cursor) element.appendText(text.slice(cursor, start));
    element.createEl('mark', { text: text.slice(start, end) });
    cursor = Math.max(cursor, end);
  });
  if (cursor < text.length) element.appendText(text.slice(cursor));
}

const RELATION_LABELS: Record<ArtifactRelationSuggestion['relation'], string> = {
  supplement: '补充 supplement',
  repeat: '重复 repeat',
  conflict: '冲突 conflict',
  update: '更新 update',
  related: '相关 related',
};
