/**
 * Plugin side of the light tier: which jobs it takes, and turning the model's JSON into a ProcessingResult like
 * the backend's.
 *
 * The light tier works from a transcript the job already carries: one the browser
 * extension read from the YouTube page the person is watching, or one pasted in.
 * A link on its own goes to the backend. The plugin does not fetch YouTube captions
 * itself: since 2026 caption URLs answer plain requests with an empty body
 * (youtube-transcript-api issue #592), and getting round that would mean getting
 * round YouTube's bot checks.
 */
import { parseSheetFrames } from './BilibiliRef';
import {
  fillNoteStyle,
  noteImagesFor,
  promptVersionFor,
  stampDate,
  youTubeVideoId,
  type NoteImage,
} from './NoteStyle';
import type { ProcessingMode, ProcessingResult, SupportedLanguage, VideoInput } from '../types';
import { detectPlatform } from './Platform';
import { type Chat, type LiteSegment, generateNote, readableTranscript } from './LiteTier';
import { normalizeRichProcessingResult, parseTranscriptSegments } from './KnowledgeModel';
import { tr } from '../utils/i18n';
import { answerQuestion, cleanQuestion, renderQuestionBlock } from './LiteQuestion';

export type LiteDecision =
  | { lite: true }
  | { lite: false; why: 'off' | 'no-key' | 'no-transcript' | 'mode' | 'local' | 'reprocess' };

/**
 * Whether the light tier takes this job: it carries a transcript (from the extension
 * or pasted) and a summary key is set. Links alone, local files and reprocessing of
 * stored results stay with the backend.
 */
export function liteDecision(
  enabled: boolean,
  hasModel: boolean,
  input: VideoInput,
  mode: ProcessingMode,
): LiteDecision {
  if (!enabled) return { lite: false, why: 'off' };
  if (mode === 'info-only') return { lite: false, why: 'mode' };
  if (input.localFile || input.localFiles?.length) return { lite: false, why: 'local' };
  if (input.skipSourceFetch || input.persistedSegments?.length) {
    return { lite: false, why: 'reprocess' };
  }
  if (!input.transcript?.trim()) return { lite: false, why: 'no-transcript' };
  if (mode === 'summary' && !hasModel) return { lite: false, why: 'no-key' };
  return { lite: true };
}

/**
 * A YouTube link with nothing else, while the light tier is ready: sent from the video's own
 * page with the browser extension, it would carry the captions and need no backend.
 */
export function linkWantsPageCapture(
  input: VideoInput,
  liteReady: boolean,
  mode: ProcessingMode = 'summary',
): boolean {
  if (!liteReady || mode === 'info-only') return false;
  if (input.transcript?.trim() || input.localFile || input.localFiles?.length) return false;
  if (input.skipSourceFetch || input.persistedSegments?.length) return false;
  if (youTubeVideoId(input.url)) return true;
  // A Bilibili video page: the extension reads its subtitles there too.
  return /^https?:\/\/(www\.|m\.)?bilibili\.com\/video\/(BV|av)/i.test(input.url || '');
}

/** The extension's shortcut as this computer writes it. */
export function captureShortcut(isMac: boolean): string {
  return isMac ? '⌘⇧S' : 'Ctrl+Shift+S';
}

export interface LiteDeps {
  /** The person's model, through rex-ai-kit (see LiteChat.ts). */
  chat: Chat;
  /** Recorded with the result, like the backend's model name. */
  model: string;
  /** The reader's writing style, followed over the prompt's defaults. */
  noteStyle?: string;
  /** Pictures already saved for this video (Bilibili); otherwise the ones its link offers. */
  images?: NoteImage[];
  /** With learning on, also ask for three short-answer questions (a setting, off by default). */
  selfTestQuestions?: boolean;
}

/** Video details the note already has: title, uploader, duration as yt-dlp writes it, cover. */
export interface LiteVideoMeta {
  title?: string;
  author?: string;
  duration?: string;
  cover?: string;
  /** Bilibili: where three frames sit in its preview sheets, as the extension found them. */
  frames?: string;
  /** Bilibili: full-size frames the extension took, already saved in the vault. */
  frameFiles?: string;
}

