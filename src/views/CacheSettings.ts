import { Modal, Setting } from 'obsidian';
import type VideoSummaryPlugin from '../main';
import { errorMessage } from '../utils/errors';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';
import { safeExternalHttpUrl } from '../utils/SafeExternalUrl';

/** How many cached results the preview lists. */
const SHOWN = 20;

/** Runs a cache action; a failure is logged and told as "<what>: <why>". */
async function attempt(zh: string, en: string, run: () => unknown) {
  try {
    await run();
  } catch (error) {
    console.error(`${zh}:`, error);
    const why = errorMessage(error);
    notify(`❌ ${zh}: ${why}`, `❌ ${en}: ${why}`, 5000);
  }
}

/** The button that opens the preview of what is cached. */
export function renderCacheStatus(setting: Setting, plugin: VideoSummaryPlugin) {
  setting.controlEl.addClass('cache-setting-item');
  setting.addButton((button) =>
    button
      .setButtonText(tr('📊 查看状态', '📊 Show status'))
      .setClass('cache-status-btn')
      .onClick(() =>
        attempt('获取缓存统计失败', 'Could not read cache statistics', async () => {
          const modal = new Modal(plugin.app);
          modal.modalEl.addClass('ap', 'ap-modal');
          modal.titleEl.setText(tr('📊 缓存预览', '📊 Cache preview'));
          await drawPreview(modal, plugin);
          modal.open();
        }),
      ),
  );
}

export function renderCacheActions(box: HTMLElement, plugin: VideoSummaryPlugin) {
  const buttons = box.createDiv({ cls: 'cache-quick-actions' });
  buttons.createEl('button', {
    text: tr('清理过期', 'Remove expired'),
    cls: 'cache-quick-btn',
  }).onclick = () =>
    attempt('清理过期缓存失败', 'Could not remove expired entries', () => {
      // Read at the press: changing the timeout makes a new one.
      plugin.api.cleanupCache();
      const { size } = plugin.api.getCacheStats();
      notify(
        `🧹 已清理过期缓存，当前缓存 ${size} 项`,
        `🧹 Removed expired entries; ${size} left`,
        3000,
      );
    });
  buttons.createEl('button', {
    text: tr('清空所有', 'Clear all'),
    cls: 'cache-quick-btn cache-danger-btn',
  }).onclick = async () => {
    const sure = await plugin.confirm(
      tr('确认清空所有缓存', 'Clear all cache?'),
      tr(
        '此操作将删除所有缓存项，无法恢复。确定要继续吗？',
        'This deletes every cached item and cannot be undone. Continue?',
      ),
    );
    if (!sure) return;
    await attempt('清空缓存失败', 'Could not clear the cache', async () => {
      const left = await plugin.api.clearCache();
      if (left > 0)
        throw new Error(tr(`还有 ${left} 条的文件删不掉`, `${left} entries could not be deleted`));
      notify('🗑️ 已清空所有缓存', '🗑️ Cache cleared', 3000);
    });
  };

  const tip = box.createDiv({ cls: 'cache-info-container' }).createDiv({ cls: 'cache-info-tip' });
  tip.createEl('strong', { text: tr('💡 缓存提示：', '💡 About the cache:') });
  const list = tip.createEl('ul');
  const place = list.createEl('li');
  place.appendText(tr('缓存文件存储在：', 'Cache files are stored in:'));
  place.createEl('code', { text: tr('<插件目录>/data/cache/', '<plugin folder>/data/cache/') });
  for (const text of [
    tr('缓存会自动清理过期项', 'Expired entries are removed automatically'),
    tr('禁用缓存后，所有缓存操作将被忽略', 'With the cache off, all cache actions are ignored'),
    tr('建议定期清理过期缓存以节省空间', 'Remove expired entries now and then to save space'),
  ])
    list.createEl('li', { text });
}

