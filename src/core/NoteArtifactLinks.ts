import type { VideoKnowledgeArtifact } from '../types';
import type { RecordView } from './NoteRecords';

/** What the plugin used to write into a note's properties, now kept beside the note. */
export interface NoteArtifactLink {
  artifactId: string;
  contentType?: string;
  attentionAction?: string;
  processingDepth?: string;
}

/**
 * Which stored record belongs to which note. The record itself keeps its note's path
 * (source.note_path), so this map is rebuilt from the records at startup and kept up to
 * date on every save, rename and delete; notes no longer carry video_artifact_id and the
 * other internal fields. Older notes that still have video_artifact_id keep working:
 * callers read that first.
 */
export class NoteArtifactLinks {
  private byPath = new Map<string, NoteArtifactLink>();
  /**
   * Every known record's id and source, kept in step with every save, for NoteRecords; and when it
   * was last saved, so a late-read record does not displace a newer one.
   */
  private known = new Map<string, { view: RecordView; updated: string }>();
  private listeners = new Set<() => void>();
  private markReady!: () => void;
  /** Settles once the records have been read at start-up; saves wait for it before claiming. */
  readonly ready = new Promise<void>((resolve) => (this.markReady = resolve));

  /** Start-up reading failed: saves go ahead with what is known rather than wait forever. */
  settle() {
    this.markReady();
  }

  /** Every known record whose note path is this path. */
  idsAt(path: string): string[] {
    return this.ids().filter((id) => this.view(id)?.source.note_path === path);
  }

  /** Every known record's id. */
  ids(): string[] {
    return [...this.known.keys()];
  }

  /** A known record's id and source. */
  view(id: string): RecordView | undefined {
    return this.known.get(id)?.view;
  }

  private remember({ artifact_id, source, updated_at }: VideoKnowledgeArtifact) {
    this.known.set(artifact_id, {
      view: { artifact_id, source: { ...source } },
      updated: updated_at || '',
    });
  }

  private link(path: string, artifact: VideoKnowledgeArtifact) {
    this.byPath.set(path, {
      artifactId: artifact.artifact_id,
      contentType: artifact.content_type || undefined,
      attentionAction: artifact.attention?.action || undefined,
      processingDepth: artifact.provenance?.processing_depth || undefined,
    });
  }

  rebuild(artifacts: VideoKnowledgeArtifact[]) {
    this.byPath.clear();
    this.known.clear();
    artifacts.forEach((artifact) => this.remember(artifact));
    // The newest record wins when two point at the same note.
    const oldestFirst = [...artifacts].sort((a, b) =>
      (a.updated_at || '').localeCompare(b.updated_at || ''),
    );
    for (const artifact of oldestFirst) {
      if (artifact.source.note_path) this.link(artifact.source.note_path, artifact);
    }
    this.markReady();
    this.emit();
  }

  record(artifact: VideoKnowledgeArtifact) {
    this.remember(artifact);
    // A record that moved to another note no longer belongs to the old one; when its note was
    // deleted, the record stays and the link goes.
    const path = artifact.source.note_path;
    let changed = false;
    for (const [key, { artifactId }] of this.byPath) {
      if (artifactId === artifact.artifact_id && key !== path) {
        changed = this.byPath.delete(key) || changed;
      }
    }
    if (path) this.link(path, artifact);
    if (path || changed) this.emit();
  }

  /**
   * A record read late (its file could not be read at start-up): known from now on, and the note's
   * link only when no newer record already holds it, as a rebuild would have decided.
   */
  adopt(artifact: VideoKnowledgeArtifact) {
    this.remember(artifact);
    const path = artifact.source.note_path;
    if (!path) return;
    const holder = this.known.get(this.byPath.get(path)?.artifactId ?? '');
    if (!holder || holder.updated <= (artifact.updated_at || '')) this.link(path, artifact);
    this.emit();
  }

  get(path: string): NoteArtifactLink | undefined {
    return this.byPath.get(path);
  }

  /** The note a record belongs to, if this map knows it. */
  pathFor(artifactId: string): string | undefined {
    return [...this.byPath].find(([, link]) => link.artifactId === artifactId)?.[0];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}

/**
 * Where a history row should open. A finished job's full detail lives only in memory, so after
 * Obsidian or the plugin restarts a row is just a history record; when its note has a stored
 * record, that record holds the same reader, evidence and transcript, so open it instead.
 */
export function historyDetailTarget(
  record: { result?: string },
  notePath: string | undefined,
  artifactId: string | undefined,
): { kind: 'note'; path: string; artifactId: string } | null {
  if (record.result !== 'success' || !notePath || !artifactId) return null;
  return { kind: 'note', path: notePath, artifactId };
}
