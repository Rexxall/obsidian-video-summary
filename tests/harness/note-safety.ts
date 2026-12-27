/**
 * An in-memory vault plus the plugin's real classes, for tests that what a person wrote in a note
 * survives the plugin's own writes. Bundled by tests/note-safety.test.mjs with 'obsidian' pointed
 * at tests/harness/obsidian-vault-stub.ts.
 */
import { Notice, TFile, parseYaml, stringifyYaml } from 'obsidian';

export { Notice };
export { BatchProcessingModal } from '../../BatchProcessingModal';
export { JobService } from '../../core/JobService';
export { JobStore } from '../../core/JobStore';
export { ArtifactStore } from '../../core/ArtifactStore';
export { CaptureInbox, createCaptureNoteDraft } from '../../core/CaptureInbox';
export { CapturedNotes } from '../../core/CapturedNotes';
export { NoteArtifactLinks } from '../../core/NoteArtifactLinks';
export { NoteRecords } from '../../core/NoteRecords';
export { default as VideoSummaryPlugin } from '../../main';
export { VideoSummaryAPI } from '../../api/VideoSummaryAPI';
export { CacheManager } from '../../utils/CacheManager';
export { relinkVideoJobs } from '../../utils/NoteOutput';
export { NoteProcessor } from '../../utils/NoteProcessor';
export { LearningReviewModal } from '../../views/LearningReviewModal';
export { VideoSummaryModal } from '../../modals/VideoSummaryModal';
export { useFetchTransport } from '../fetch-transport';

export function memoryVault() {
  const text: Record<string, string> = {};
  const files: Record<string, TFile> = {};
  const data = new Map<string, string>();
  let created = 1000;
  let onRename: ((from: string, file: TFile) => void) | undefined;
  const adapter = {
    exists: async (path: string) => data.has(path),
    mkdir: async () => undefined,
    read: async (path: string) => {
      const value = data.get(path);
      if (value === undefined) throw new Error(`no such file: ${path}`);
      return value;
    },
    write: async (path: string, value: string) => void data.set(path, value),
    remove: async (path: string) => void data.delete(path),
    rename: async (from: string, to: string) => {
      data.set(to, data.get(from) ?? '');
      data.delete(from);
    },
    list: async (dir: string) => ({
      files: [...data.keys()].filter((path) => path.startsWith(`${dir}/`)),
      folders: [],
    }),
  };
  const read = async (file: TFile) => text[file.path];
  const process = async (file: TFile, edit: (current: string) => string) =>
    (text[file.path] = edit(text[file.path]));
  const vault = {
    configDir: '.obsidian',
    adapter,
    read,
    cachedRead: read,
    process,
    rename: async (file: TFile, path: string) => {
      const from = file.path;
      files[path] = Object.assign(file, { path, basename: path.replace(/\.md$/, '') });
      text[path] = text[from];
      delete files[from];
      delete text[from];
      onRename?.(from, file);
    },
    create: async (path: string, content: string) => add(path, content, ++created),
    createFolder: async () => undefined,
    getAbstractFileByPath: (path: string) => files[path] ?? null,
    getFileByPath: (path: string) => files[path] ?? null,
    getMarkdownFiles: () => Object.values(files),
  };
  const app = {
    vault,
    fileManager: {
      processFrontMatter: async (file: TFile, edit: (fm: Record<string, unknown>) => void) => {
        await process(file, (current) => {
          const match = current.match(/^---\n([\s\S]*?)\n---\n?/);
          const fm = ((match && parseYaml(match[1])) || {}) as Record<string, unknown>;
          edit(fm);
          return `---\n${stringifyYaml(fm)}---\n${match ? current.slice(match[0].length) : current}`;
        });
      },
    },
    metadataCache: { getFileCache: () => null },
    workspace: {
      getActiveFile: () => null,
      getLeaf: () => ({ openFile: async () => undefined }),
    },
  };
  const add = (path: string, content: string, ctime = 1): TFile => {
    const file = Object.assign(Object.create(TFile.prototype) as TFile, {
      path,
      name: path.split('/').pop(),
      basename: path.split('/').pop()?.replace(/\.md$/, ''),
      extension: 'md',
      stat: { ctime, mtime: ctime, size: content.length },
      parent: { path: '' },
    });
    files[path] = file;
    text[path] = content;
    return file;
  };
  return {
    app,
    vault,
    adapter,
    data,
    text,
    add,
    remove: (path: string) => {
      delete files[path];
      delete text[path];
    },
    onRename: (listener: typeof onRename) => (onRename = listener),
  };
}