async function drawPreview(modal: Modal, plugin: VideoSummaryPlugin) {
  const { contentEl } = modal;
  const stats = plugin.api.getCacheStats();
  contentEl.empty();
  const cards = contentEl.createDiv({ cls: 'cache-preview-stats' });
  const card = (title: string, value: string, cls = '') => {
    const el = cards.createDiv({ cls: 'stat-card' });
    el.createDiv({ cls: 'stat-title', text: title });
    el.createDiv({ cls: `stat-value ${cls}`.trim(), text: value });
  };
  card(tr('总缓存项', 'Cached items'), String(stats.size));
  card(tr('最大容量', 'Capacity'), String(stats.maxSize));
  card(
    tr('过期项', 'Expired'),
    String(stats.expiredCount),
    stats.expiredCount > 0 ? 'expired' : '',
  );
  card(tr('总大小', 'Total size'), formatBytes(stats.totalSize));

  if (stats.size > 0) {
    const preview = contentEl.createDiv({ cls: 'cache-preview-content' });
    new Setting(preview).setName(tr('缓存内容预览', 'Cache contents')).setHeading();
    await drawItems(preview, plugin);
  } else {
    const empty = contentEl
      .createDiv({ cls: 'cache-empty-section' })
      .createDiv({ cls: 'cache-empty-message' });
    empty.createEl('p', { text: tr('📭 暂无缓存内容', '📭 The cache is empty') });
    empty.createEl('p', {
      cls: 'cache-empty-tip',
      text: tr('处理过的视频会自动存进缓存', 'Processed videos are added automatically'),
    });
  }

  const actions = contentEl.createDiv({ cls: 'cache-preview-actions' });
  actions.createEl('button', { text: tr('刷新', 'Refresh'), cls: 'cache-action-btn' }).onclick =
    () => attempt('刷新失败', 'Could not refresh', () => drawPreview(modal, plugin));
  actions.createEl('button', { text: tr('关闭', 'Close'), cls: 'cache-action-btn' }).onclick = () =>
    modal.close();
}

async function drawItems(box: HTMLElement, plugin: VideoSummaryPlugin) {
  let items: Awaited<ReturnType<typeof plugin.api.getAllCacheItems>>;
  try {
    items = await plugin.api.getAllCacheItems();
  } catch (error) {
    const why = errorMessage(error);
    box.createEl('p', {
      text: tr(`获取缓存内容失败: ${why}`, `Could not read the cache: ${why}`),
      cls: 'cache-error-message',
    });
    return;
  }
  if (!items.length) {
    box.createEl('p', {
      text: tr('暂无缓存内容', 'The cache is empty'),
      cls: 'cache-empty-message',
    });
    return;
  }
  const modes: Record<string, string> = {
    summary: tr('完整总结', 'Full summary'),
    'transcript-only': tr('仅文稿', 'Transcript only'),
    'info-only': tr('仅视频信息', 'Video info only'),
  };
  const languages: Record<string, string> = {
    zh: '中文',
    en: tr('英文', 'English'),
    ja: tr('日文', 'Japanese'),
  };
  const list = box.createDiv({ cls: 'cache-items-list' });
  for (const item of items.slice(0, SHOWN)) {
    const row = list.createDiv({ cls: 'cache-item' });
    const info = row.createDiv({ cls: 'cache-item-info' });
    const url = info.createDiv({ cls: 'cache-item-url' });
    url.createEl('strong', { text: 'URL:' });
    url.appendText(' ');
    const text = item.url.length <= 50 ? item.url : `${item.url.slice(0, 47)}...`;
    const href = safeExternalHttpUrl(item.url);
    if (href)
      url.createEl('a', { text, attr: { href, target: '_blank', rel: 'noopener noreferrer' } });
    else url.createSpan({ text });

    const meta = info.createDiv({ cls: 'cache-item-meta' });
    meta.createSpan({ cls: 'cache-item-mode', text: modes[item.mode] || item.mode });
    meta.createSpan({
      cls: 'cache-item-language',
      text: languages[item.language] || item.language,
    });
    meta.createSpan({ cls: 'cache-item-time', text: formatDay(item.timestamp) });
    meta.createSpan({
      cls: `cache-item-status ${item.isExpired ? 'expired' : 'valid'}`,
      text: item.isExpired ? tr('已过期', 'Expired') : tr('有效', 'Valid'),
    });
    row.createEl('button', { text: '🗑️', cls: 'cache-item-delete-btn' }).onclick = () =>
      attempt('删除失败', 'Could not delete', async () => {
        if (!(await plugin.api.removeCacheItem(item.key)))
          throw new Error(
            tr('缓存文件删不掉，条目还在', 'its file could not be deleted, so it is still there'),
          );
        row.remove();
        notify(`✅ 已删除缓存项: ${item.url}`, `✅ Removed cache entry: ${item.url}`, 3000);
      });
  }
  const more = items.length - SHOWN;
  if (more > 0)
    box.createEl('p', {
      text: tr(`还有 ${more} 项未显示`, `${more} more not shown`),
      cls: 'cache-more-items',
    });
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const power = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${parseFloat((bytes / 1024 ** power).toFixed(2))} ${['B', 'KB', 'MB', 'GB'][power]}`;
}

function formatDay(timestamp: number): string {
  const days = Math.floor((Date.now() - timestamp) / 86_400_000);
  if (days === 0) return tr('今天', 'Today');
  if (days === 1) return tr('昨天', 'Yesterday');
  if (days < 7) return tr(`${days}天前`, `${days} days ago`);
  return new Date(timestamp).toLocaleDateString();
}