/** Video details the browser extension read from the page, kept only when they look right. */
export function pageVideoDetails(params: Record<string, string>): Record<string, string> {
  const details: Record<string, string> = {};
  const author = (params.author || '').trim();
  if (author && author.length <= 200 && !/[\r\n]/.test(author)) details.video_author = author;
  const duration = (params.duration || '').trim();
  if (/^\d{1,3}(?::\d{2}){1,2}$/.test(duration)) details.video_duration = duration;
  const cover = (params.cover || '').trim();
  if (
    /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/[\w.-]+$/.test(cover) ||
    /^https:\/\/i\d\.hdslb\.com\/bfs\/[\w/.-]+\.(jpe?g|png|webp)$/i.test(cover)
  ) {
    details.video_cover = cover;
  }
  const frames = parseSheetFrames(params.frames);
  if (frames.length) details.video_frames = JSON.stringify(frames);
  return details;
}

export interface LiteProgress {
  stageLabel?: string;
  liveText?: string;
  message?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** How many short-answer questions the light tier keeps per note. */
export const LITE_QUESTIONS = 3;

/** Added to the prompt version of a note made with self-test questions, so it can be told apart. */
export const SELF_TEST_PROMPT_SUFFIX = '+quiz-1';

/**
 * Keeps the model's questions that cite a line of this transcript, and with a timed transcript
 * only lines that have a time, so every question can jump back to its moment. Ids the transcript
 * never had are dropped; a question left with none is dropped; at most LITE_QUESTIONS stay.
 */
export function keepGroundedQuestions(learning: unknown, segments: LiteSegment[]): unknown {
  if (!learning || typeof learning !== 'object' || Array.isArray(learning)) return learning;
  const raw = (learning as Record<string, unknown>).questions;
  if (!Array.isArray(raw)) return learning;
  const timed = segments.some((segment) => segment.start !== null);
  const usable = new Set(
    segments.filter((segment) => !timed || segment.start !== null).map((segment) => segment.id),
  );
  const questions = raw
    .map((question: unknown) => {
      if (!question || typeof question !== 'object') return null;
      const record = question as Record<string, unknown>;
      const ids = Array.isArray(record.evidence_segment_ids)
        ? record.evidence_segment_ids.filter(
            (id): id is string => typeof id === 'string' && usable.has(id),
          )
        : [];
      return ids.length ? { ...record, evidence_segment_ids: ids } : null;
    })
    .filter(Boolean)
    .slice(0, LITE_QUESTIONS);
  return { ...(learning as Record<string, unknown>), questions };
}

/** Runs one job in the light tier. */
export async function runLiteJob(
  deps: LiteDeps,
  input: VideoInput,
  mode: ProcessingMode,
  language: SupportedLanguage,
  report: (progress: LiteProgress) => void,
  signal?: AbortSignal,
  meta: LiteVideoMeta = {},
): Promise<ProcessingResult> {
  const sourceUrl = input.url || input.sourceUrl || '';
  // What the backend gets from yt-dlp, here from the note (the extension wrote it from the page).
  const base: ProcessingResult = { transcript_source: 'provided_transcript' };
  if (meta.author) base.video_author = meta.author;
  if (meta.duration) base.video_duration = meta.duration;
  if (meta.cover) base.video_cover = meta.cover;
  if (sourceUrl) base.video_platform = detectPlatform(sourceUrl);
  report({ stageLabel: tr('读取文稿', 'Reading the transcript', '文字起こしを読み込み中') });
  const segments: LiteSegment[] = parseTranscriptSegments(input.transcript || '', sourceUrl).map(
    (segment) => ({
      id: segment.id,
      start: segment.start,
      end: segment.end ?? null,
      text: segment.text,
    }),
  );
  const timing = segments.some((segment) => segment.start !== null) ? 'exact' : 'none';
  const selfTest = input.generateLearning === true && deps.selfTestQuestions === true;
  if (segments.length === 0)
    throw new Error(tr('文稿是空的', 'The transcript is empty', '文字起こしが空です'));
  base.video_transcript = readableTranscript(input.transcript || '', segments);

  const payload: Record<string, unknown> = {
    video_segments: segments.map((segment) => ({
      ...segment,
      source: 'speech',
      timing_quality: segment.start === null ? 'none' : timing,
    })),
    timing_quality: timing,
  };

  if (mode === 'summary') {
    const json = await generateNote({
      chat: deps.chat,
      segments,
      title: meta.title,
      author: meta.author,
      language,
      metadata: {
        content_type: input.contentType || 'auto',
        attention_assessment: input.attentionAssessment !== false,
        generate_learning: input.generateLearning === true,
        ...(selfTest ? { quiz_questions: true } : {}),
        ...(deps.noteStyle?.trim()
          ? {
              note_style: fillNoteStyle(deps.noteStyle, {
                channel: meta.author,
                date: stampDate(),
                duration: meta.duration,
                videoId: youTubeVideoId(sourceUrl) || '',
                language,
              }),
            }
          : {}),
        note_images: deps.images?.length ? deps.images : noteImagesFor(sourceUrl),
        ...(input.screenNotes?.length ? { screen_notes: input.screenNotes } : {}),
      },
      onProgress: ({ stage, live }) => report({ stageLabel: stageText(stage), liveText: live }),
      signal,
    });
    Object.assign(payload, json, {
      video_segments: payload.video_segments,
      timing_quality: timing,
    });
    // What wrote the note is recorded from this run, never from a field in the model's reply.
    delete payload.artifact;
    if (selfTest && json.learning !== undefined) {
      payload.learning = keepGroundedQuestions(json.learning, segments);
    }
    base.note = str(json.note);
    base.summary = str(json.summary);
    base.note_title = str(json.note_title);
    base.tldr = str(json.tldr);
    // Like the backend, a video keeps its own title (yt-dlp's there, the page's here); a pasted
    // text gets the model's.
    base.video_title = (sourceUrl && meta.title) || str(json.video_title);
  }

  // Asked after the note, in a call of its own: the note's prompt is the same with or without it.
  const question = mode === 'summary' ? cleanQuestion(input.question) : '';
  let questionBlock = '';
  if (question) {
    report({ stageLabel: tr('回答你的问题', 'Answering your question', 'あなたの問いに回答中') });
    const answer = await answerQuestion(deps.chat, question, segments, language, signal);
    questionBlock = renderQuestionBlock(answer, language);
  }

  const result = normalizeRichProcessingResult(base, payload, {
    sourceUrl,
    backend: 'lite',
    model: deps.model,
    processingDepth: input.processingDepth,
    promptVersion: promptVersionFor(deps.noteStyle) + (selfTest ? SELF_TEST_PROMPT_SUFFIX : ''),
    requestedContentType: input.contentType,
    autoRoute: input.autoRoute,
  });
  if (!question) return result;
  return {
    ...result,
    question,
    note: result.note ? `${questionBlock}\n\n${result.note}` : questionBlock,
  };
}

/** The light tier's stage texts in the interface language. */
function stageText(stage: string): string {
  const part = /^长视频，先压缩第 (\d+)\/(\d+) 段$/.exec(stage);
  if (part) {
    return tr(
      stage,
      `Long video: condensing part ${part[1]} of ${part[2]}`,
      `長い動画のため、${part[2]} 区間中 ${part[1]} 区間目を要約中`,
    );
  }
  const other: Record<string, [string, string]> = {
    正在读文稿: ['Reading the transcript', '文字起こしを読み込み中'],
    正在写笔记: ['Writing the note', 'ノートを作成中'],
    '回复格式不对，重写一次': [
      'Reply was malformed, writing it again',
      '応答の形式が不正なため、書き直し中',
    ],
  };
  return other[stage] ? tr(stage, other[stage][0], other[stage][1]) : stage;
}
