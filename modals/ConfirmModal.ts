import { App, Modal } from 'obsidian';

import { tr } from '../utils/i18n';
export class ConfirmModal extends Modal {
  private resolve: (value: boolean) => void;
  private settled = false;

  constructor(
    app: App,
    private title: string,
    private message: string,
    resolve: (value: boolean) => void,
    private confirmText?: string,
  ) {
    super(app);
    this.resolve = resolve;
  }

  onOpen() {
    this.modalEl.addClass('ap', 'ap-modal');
    const { contentEl } = this;
    contentEl.empty();

    // 标题
    contentEl.createEl('h2', { text: this.title });

    // 消息内容
    const messageEl = contentEl.createDiv({ cls: 'confirm-message' });
    this.message.split('\n').forEach((line, index) => {
      if (index > 0) messageEl.createEl('br');
      messageEl.appendText(line);
    });

    // 按钮容器
    const buttonContainer = contentEl.createDiv({ cls: 'confirm-buttons' });

    // 确认按钮
    const confirmBtn = buttonContainer.createEl('button', {
      text: this.confirmText ?? tr('确认', 'Confirm'),
      cls: 'mod-cta',
    });
    confirmBtn.onclick = () => {
      this.settle(true);
      this.close();
    };

    // 取消按钮
    const cancelBtn = buttonContainer.createEl(
      'button',
      this.confirmText !== undefined
        ? { text: tr('取消', 'Cancel', 'キャンセル') }
        : { text: tr('取消', 'Cancel'), cls: 'mod-warning' },
    );
    cancelBtn.onclick = () => {
      this.settle(false);
      this.close();
    };

    // 安全默认：按回车或通过键盘操作时不会意外授权敏感动作。
    cancelBtn.focus();
  }

  onClose() {
    // Escape、点击遮罩、窗口关闭等路径都必须按取消完成 Promise。
    this.settle(false);
    const { contentEl } = this;
    contentEl.empty();
  }

  private settle(value: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolve(value);
  }
}
