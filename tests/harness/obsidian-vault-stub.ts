/**
 * Stand-in for the 'obsidian' module for tests that run the real modals, services and plugin
 * methods against the in-memory vault in tests/harness/note-safety.ts: on top of
 * obsidian-stub.ts it reads and writes YAML, and has every class the plugin extends.
 */
import { parse, stringify } from 'yaml';

export * from './obsidian-stub';

export function getFrontMatterInfo(content: string) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match
    ? {
        exists: true,
        frontmatter: match[1],
        from: 4,
        to: 4 + match[1].length,
        contentStart: match[0].length,
      }
    : { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 };
}
export const parseYaml = (text: string): unknown => parse(text);
export const stringifyYaml = (value: unknown): string => stringify(value, { lineWidth: 0 });
export const parseLinktext = (path: string) => ({ path, subpath: '' });
export const getLanguage = () => 'en';
export const getAllTags = () => [];
export const getIcon = () => null;
export const setTooltip = () => undefined;
export const addIcon = () => undefined;
export const requireApiVersion = () => true;
export const apiVersion = '1.15.0';
export const MarkdownRenderer = { render: async () => undefined };
export class AbstractInputSuggest {}
export class ButtonComponent {}
export class DropdownComponent {}
export class FileSystemAdapter {}
export class FuzzySuggestModal {}
export class MarkdownRenderChild {}
export class MarkdownView {}
export class SecretComponent {}
export class SuggestModal {}
export class TextComponent {}
export class WorkspaceLeaf {}
