import { App, Modal } from 'obsidian';
import { Job } from '../core/JobStore';
import { tr } from '../utils/i18n';
import { contentTypeLabel } from '../utils/labels';
import { formatElapsed, languageLabel, modeLabel } from './ui';

/** How this result was made: what the run was, what it could not do, and its log. */
/** How the attention scores were checked (AttentionEngine); the scores themselves are not shown. */
const SCORE_NOTES = /vault relevance|透明阈值|透明公式/;

export class RunDetailsModal extends Modal {
  constructor(
    app: App,
    private readonly job: Job,
    /** A stored record keeps no mode, language or run time of its own. */
    private readonly stored: boolean,
  ) {
    super(app);
  }

  onOpen() {
    const { job, contentEl } = this;
    const { result } = job;
    this.modalEl.addClass('vs-modal', 'vs-run-modal');
    this.setTitle(tr('处理记录', 'About this run', '処理の記録'));

    const rows: Array<[string, string | undefined]> = [
      [tr('视频', 'Video', '動画'), job.input.url || job.input.localFile],
      [
        tr('内容类型', 'Kind of content', '内容の種類'),
        result?.content_type ? contentTypeLabel(result.content_type) : undefined,
      ],
      [tr('处理方式', 'Mode', 'モード'), this.stored ? undefined : modeLabel(job.mode)],
      [tr('语言', 'Language', '言語'), this.stored ? undefined : languageLabel(job.language)],
      [
        tr('用时', 'Took', '所要時間'),
        job.startedAt ? formatElapsed((job.endedAt || Date.now()) - job.startedAt) : undefined,
      ],
      [
        tr('完成时间', 'Finished', '完了'),
        job.endedAt ? new Date(job.endedAt).toLocaleString() : undefined,
      ],
      [tr('模型', 'Model', 'モデル'), result?.artifact?.model],
      [
        tr('文稿长度', 'Transcript', '文字起こし'),
        result?.video_transcript
          ? tr(
              `${result.video_transcript.length.toLocaleString()} 字`,
              `${result.video_transcript.length.toLocaleString()} characters`,
              `${result.video_transcript.length.toLocaleString()} 文字`,
            )
          : undefined,
      ],
    ];
    const list = contentEl.createEl('dl', { cls: 'vs-run-facts' });
    rows.forEach(([label, value]) => {
      if (!value) return;
      list.createEl('dt', { text: label });
      list.createEl('dd', { text: value });
    });

    this.lines(tr('限制', 'Limits', '制限'), [
      ...(result?.artifact?.warnings || []),
      ...(result?.attention?.limitations || []).filter((item) => !SCORE_NOTES.test(item)),
    ]);

    if (job.logs.length > 0) {
      contentEl.createDiv({ text: tr('日志', 'Log', 'ログ'), cls: 'vs-page-heading' });
      const box = contentEl.createDiv({ cls: 'vs-run-log' });
      [...job.logs].reverse().forEach((entry) => {
        const line = box.createDiv({ cls: 'vs-log-line' });
        line.createSpan({
          text: new Date(entry.time).toLocaleTimeString(),
          cls: 'vs-log-time',
        });
        line.createSpan({ text: entry.text, cls: 'vs-log-text' });
      });
    }
  }

  onClose() {
    this.contentEl.empty();
  }

  private lines(title: string, items: string[]) {
    const unique = [...new Set(items.map((item) => item.trim()).filter(Boolean))];
    if (unique.length === 0) return;
    this.contentEl.createDiv({ text: title, cls: 'vs-page-heading' });
    const list = this.contentEl.createEl('ul');
    unique.forEach((item) => list.createEl('li', { text: item }));
  }
}
