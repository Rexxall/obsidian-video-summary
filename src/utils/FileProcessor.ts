import { App, TFile, MarkdownView, Notice } from 'obsidian';
import { VideoSummaryModal } from '../modals';
import VideoSummaryPlugin from '../main';

import { errorMessage } from './errors';
import { tr } from './i18n';
/**
 * 文件处理工具类
 * 包含通用的文件处理逻辑
 */
export class FileProcessor {
  private app: App;
  private plugin: VideoSummaryPlugin;

  constructor(app: App, plugin: VideoSummaryPlugin) {
    this.app = app;
    this.plugin = plugin;
  }

  /**
   * 处理单个文件
   */
  async processFile(file: TFile): Promise<void> {
    try {
      const leaf = this.app.workspace.getLeaf();
      await leaf.openFile(file);
      window.setTimeout(() => {
        const view = leaf.view;
        if (view instanceof MarkdownView) {
          new VideoSummaryModal(this.app, this.plugin, view).open();
        }
      }, 100);
    } catch (error) {
      new Notice(
        tr(
          `处理文件失败: ${errorMessage(error)}`,
          `Could not process the file: ${errorMessage(error)}`,
        ),
      );
    }
  }
}
