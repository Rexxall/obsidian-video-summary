/**
 * Interface language follows Obsidian: Chinese when Obsidian is set to Chinese (zh, zh-TW),
 * Japanese where a string has a Japanese version and Obsidian is set to Japanese, English
 * otherwise. Every string carries its versions where it is written, so no entry can be missing in
 * one language.
 */
export type InterfaceLanguage = 'zh' | 'en' | 'ja';

let language: InterfaceLanguage = 'zh';

/** Obsidian's language code as one of the three the plugin speaks; anything else is English. */
export function interfaceLanguageOf(code: string | undefined): InterfaceLanguage {
  if (/^zh\b/i.test(code ?? '')) return 'zh';
  if (/^ja\b/i.test(code ?? '')) return 'ja';
  return 'en';
}

/** Call once on load with Obsidian's getLanguage(); tests keep the Chinese default. */
export function setInterfaceLanguage(code: string | undefined): void {
  language = interfaceLanguageOf(code);
}

export function interfaceLanguage(): InterfaceLanguage {
  return language;
}

export function isChinese(): boolean {
  return language === 'zh';
}

/** The Japanese version is optional: without one, a Japanese interface gets the English. */
export function tr(zh: string, en: string, ja?: string): string {
  if (language === 'zh') return zh;
  return language === 'ja' && ja !== undefined ? ja : en;
}
