/** Where a feedback link goes: the repository's issue form, with the versions filled in. */
export type FeedbackKind = 'bug' | 'feature';

export interface FeedbackEnvironment {
  pluginVersion: string;
  obsidianVersion: string;
  os: string;
}

const TEMPLATES: Record<FeedbackKind, string> = {
  bug: '2-bug.yml',
  feature: '3-feature.yml',
};

/**
 * The new-issue address for one of the repository's issue forms. Only the three versions go into
 * the address; nothing from the vault, the settings or a key.
 */
export function feedbackUrl(repo: string, kind: FeedbackKind, env: FeedbackEnvironment): string {
  const params = new URLSearchParams({
    template: TEMPLATES[kind],
    'plugin-version': env.pluginVersion,
    'obsidian-version': env.obsidianVersion,
    os: env.os,
  });
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}

/** The operating system's name, from Obsidian's platform flags. */
export function platformName(flags: {
  isMacOS?: boolean;
  isWin?: boolean;
  isLinux?: boolean;
  isIosApp?: boolean;
  isAndroidApp?: boolean;
}): string {
  if (flags.isIosApp) return 'iOS';
  if (flags.isAndroidApp) return 'Android';
  if (flags.isMacOS) return 'macOS';
  if (flags.isWin) return 'Windows';
  if (flags.isLinux) return 'Linux';
  return '';
}
