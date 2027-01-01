import VideoSummaryPlugin from '../main';
import { SubmitOptions } from '../core/JobService';

export type PanelTab = 'jobs' | 'library';
export type LibraryFilter = 'all' | 'pending' | 'running' | 'success' | 'error';
/** 'auto' opens the first page that has something: the unwritten text, the points, the transcript. */
export type DetailTab = 'auto' | 'body' | 'points' | 'transcript';

export type DetailRef =
  | { kind: 'job'; id: string }
  | { kind: 'note'; path: string; artifactId: string }
  | { kind: 'history'; file: string; time: string };

export interface ViewState {
  /** 输入框草稿存在 state 里，切换笔记/重绘时不会把用户打了一半的内容清掉 */
  inputDraft: string;
  transcriptDraft: string;
  /** Name of the subtitle file (.srt / .vtt / .txt) whose text is in the transcript field. */
  transcriptFile?: string;
  /** The text that file gave, to tell edits inside it from a different text pasted over it. */
  transcriptFileText?: string;
  localFileDraft: string;
  /** "What do you want to know from this video?": typed text, and whether its field is out. */
  questionDraft?: string;
  questionOpen?: boolean;
  /** Under the question: how many items of the last submit went without it. */
  questionNote?: string;
  /** Focus the question field once it is drawn (after the icon opened it). */
  questionFocus?: boolean;
  tab: PanelTab;
  detail: DetailRef | null;
  detailTab: DetailTab;
  /** One-shot seek target used when another UI (for example review) opens evidence. */
  readerSeekSeconds?: number;
  /** Updates the buttons above an open result; the video below them stays. */
  redrawBar?: () => void;
  /** The video page that is open now: the same video is moved in place, never drawn again. */
  openVideo?: { artifactId: string; transcriptHash?: string; jump(seconds: number): void };
  /** The read-along's transcript search, kept while jumping within the same record. */
  readerQuery?: { artifactId: string; text: string };
  librarySearch: string;
  libraryFilter: LibraryFilter;
  librarySort: string;
  /** 忽略缓存（强制重跑），只作用于本次会话 */
  ignoreCache: boolean;
  /** “选项”是否展开 */
  advancedOpen: boolean;
  /** 选项里的“文稿、文件和分集”是否展开 */
  sourcesOpen?: boolean;
  /** 分P范围，展开时才用 */
  partsEnabled: boolean;
  partsStart: number;
  partsEnd: number;
  /** 打开这个失败任务的详情时直接展开“贴文稿” */
  pasteForJob?: string;
  /** Paste a transcript was pressed on the no-backend card: Start sits by the transcript field. */
  pasteFromCard?: boolean;
  /** The transcript typed into a failed job's paste box, kept across redraws of its detail. */
  sourcePasteDraft?: { jobId: string; text: string };
}

export interface ViewContext {
  plugin: VideoSummaryPlugin;
  state: ViewState;
  /** 只重画下半区（任务/笔记库/详情），输入框内容与滚动位置不受影响 */
  renderPanels(): void;
  /** Something behind the panel changed: update what shows it, and leave an open video alone. */
  refresh(): void;
  /** 重画整个视图，包括顶部行动区 */
  renderAll(): void;
  openNote(path: string): Promise<void>;
  openDetail(ref: DetailRef): void;
  closeDetail(): void;
  submitOptions(): SubmitOptions;
  /** Register DOM/listener cleanup owned by the currently rendered panel. */
  registerPanelCleanup(cleanup: () => void): void;
  /** Register a listener owned by the top bar; dropped when the bar is drawn again. */
  registerHeaderCleanup(cleanup: () => void): void;
}
