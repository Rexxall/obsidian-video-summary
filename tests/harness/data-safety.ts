/** What tests/data-safety.test.mjs needs of the plugin, on the in-memory vault. */
export {
  memoryVault,
  JobService,
  JobStore,
  NoteProcessor,
  VideoSummaryPlugin,
} from './note-safety';
export { TFile, getFrontMatterInfo, parseYaml } from 'obsidian';
export { sameServer } from '../../core/BackendSetup';
export { NoteFactory } from '../../core/NoteFactory';
