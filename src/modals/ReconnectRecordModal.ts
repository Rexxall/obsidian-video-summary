import { App, FuzzySuggestModal, type FuzzyMatch } from 'obsidian';
import type { VideoKnowledgeArtifact } from '../types';
import { tr } from '../utils/i18n';

/**
 * Pick the stored record a note should read again: offered when the plugin could not tell on its
 * own (the note was renamed while the plugin was off, or its record has no creation time).
 */
export class ReconnectRecordModal extends FuzzySuggestModal<VideoKnowledgeArtifact> {
  constructor(
    app: App,
    private readonly records: VideoKnowledgeArtifact[],
    private readonly onPick: (record: VideoKnowledgeArtifact) => void,
  ) {
    super(app);
    this.setPlaceholder(tr('选这篇笔记原来的视频记录', 'Pick the record this note used'));
  }

  getItems(): VideoKnowledgeArtifact[] {
    return this.records;
  }

  getItemText(record: VideoKnowledgeArtifact): string {
    return `${record.title || record.artifact_id} ${record.source.note_path ?? ''}`;
  }

  renderSuggestion(match: FuzzyMatch<VideoKnowledgeArtifact>, el: HTMLElement): void {
    const record = match.item;
    // Obsidian's own suggestion layout: the title, and under it where the record was and when.
    el.addClass('mod-complex');
    const content = el.createDiv({ cls: 'suggestion-content' });
    content.createDiv({ cls: 'suggestion-title', text: record.title || record.artifact_id });
    const where = record.source.note_path || tr('原笔记已删除', 'Its note was deleted');
    const when = (record.updated_at || '').slice(0, 10);
    content.createDiv({ cls: 'suggestion-note', text: when ? `${where} · ${when}` : where });
  }

  onChooseItem(record: VideoKnowledgeArtifact): void {
    this.onPick(record);
  }
}
