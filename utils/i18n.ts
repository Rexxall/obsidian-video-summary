/**
 * Interface language follows Obsidian: Chinese when Obsidian is set to Chinese (zh, zh-TW),
 * Japanese where a string has a Japanese version and Obsidian is set to Japanese, English
 * otherwise. Every string carries its versions where it is written, so no entry can be missing.
 */
let language: 'zh' | 'en' | 'ja' = 'zh';

/** Call once on load with Obsidian's getLanguage(); tests keep the Chinese default. */
export function setInterfaceLanguage(code: string | undefined): void {
  const value = code ?? '';
  language = /^zh\b/i.test(value) ? 'zh' : /^ja\b/i.test(value) ? 'ja' : 'en';
}

export function isChinese(): boolean {
  return language === 'zh';
}

export function tr(zh: string, en: string, ja?: string): string {
  if (language === 'zh') return zh;
  return language === 'ja' && ja ? ja : en;
}
