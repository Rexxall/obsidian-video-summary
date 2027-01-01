import { App, Modal } from 'obsidian';

import { fire } from '../utils/fire';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';
import { diffLines, hasConflictMarks } from '../core/PromptVersions';
import type { DiffLine } from '../core/PromptVersions';
import {
  editableState,
  keepMine,
  mergedDraft,
  resetEditable,
  saveEditable,
} from '../core/EditablePrompts';
import type { EditableKey, EditablePromptSettings } from '../core/EditablePrompts';

/** What the compare needs from the plugin: the settings, and a way to save them. */
interface PromptCompareHost {
  settings: EditablePromptSettings;
  editablePromptsChanged(): Promise<void>;
}

const CONTEXT = 2;

// One column of line changes; long unchanged runs fold up and open on click.
function renderPromptDiff(parent: HTMLElement, title: string, lines: DiffLine[]) {
  const column = parent.createDiv({ cls: 'vs-prompt-column' });
  column.createDiv({ cls: 'vs-prompt-column-title', text: title });
  const box = column.createDiv({ cls: 'vs-prompt-diff' });
  const row = (line: DiffLine, into: HTMLElement = box) => {
    const el = into.createDiv({ cls: `vs-diff-line is-${line.type}` });
    el.createSpan({ cls: 'vs-diff-sign', text: { add: '+', del: '−', same: '' }[line.type] });
    el.createSpan({ cls: 'vs-diff-text', text: line.text || ' ' });
  };
  const rows = (some: DiffLine[], into?: HTMLElement) => some.forEach((line) => row(line, into));
  for (let start = 0, end = 0; start < lines.length; start = end) {
    while (end < lines.length && (lines[end].type === 'same') === (lines[start].type === 'same'))
      end++;
    const run = lines.slice(start, end);
    const head = start === 0 ? 0 : CONTEXT;
    const tail = end === lines.length ? 0 : CONTEXT;
    if (lines[start].type !== 'same' || run.length <= head + tail + 1) rows(run);
    else {
      rows(run.slice(0, head));
      const hidden = run.slice(head, run.length - tail);
      // Not a <button>: themes draw buttons as pills, and this is one quiet line.
      const fold = box.createDiv({
        cls: 'vs-diff-fold',
        text: tr(`${hidden.length} 行未改`, `${hidden.length} unchanged lines`),
        attr: { role: 'button', tabindex: '0' },
      });
      const hiddenBox = box.createDiv();
      rows(hidden, hiddenBox);
      hiddenBox.hide();
      const open = () => {
        hiddenBox.show();
        fold.remove();
      };
      fold.addEventListener('click', open);
      fold.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open();
      });
      rows(run.slice(run.length - tail));
    }
  }
}

function drawFrame(modal: Modal, name: string) {
  modal.modalEl.addClass('ap', 'ap-modal', 'vs-prompt-compare-modal');
  modal.contentEl.createEl('h2', { text: name });
}

function buttonRow(modal: Modal) {
  const row = modal.contentEl.createDiv({ cls: 'modal-button-container' });
  return (text: string, onClick: () => unknown, cls?: string) =>
    row.createEl('button', { text, cls }).addEventListener('click', fire(onClick));
}

// Updated default: two columns, your changes and the new default's, both against the old default.
// Otherwise one column, current default → your text.
export class PromptCompareModal extends Modal {
  constructor(
    app: App,
    private host: PromptCompareHost,
    private key: EditableKey,
    private name: string,
    private onChanged: () => void,
  ) {
    super(app);
  }

  onOpen() {
    const state = editableState(this.host.settings, this.key);
    // The writing style follows a preset; the quote format has a default.
    const preset = this.key === 'noteStyle';
    const updated = state.status === 'updated';
    const { contentEl } = this;
    drawFrame(this, this.name);
    if (updated) this.modalEl.addClass('is-split');
    const done = async (work: () => void) => {
      work();
      await this.host.editablePromptsChanged();
      this.onChanged();
      this.close();
    };

    if (updated && state.base !== undefined) {
      const grid = contentEl.createDiv({ cls: 'vs-prompt-compare' });
      renderPromptDiff(grid, tr('你的改动', 'Your changes'), diffLines(state.base, state.text));
      renderPromptDiff(
        grid,
        preset
          ? tr('新预设的改动', 'Changes in the new preset')
          : tr('新默认的改动', 'Changes in the new default'),
        diffLines(state.base, state.current),
      );
    } else {
      renderPromptDiff(
        contentEl,
        preset
          ? tr('当前预设 → 你的文本', 'Current preset → your text')
          : tr('当前默认 → 你的文本', 'Current default → your text'),
        diffLines(state.current, state.text),
      );
    }

    const button = buttonRow(this);
    const replace = updated
      ? preset
        ? tr('换成新预设（替换你的文本）', 'Use new preset (replaces your text)')
        : tr('换成新默认（替换你的文本）', 'Use new default (replaces your text)')
      : preset
        ? tr('恢复预设（替换你的文本）', 'Use preset (replaces your text)')
        : tr('恢复默认（替换你的文本）', 'Use default (replaces your text)');
    button(replace, () => done(() => resetEditable(this.host.settings, this.key)), 'mod-warning');
    if (updated) {
      button(tr('编辑合并稿', 'Edit merged'), () => {
        const merged = mergedDraft(this.host.settings, this.key, {
          mine: tr('你的版本', 'yours'),
          theirs: preset ? tr('新预设', 'new preset') : tr('新默认', 'new default'),
        });
        this.close();
        new PromptMergeModal(
          this.app,
          this.host,
          this.key,
          this.name,
          merged.text,
          this.onChanged,
        ).open();
      });
    }
    if (state.status === 'custom') button(tr('完成', 'Done'), () => this.close(), 'mod-cta');
    else
      button(
        tr('保留我的', 'Keep mine'),
        () => done(() => keepMine(this.host.settings, this.key)),
        'mod-cta',
      );
  }

  onClose() {
    this.contentEl.empty();
  }
}

// The merged draft in a box of its own; saving records the new default as the text's base.
class PromptMergeModal extends Modal {
  constructor(
    app: App,
    private host: PromptCompareHost,
    private key: EditableKey,
    private name: string,
    private draft: string,
    private onChanged: () => void,
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl } = this;
    drawFrame(this, this.name);
    const area = contentEl.createEl('textarea', { cls: 'vs-prompt-merge-input' });
    area.value = this.draft;
    area.spellcheck = false;
    area.addEventListener('input', () => (this.draft = area.value));
    const button = buttonRow(this);
    button(tr('取消', 'Cancel'), () => this.close());
    button(
      tr('保存', 'Save'),
      async () => {
        if (hasConflictMarks(this.draft)) {
          notify(
            '还有 <<<<<<< 和 >>>>>>> 标出的段落：选好保留哪段并删掉标记后再保存。',
            'Some sections are still marked with <<<<<<< and >>>>>>>. Choose what to keep and remove the marks, then save.',
            6000,
          );
          return;
        }
        saveEditable(this.host.settings, this.key, this.draft, true);
        await this.host.editablePromptsChanged();
        this.onChanged();
        this.close();
      },
      'mod-cta',
    );
    area.focus();
  }

  onClose() {
    this.contentEl.empty();
  }
}
