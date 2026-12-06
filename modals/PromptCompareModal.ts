import { App, Modal, Notice } from 'obsidian';

import { tr } from '../utils/i18n';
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
export interface PromptCompareHost {
  settings: EditablePromptSettings;
  editablePromptsChanged(): Promise<void>;
}

// One column of line changes; long unchanged runs fold up and open on click.
export function renderPromptDiff(parent: HTMLElement, lines: DiffLine[]): HTMLElement {
  const box = parent.createDiv({ cls: 'vs-prompt-diff' });
  const CONTEXT = 2;
  const row = (line: DiffLine, into: HTMLElement = box) => {
    const el = into.createDiv({ cls: `vs-diff-line is-${line.type}` });
    el.createSpan({
      cls: 'vs-diff-sign',
      text: line.type === 'add' ? '+' : line.type === 'del' ? '−' : '',
    });
    el.createSpan({ cls: 'vs-diff-text', text: line.text || ' ' });
  };
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== 'same') {
      row(lines[i++]);
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].type === 'same') j++;
    const run = lines.slice(i, j);
    const head = i === 0 ? 0 : CONTEXT;
    const tail = j === lines.length ? 0 : CONTEXT;
    if (run.length <= head + tail + 1) run.forEach((line) => row(line));
    else {
      run.slice(0, head).forEach((line) => row(line));
      const hidden = run.slice(head, run.length - tail);
      // Not a <button>: themes draw buttons as pills, and this is one quiet line.
      const fold = box.createDiv({
        cls: 'vs-diff-fold',
        text: tr(`${hidden.length} 行未改`, `${hidden.length} unchanged lines`),
        attr: { role: 'button', tabindex: '0' },
      });
      const hiddenBox = box.createDiv();
      hidden.forEach((line) => row(line, hiddenBox));
      hiddenBox.hide();
      const open = () => {
        hiddenBox.show();
        fold.remove();
      };
      fold.addEventListener('click', open);
      fold.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
      run.slice(run.length - tail).forEach((line) => row(line));
    }
    i = j;
  }
  return box;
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
    const { contentEl, modalEl } = this;
    modalEl.addClass('ap', 'ap-modal', 'vs-prompt-compare-modal');
    if (state.status === 'updated') modalEl.addClass('is-split');
    contentEl.createEl('h2', { text: this.name });
    const done = async (work: () => void) => {
      work();
      await this.host.editablePromptsChanged();
      this.onChanged();
      this.close();
    };

    if (state.status === 'updated' && state.base !== undefined) {
      const grid = contentEl.createDiv({ cls: 'vs-prompt-compare' });
      const mine = grid.createDiv({ cls: 'vs-prompt-column' });
      mine.createDiv({ cls: 'vs-prompt-column-title', text: tr('你的改动', 'Your changes') });
      renderPromptDiff(mine, diffLines(state.base, state.text));
      const theirs = grid.createDiv({ cls: 'vs-prompt-column' });
      theirs.createDiv({
        cls: 'vs-prompt-column-title',
        text: preset
          ? tr('新预设的改动', 'Changes in the new preset')
          : tr('新默认的改动', 'Changes in the new default'),
      });
      renderPromptDiff(theirs, diffLines(state.base, state.current));
    } else {
      const column = contentEl.createDiv({ cls: 'vs-prompt-column' });
      column.createDiv({
        cls: 'vs-prompt-column-title',
        text: preset
          ? tr('当前预设 → 你的文本', 'Current preset → your text')
          : tr('当前默认 → 你的文本', 'Current default → your text'),
      });
      renderPromptDiff(column, diffLines(state.current, state.text));
    }

    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    const replace =
      state.status === 'updated'
        ? preset
          ? tr('换成新预设（替换你的文本）', 'Use new preset (replaces your text)')
          : tr('换成新默认（替换你的文本）', 'Use new default (replaces your text)')
        : preset
          ? tr('恢复预设（替换你的文本）', 'Use preset (replaces your text)')
          : tr('恢复默认（替换你的文本）', 'Use default (replaces your text)');
    buttons
      .createEl('button', { cls: 'mod-warning', text: replace })
      .addEventListener(
        'click',
        () => void done(() => resetEditable(this.host.settings, this.key)),
      );
    if (state.status === 'updated') {
      buttons
        .createEl('button', { text: tr('编辑合并稿', 'Edit merged') })
        .addEventListener('click', () => {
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
    if (state.status === 'custom') {
      buttons
        .createEl('button', { cls: 'mod-cta', text: tr('完成', 'Done') })
        .addEventListener('click', () => this.close());
    } else {
      buttons
        .createEl('button', { cls: 'mod-cta', text: tr('保留我的', 'Keep mine') })
        .addEventListener('click', () => void done(() => keepMine(this.host.settings, this.key)));
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

// The merged draft in a box of its own; saving records the new default as the text's base.
export class PromptMergeModal extends Modal {
  private draft: string;

  constructor(
    app: App,
    private host: PromptCompareHost,
    private key: EditableKey,
    private name: string,
    initial: string,
    private onChanged: () => void,
  ) {
    super(app);
    this.draft = initial;
  }

  onOpen() {
    const { contentEl, modalEl } = this;
    modalEl.addClass('ap', 'ap-modal', 'vs-prompt-compare-modal');
    contentEl.createEl('h2', { text: this.name });
    const area = contentEl.createEl('textarea', { cls: 'vs-prompt-merge-input' });
    area.value = this.draft;
    area.spellcheck = false;
    area.addEventListener('input', () => (this.draft = area.value));
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons
      .createEl('button', { text: tr('取消', 'Cancel') })
      .addEventListener('click', () => this.close());
    buttons
      .createEl('button', { cls: 'mod-cta', text: tr('保存', 'Save') })
      .addEventListener('click', () => {
        if (hasConflictMarks(this.draft)) {
          new Notice(
            tr(
              '还有 <<<<<<< 和 >>>>>>> 标出的段落：选好保留哪段并删掉标记后再保存。',
              'Some sections are still marked with <<<<<<< and >>>>>>>. Choose what to keep and remove the marks, then save.',
            ),
            6000,
          );
          return;
        }
        void (async () => {
          saveEditable(this.host.settings, this.key, this.draft, true);
          await this.host.editablePromptsChanged();
          this.onChanged();
          this.close();
        })();
      });
    area.focus();
  }

  onClose() {
    this.contentEl.empty();
  }
}
