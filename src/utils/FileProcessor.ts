import { App, TFile, MarkdownView } from 'obsidian';
import { VideoSummaryModal } from '../modals';
import VideoSummaryPlugin from '../main';

import { errorMessage } from './errors';
import { notify } from './notify';

export class FileProcessor {
  constructor(
    private app: App,
    private plugin: VideoSummaryPlugin,
  ) {}

  /** Opens the note, then the video dialog on it. */
  async processFile(file: TFile): Promise<void> {
    try {
      const leaf = this.app.workspace.getLeaf();
      await leaf.openFile(file);
      window.setTimeout(() => {
        const { view } = leaf;
        if (view instanceof MarkdownView) {
          new VideoSummaryModal(this.app, this.plugin, view).open();
        }
      }, 100);
    } catch (error) {
      notify(
        `处理文件失败: ${errorMessage(error)}`,
        `Could not process the file: ${errorMessage(error)}`,
      );
    }
  }
}
