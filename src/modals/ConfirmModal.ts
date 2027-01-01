import { App, Modal } from 'obsidian';

import { tr } from '../utils/i18n';
export class ConfirmModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private title: string,
    private message: string,
    private resolve: (value: boolean) => void,
    private confirmText?: string,
  ) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass('ap', 'ap-modal');
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl('h2', { text: this.title });
    const messageEl = contentEl.createDiv({ cls: 'confirm-message' });
    this.message.split('\n').forEach((line, index) => {
      if (index > 0) messageEl.createEl('br');
      messageEl.appendText(line);
    });

    const buttons = contentEl.createDiv({ cls: 'confirm-buttons' });
    const button = (text: string, cls: string, answer: boolean) => {
      const el = buttons.createEl('button', { text, cls });
      el.onclick = () => {
        this.settle(answer);
        this.close();
      };
      return el;
    };
    button(this.confirmText ?? tr('确认', 'Confirm'), 'mod-cta', true);
    const cancelBtn =
      this.confirmText === undefined
        ? button(tr('取消', 'Cancel'), 'mod-warning', false)
        : button(tr('取消', 'Cancel', 'キャンセル'), 'vs-replace-cancel', false);

    // Obsidian 可能在 onOpen 后聚焦首个按钮。换字幕时让回车仍然取消。
    if (this.confirmText !== undefined) buttons.prepend(cancelBtn);
    cancelBtn.focus();
  }

  onClose() {
    // Escape、点击遮罩、窗口关闭等路径都必须按取消完成 Promise。
    this.settle(false);
    this.contentEl.empty();
  }

  private settle(value: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolve(value);
  }
}
