import { stableHash } from './KnowledgeModel';
import { vaultFolder } from './SafeFiles';

const VIDEO_SUMMARY_BASE_VERSION = 2;
export const VIDEO_SUMMARY_BASE_MARKER = '# video-summary-base: managed';

export interface VideoSummaryBaseOptions {
  /** Optional vault-relative folder restriction. */
  folder?: string;
}

export interface BaseUpsertResult {
  status: 'created' | 'unchanged' | 'updated' | 'preserved';
  content: string;
  generated_content: string;
  reason: string;
  previous_version?: number;
}

/**
 * Generate an Obsidian Bases YAML file with five operational table views.
 * The comment header is legal YAML and lets upsert distinguish generated files
 * from user-authored `.base` files.
 */
export function generateVideoSummaryBase(options: VideoSummaryBaseOptions = {}): string {
  const body = buildBaseBody(options);
  return [
    VIDEO_SUMMARY_BASE_MARKER,
    `# video-summary-base-version: ${VIDEO_SUMMARY_BASE_VERSION}`,
    `# video-summary-base-signature: ${stableHash(body)}`,
    '',
    body,
  ].join('\n');
}

/**
 * Safe default: create a missing file and update an unchanged managed file,
 * but preserve any unmarked or manually modified Base. Destructive replacement
 * requires an explicit strategy from the caller.
 */
export function upsertVideoSummaryBase(
  existing: string | null | undefined,
  options: VideoSummaryBaseOptions = {},
  strategy: 'preserve-user' | 'replace-managed' | 'force' = 'preserve-user',
): BaseUpsertResult {
  const generated = generateVideoSummaryBase(options);
  const header = parseManagedBaseHeader(existing ?? '');
  const result = (status: BaseUpsertResult['status'], reason: string): BaseUpsertResult => ({
    status,
    content: existing && status === 'preserved' ? existing : generated,
    generated_content: generated,
    reason,
    previous_version: header?.version,
  });

  if (!existing?.trim()) return result('created', '目标文件不存在，创建受管 Base。');
  if (existing === generated) return result('unchanged', '受管 Base 已是最新版本。');
  if (strategy === 'force') return result('updated', '调用方显式选择 force，替换现有 Base。');
  if (!header) {
    return result('preserved', '现有 Base 没有受管标记，按默认策略保留用户文件。');
  }
  if (header.version > VIDEO_SUMMARY_BASE_VERSION) {
    return result('preserved', '现有 Base 来自更高版本，拒绝降级覆盖。');
  }
  if (stableHash(header.body) === header.signature) {
    return result('updated', '旧受管 Base 未被修改，安全升级。');
  }
  return strategy === 'replace-managed'
    ? result('updated', '调用方显式选择 replace-managed，替换已修改的受管 Base。')
    : result('preserved', '受管 Base 已被用户修改，默认不静默覆盖。');
}

export function parseManagedBaseHeader(
  content: string,
): { version: number; signature: string; body: string } | undefined {
  const match = content.match(
    /^# video-summary-base: managed\r?\n# video-summary-base-version: (\d+)\r?\n# video-summary-base-signature: ([a-f0-9]{8})\r?\n\r?\n/,
  );
  if (!match) return undefined;
  const [header, version, signature] = match;
  return { version: Number(version), signature, body: content.slice(header.length) };
}

const DISPLAY_NAMES = {
  video_summary: 'Video Summary',
  source_type: 'Source Type',
  video_summary_status: 'Status',
  video_review_due: 'Review Due',
  video_learning_items: 'Learning Items',
  video_title: 'Title',
  video_platform: 'Platform',
  link: 'Source',
};

const STATUS_VIEW_ORDER = [
  'file.name',
  'video_summary_status',
  'video_title',
  'video_platform',
  'video_review_due',
  'link',
];

function buildBaseBody(options: VideoSummaryBaseOptions): string {
  const filters = ['file.ext == "md"', 'video_summary == true', 'source_type == "video"'];
  const folder = normalizeVideoSummaryBaseFolder(options.folder);
  if (folder) {
    filters.push(`file.inFolder("${folder.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")`);
  }
  const lines = [
    'filters:',
    '  and:',
    ...filters.map((filter) => `    - '${filter}'`),
    'properties:',
    ...Object.entries(DISPLAY_NAMES).flatMap(([property, name]) => [
      `  ${property}:`,
      `    displayName: ${name}`,
    ]),
    'views:',
    ...statusView('Inbox', ['inbox', 'pending']),
    ...statusView('Processing', ['processing', 'running']),
    ...statusView('Ready', ['ready', 'success']),
    ...statusView('Error', ['error']),
    ...tableView(
      'Review',
      [
        'or:',
        `  - 'video_summary_status == "review"'`,
        '  - and:',
        `      - 'video_review_due != null'`,
        `      - 'video_review_due <= now()'`,
      ],
      [
        'file.name',
        'video_review_due',
        'video_learning_items',
        'video_summary_status',
        'video_title',
        'video_platform',
        'link',
      ],
      { video_review_due: 'ASC', 'file.mtime': 'DESC' },
    ),
  ];
  return `${lines.join('\n')}\n`;
}

function statusView(name: string, statuses: string[]): string[] {
  const filters = [
    statuses.length === 1 ? 'and:' : 'or:',
    ...statuses.map((status) => `  - 'video_summary_status == "${status}"'`),
  ];
  return tableView(name, filters, STATUS_VIEW_ORDER, { 'file.mtime': 'DESC' });
}

function tableView(
  name: string,
  filters: string[],
  order: string[],
  sort: Record<string, 'ASC' | 'DESC'>,
): string[] {
  return [
    '  - type: table',
    `    name: ${name}`,
    '    filters:',
    ...filters.map((line) => `      ${line}`),
    '    order:',
    ...order.map((property) => `      - ${property}`),
    '    sort:',
    ...Object.entries(sort).flatMap(([property, direction]) => [
      `      - property: ${property}`,
      `        direction: ${direction}`,
    ]),
  ];
}

export function normalizeVideoSummaryBaseFolder(value: string | undefined): string {
  if (!value) return '';
  const folder = vaultFolder(value);
  if (!folder) throw new Error('Base folder must be a safe vault-relative path');
  return folder;
}
