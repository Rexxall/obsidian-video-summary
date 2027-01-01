import { App, Modal } from 'obsidian';

import { tr } from '../utils/i18n';
export class FolderSelectModal extends Modal {
  private folderContainer!: HTMLElement;

  constructor(
    app: App,
    private folders: string[],
    private onSelect: (path: string) => void,
  ) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass('ap', 'ap-modal');
    const { contentEl } = this;
    contentEl.addClass('vs-modal', 'vs-folder-modal');
    contentEl.createEl('h3', { text: tr('选择输出文件夹', 'Choose an output folder') });

    const searchInput = contentEl.createEl('input', {
      cls: 'vs-folder-search',
      attr: { type: 'text', placeholder: tr('搜索文件夹…', 'Search folders…') },
    });

    this.folderContainer = contentEl.createDiv({ cls: 'vs-folder-list' });
    this.renderOptions('');

    searchInput.addEventListener('input', () => {
      this.renderOptions(searchInput.value.toLowerCase());
    });
    searchInput.focus();
  }

  private renderOptions(keyword: string) {
    this.folderContainer.empty();
    const option = (text: string, path: string) => {
      this.folderContainer.createDiv({ cls: 'vs-folder-option', text }).onclick = () => {
        this.onSelect(path);
        this.close();
      };
    };
    option(tr('当前文件夹（留空）', 'Current folder (leave empty)'), '');
    this.folders
      .filter((path) => path.toLowerCase().includes(keyword))
      .slice(0, 200)
      .forEach((path) => option(path, path));
  }

  onClose() {
    this.contentEl.empty();
  }
}
