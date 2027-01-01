import { App, MarkdownView, Modal, Notice, Setting, TFile } from 'obsidian';
import VideoSummaryPlugin from '../main';
import { ProcessingMode, SupportedLanguage } from '../types';
import { LANGUAGE_OPTIONS, processingModes, ERROR_MESSAGES } from '../constants';
import { NoteProcessor } from '../utils/NoteProcessor';
import { NoteFactory } from '../core/NoteFactory';
import { VideoUtils } from '../utils/VideoUtils';
import { RetryUtils } from '../utils/RetryUtils';

import { errorMessage } from '../utils/errors';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';

export class VideoSummaryModal extends Modal {
  private noteProcessor: NoteProcessor;
  private mode: ProcessingMode;
  private language: SupportedLanguage;
  private progressNotice: Notice | null = null;

  private videoUrlInput?: HTMLInputElement;
  private providedTranscriptInput?: HTMLTextAreaElement;
  private localFileInput?: HTMLInputElement;

  constructor(
    app: App,
    private plugin: VideoSummaryPlugin,
    private view: MarkdownView,
  ) {
    super(app);
    this.noteProcessor = plugin.createNoteProcessor();
    this.mode = plugin.settings.defaultMode ?? 'summary';
    this.language = plugin.settings.defaultLanguage ?? 'zh';
  }

  onOpen() {
    this.modalEl.addClass('ap', 'ap-modal');
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl('h2', { text: tr('📺 视频总结处理', '📺 Video Summary') });

    new Setting(contentEl)
      .setName(tr('处理模式', 'Mode'))
      .setDesc(tr('选择处理方式', 'How to process it'))
      .addDropdown((dropdown) => {
        processingModes().forEach((mode) => dropdown.addOption(mode.value, mode.label));
        dropdown.setValue(this.mode);
        dropdown.onChange((value) => {
          this.mode = value as ProcessingMode;
          // 语言选择只在完整总结模式下显示
          languageSetting.settingEl.toggle(this.mode === 'summary');
        });
      });

    const languageSetting = new Setting(contentEl)
      .setName(tr('输出语言', 'Output language'))
      .setDesc(tr('生成总结的语言', 'Language of the summary'))
      .addDropdown((dropdown) => {
        LANGUAGE_OPTIONS.forEach((lang) => dropdown.addOption(lang.value, lang.label));
        dropdown.setValue(this.language);
        dropdown.onChange((value) => {
          this.language = value as SupportedLanguage;
        });
      });

    const row = (name: string, desc: string) =>
      new Setting(contentEl).setName(name).setDesc(desc).controlEl;
    const textInput = (parent: HTMLElement, placeholder: string) => {
      const input = parent.createEl('input');
      input.type = 'text';
      input.placeholder = placeholder;
      return input;
    };
    this.videoUrlInput = textInput(
      row(
        tr('视频链接', 'Video link'),
        tr(
          '输入视频链接（YouTube、哔哩哔哩、抖音、抖音国际版）',
          'A video link (YouTube, Bilibili, Douyin, TikTok)',
        ),
      ),
      tr('视频链接，例如 YouTube 或哔哩哔哩', 'Video link, for example YouTube or Bilibili'),
    );
    this.providedTranscriptInput = row(
      tr('提供的文稿', 'Transcript you provide'),
      tr('输入文稿内容（可选）', 'Transcript text (optional)'),
    ).createEl('textarea');
    this.providedTranscriptInput.placeholder = tr(
      '在这里输入文稿内容...',
      'Type the transcript here...',
    );
    this.providedTranscriptInput.rows = 4;
    this.localFileInput = textInput(
      row(
        tr('本地文件', 'Local file'),
        tr(
          '自带的 n8n（docker 版）只接受 uploads 根目录里的文件名。',
          'The bundled n8n (Docker) accepts only file names directly inside its uploads folder.',
        ),
      ),
      'lecture-01.mp4',
    );

    const { file } = this.view;
    if (file) this.drawFileInfo(contentEl.createDiv({ cls: 'video-summary-info' }), file);

    const buttons = contentEl.createDiv({ cls: 'video-summary-buttons' });
    const button = (text: string, cls: string, onClick: () => void) =>
      buttons.createEl('button', { text, cls }).addEventListener('click', onClick);
    button(tr('开始处理', 'Start'), 'mod-cta', () => void this.processVideo());
    button(tr('取消', 'Cancel'), 'mod-warning', () => this.close());

    contentEl.addClass('vs-modal', 'video-summary-modal');
  }

  private drawFileInfo(info: HTMLElement, file: TFile) {
    const line = (text: string) => info.createEl('p', { text });
    info.createEl('h3', { text: tr('当前文件信息', 'Current file') });
    line(tr(`文件名: ${file.basename}`, `File name: ${file.basename}`));
    void this.app.vault.read(file).then((content) => {
      const hasVideo = this.noteProcessor.hasVideoContent(content);
      const status = this.noteProcessor.getProcessingStatus(content);
      line(
        tr(
          `视频内容: ${hasVideo ? '✅ 已检测到' : '❌ 未检测到'}`,
          `Video content: ${hasVideo ? '✅ found' : '❌ not found'}`,
        ),
      );
      if (status) line(tr(`处理状态: ${status}`, `Status: ${status}`));
      if (this.isFinished(content)) {
        line(
          tr(
            '这篇已经做好：新结果写进旁边的副本，原笔记和你的改动保留。',
            'This note is finished: the new result goes to a copy beside it, and the note keeps your edits.',
          ),
        );
      }
    });
  }

