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
  /** Every known record's id and source, kept in step with every save, for NoteRecords. */
  private views = new Map<string, RecordView>();
  private listeners = new Set<() => void>();
  private markReady!: () => void;
  /** Settles once the records have been read at start-up; saves wait for it before claiming. */
  readonly ready = new Promise<void>((resolve) => (this.markReady = resolve));

  /** When each known record was last saved, so a late-read record does not displace a newer one. */
  private updated = new Map<string, string>();

  private remember(artifact: VideoKnowledgeArtifact) {
    this.updated.set(artifact.artifact_id, String(artifact.updated_at || ''));
    this.views.set(artifact.artifact_id, {
      artifact_id: artifact.artifact_id,
      source: { ...artifact.source },
    });
  }

  /** Start-up reading failed: saves go ahead with what is known rather than wait forever. */
  settle() {
    this.markReady();
  }

  /** Every known record whose note path is this path. */
  idsAt(path: string): string[] {
    const ids: string[] = [];
    for (const view of this.views.values())
      if (view.source.note_path === path) ids.push(view.artifact_id);
    return ids;
  }

  /** Every known record's id. */
  ids(): string[] {
    return [...this.views.keys()];
  }

  /** A known record's id and source. */
  view(id: string): RecordView | undefined {
    return this.views.get(id);
  }

  /** A record whose file is gone. */
  forget(id: string) {
    this.views.delete(id);
    for (const [path, link] of this.byPath) if (link.artifactId === id) this.byPath.delete(path);
  }

  static fromArtifact(artifact: VideoKnowledgeArtifact): NoteArtifactLink {
    return {
      artifactId: artifact.artifact_id,
      contentType: artifact.content_type || undefined,
      attentionAction: artifact.attention?.action || undefined,
      processingDepth: artifact.provenance?.processing_depth || undefined,
    };
  }

  rebuild(artifacts: VideoKnowledgeArtifact[]) {
    this.byPath.clear();
    this.views.clear();
    for (const artifact of artifacts) this.remember(artifact);
    // The newest record wins when two point at the same note.
    const sorted = [...artifacts].sort((a, b) =>
      String(a.updated_at || '').localeCompare(String(b.updated_at || '')),
    );
    for (const artifact of sorted) {
      const path = artifact.source?.note_path;
      if (path) this.byPath.set(path, NoteArtifactLinks.fromArtifact(artifact));
    }
    this.markReady();
    this.emit();
  }

  record(artifact: VideoKnowledgeArtifact) {
    this.remember(artifact);
    const path = artifact.source?.note_path;
    if (!path) {
      // The note was deleted: the record stays, the link goes.
      let changed = false;
      for (const [key, link] of this.byPath) {
        if (link.artifactId === artifact.artifact_id) changed = this.byPath.delete(key) || changed;
      }
      if (changed) this.emit();
      return;
    }
    // A record that moved to another note no longer belongs to the old one.
    for (const [key, link] of this.byPath) {
      if (link.artifactId === artifact.artifact_id && key !== path) this.byPath.delete(key);
    }
    this.byPath.set(path, NoteArtifactLinks.fromArtifact(artifact));
    this.emit();
  }

  /**
   * A record read late (its file could not be read at start-up): known from now on, and the note's
   * link only when no newer record already holds it, as a rebuild would have decided.
   */
  adopt(artifact: VideoKnowledgeArtifact) {
    this.remember(artifact);
    const path = artifact.source?.note_path;
    if (!path) return;
    const current = this.byPath.get(path);
    const newer =
      current &&
      String(this.updated.get(current.artifactId) || '') > String(artifact.updated_at || '');
    if (!newer) this.byPath.set(path, NoteArtifactLinks.fromArtifact(artifact));
    this.emit();
  }

  rename(oldPath: string, newPath: string) {
    const link = this.byPath.get(oldPath);
    if (!link) return;
    this.byPath.delete(oldPath);
    this.byPath.set(newPath, link);
    this.emit();
  }

  remove(path: string) {
    if (this.byPath.delete(path)) this.emit();
  }

  get(path: string): NoteArtifactLink | undefined {
    return this.byPath.get(path);
  }

  /** The note a record belongs to, if this map knows it. */
  pathFor(artifactId: string): string | undefined {
    for (const [path, link] of this.byPath) if (link.artifactId === artifactId) return path;
    return undefined;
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
