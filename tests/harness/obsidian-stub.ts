/**
 * Stand-in for the 'obsidian' module when a test bundles code that imports it at run time
 * (see tests/question-submit.test.mjs). Every export does nothing; tests pass their own fakes.
 */
export class Notice {
  static messages: string[] = [];
  constructor(message: string) {
    Notice.messages.push(message);
  }
  hide() {}
  setMessage() {
    return this;
  }
}
export class TFile {}
export class TFolder {}
export class Menu {}
export class Modal {
  open() {}
}
export class Component {}
export class Plugin {}
export class PluginSettingTab {}
export class ItemView {}
export class Setting {}
export const Platform = { isMobile: false, isDesktop: true, isMacOS: true };
export function getFrontMatterInfo() {
  return { exists: false, frontmatter: '' };
}
export function parseYaml() {
  return {};
}
export function stringifyYaml() {
  return '';
}
export function normalizePath(path: string) {
  return path;
}
export async function requestUrl(): Promise<never> {
  throw new Error('no network in tests');
}
export function setIcon() {}
export function debounce<T>(fn: T): T {
  return fn;
}
export function moment() {
  return { format: () => '' };
}