  private isFinished(content: string): boolean {
    return VideoUtils.isFinishedNote(content, this.plugin.settings.successStatusValue ?? 'success');
  }

  /** What the progress notice says, and what it says when done. */
  private modeTexts(): { progress: string; done: string } {
    if (this.mode === 'transcript-only') {
      return {
        progress: tr('正在提取文稿，请稍候...', 'Extracting the transcript, please wait...'),
        done: tr('✅ 文稿提取完成！', '✅ Transcript extracted!'),
      };
    }
    if (this.mode === 'info-only') {
      return {
        progress: tr('正在获取视频信息，请稍候...', 'Getting video info, please wait...'),
        done: tr('✅ 视频信息已获取！', '✅ Video info received!'),
      };
    }
    const language = {
      zh: tr('中文', 'Chinese'),
      en: tr('英文', 'English'),
      ja: tr('日文', 'Japanese'),
    }[this.language];
    return {
      progress: tr(
        `正在以${language}生成总结，请稍候...`,
        `Summarising in ${language}, please wait...`,
      ),
      done: tr(`✅ 视频已${language}总结！`, `✅ Summarised in ${language}!`),
    };
  }

  async processVideo() {
    const current = this.view.file;
    if (!current) {
      new Notice(ERROR_MESSAGES.NO_FILE);
      return;
    }
    let file = current;

    try {
      const content = await this.app.vault.read(file);
      const videoInput = this.noteProcessor.buildVideoInput(content);
      // What is typed in the dialog goes before what the note says.
      videoInput.url = this.videoUrlInput?.value.trim() || videoInput.url;
      videoInput.transcript = this.providedTranscriptInput?.value.trim() || videoInput.transcript;
      videoInput.localFile = this.localFileInput?.value.trim() || videoInput.localFile;
      if (!videoInput.url && !videoInput.transcript && !videoInput.localFile) {
        new Notice(ERROR_MESSAGES.NO_INPUT);
        return;
      }
      if (!(await this.plugin.ensureBackendReady())) return;

      // A finished note keeps what it says, edits included: the new run writes to a copy beside it.
      // The copy is made only once the run can start, so a run that never starts leaves nothing behind.
      if (this.isFinished(content)) {
        // The copy gets its own record, starting from the original's highlights.
        videoInput.copiedFromArtifactId = this.plugin.jobService.recordIdOf(current);
        const perRun = this.plugin.jobService.perRun(this.mode);
        file = await new NoteFactory(this.app).copyForRerun(current, perRun);
        this.plugin.jobService.rememberCopy(file.path, videoInput.copiedFromArtifactId);
        notify(
          `新结果写进「${file.basename}」，原笔记保留`,
          `The new result goes to “${file.basename}”; the original note stays`,
        );
      }

      const origin = this.noteProcessor.readOrigin(await this.app.vault.read(file));

      await this.noteProcessor.setProcessingStatus(file, 'running');
      await this.plugin.jobService.updateCourseProgressForFile(file, 'processing', 10);

      const texts = this.modeTexts();
      this.progressNotice = new Notice(texts.progress, 0);

      const result = await RetryUtils.withSmartRetry(
        () =>
          this.plugin.api.processVideo(
            file.basename,
            videoInput,
            this.mode,
            this.language,
            this.plugin.settings.enableCache !== false,
          ),
        1,
        2000,
        (attempt, error) =>
          this.progressNotice?.setMessage(
            tr(
              `🔄 处理失败，第${attempt}次重试: ${errorMessage(error)}`,
              `🔄 Failed, retry ${attempt}: ${errorMessage(error)}`,
            ),
          ),
      );

      const outcome = await this.plugin.jobService.finishExternalResult(
        file,
        { input: videoInput, mode: this.mode, language: this.language, origin },
        result,
      );

      this.progressNotice.hide();
      if (outcome === 'review') {
        notify('结果已就绪，去侧栏确认写入', 'Ready; confirm writing it in the side panel', 6000);
        this.close();
        return;
      }

      new Notice(texts.done, 5000);
      this.recordHistory(file.basename, 'success');
      this.close();
    } catch (error) {
      console.error('处理视频失败（包括重试）:', error);

      this.progressNotice?.hide();
      await this.noteProcessor.setProcessingError(file, error);
      await this.plugin.jobService.updateCourseProgressForFile(file, 'error', 0);
      notify(
        `❌ 处理失败（已重试）: ${errorMessage(error)}`,
        `❌ Failed (after retries): ${errorMessage(error)}`,
        0,
      );

      this.recordHistory(file.basename || 'unknown', 'error');
    }
  }

  private recordHistory(fileName: string, result: 'success' | 'error') {
    const history = (this.plugin.settings.history ||= []);
    history.push({
      file: fileName,
      time: new Date().toLocaleString(),
      result,
      mode: this.mode,
      language: this.language,
    });

    if (history.length > 200) history.shift();
    void this.plugin.saveSettings();
  }

  onClose() {
    this.contentEl.empty();
    this.progressNotice?.hide();
  }
}
