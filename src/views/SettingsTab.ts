import {
  App,
  ButtonComponent,
  MarkdownView,
  Platform,
  PluginSettingTab,
  Setting,
  TextAreaComponent,
  TextComponent,
  apiVersion,
  type SettingDefinitionItem,
} from 'obsidian';
import type VideoSummaryPlugin from '../main';
import {
  BACKEND_DEFAULT_MODEL_LABEL,
  DEFAULT_N8N_WEBHOOK_URL,
  DEFAULT_SETTINGS,
  DEFAULT_WEBHOOK_AUTH_HEADER,
  SETUP_GUIDE_URL,
  platformCapabilities,
  setupTrialTranscript,
} from '../constants';
import { interpretSetupCheck, parseConnectionCode, reportedChatModel } from '../core/BackendSetup';
import { normalizeVideoSummaryBaseFolder } from '../core/BasesGenerator';
import { pollQrLogin, startQrLogin, type QrLoginTicket } from '../core/BilibiliLogin';
import {
  editableState,
  resetEditable,
  saveEditable,
  useIthacaPreset,
  type EditableKey,
} from '../core/EditablePrompts';
import { bridgePairingCode, newBridgeToken } from '../core/ExtensionBridge';
import { screenBlockMode } from '../core/ScreenBlockMode';
import {
  PLAYER_SITES,
  isSignedIn,
  openInWebViewer,
  siteAddress,
  type SignInSite,
} from '../core/SiteSignIn';
import { DEFAULT_QUOTE_TEMPLATE } from '../core/TranscriptQuote';
import { visualEngine } from '../core/VisualEngine';
import { visualSettingState } from '../core/VisualReader';
import { PromptCompareModal } from '../modals/PromptCompareModal';
import type { ConnectionTestResult, WebhookProfile } from '../types';
import {
  desktopRequire,
  openPathInSystem,
  type DesktopFs,
  type DesktopPath,
} from '../utils/desktop';
import { feedbackUrl, platformName, type FeedbackKind } from '../utils/feedback';
import { fire } from '../utils/fire';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';
import { watchSettingGroups } from '../utils/settingGroups';
import { normalizeSuccessStatusText } from '../utils/successStatus';
import { BackendHealthModal } from './BackendHealthModal';
import { renderBackendSettings, renderModelSettings, renderSetupSteps } from './BackendSettings';
import { renderCacheActions, renderCacheStatus } from './CacheSettings';
import { renderNotePreview } from './NotePreview';
import { faultReason, statusClass, statusWord } from './backendText';
import { drawQrCode } from './qrCode';
import { CONNECTION_BODY_CLASS, CONNECTION_LINE_CLASS, openFoldsAround } from './settingsReveal';

/** Every group and setting name on the page in both languages, read from the source at build time. */
declare const SETTINGS_TERMS: string[];

const DESCRIPTION = 'setting-item-description';
const languages = () => ({
  zh: '中文',
  en: tr('英文', 'English'),
  ja: tr('日文', 'Japanese'),
});

/** A settings row's name as shown, without the status label after it. */
function rowName(row: HTMLElement): string {
  const nameEl = row.querySelector('.setting-item-name');
  const first = nameEl?.firstChild;
  return (
    (first?.nodeType === Node.TEXT_NODE ? first.textContent : nameEl?.textContent)?.trim() ?? ''
  );
}

/** Runs a click's work with its button off, so it cannot be started twice. */
const whileOff = (button: ButtonComponent, work: () => Promise<void>) => async () => {
  button.setDisabled(true);
  try {
    await work();
  } finally {
    button.setDisabled(false);
  }
};

/** Empties a result box and colours it as passed or failed. */
function resultBox(box: HTMLElement, ok: boolean, title?: string) {
  box.empty();
  box.removeClass('is-success', 'is-error');
  box.addClass(ok ? 'is-success' : 'is-error');
  if (title) box.createEl('strong', { text: title });
}

export class VideoSummarySettingTab extends PluginSettingTab {
  constructor(
    app: App,
    public plugin: VideoSummaryPlugin,
  ) {
    super(app, plugin);
  }

  /** Where the page was last drawn: containerEl before Obsidian 1.13, the definition row from 1.13. */
  private host: HTMLElement | null = null;
  /** What to stop once the page is closed or redrawn: listeners, observers, the sample note. */
  private stops: (() => void)[] = [];
  /** The timer asking about a QR login. */
  private loginTimer = 0;
  /** Counts up with each login begun or left, so a late answer knows it is one. */
  private loginRun = 0;
  /** Whether the model and backend settings are open under the connection line. */
  private connectionOpen: boolean | null = null;
  /** Unfolds them (set when the line is drawn). */
  private openConnection: () => void = () => undefined;
  /** Whether the writing style's text is open for editing. */
  private styleOpen = false;

  private get conf() {
    return this.plugin.settings;
  }

  /**
   * Obsidian 1.13+ draws the tab from these definitions and indexes them for settings search.
   * The page keeps its own layout: one row that draws the whole page, with every setting name as
   * a search alias.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: tr('视频总结设置', 'Video Summary settings'),
        desc: tr(
          '连接、输出、处理和高级选项',
          'Connection, output, processing and advanced options',
        ),
        aliases: SETTINGS_TERMS,
        render: (setting) => {
          setting.settingEl.className = 'vs-settings-host';
          this.renderPage(setting.settingEl);
        },
      },
    ];
  }

  display(): void {
    this.renderPage(this.containerEl);
  }

  /** Shows settings that changed outside this page, when it is open. */
  refreshOpenPage() {
    if (this.host?.isConnected) this.redraw();
  }

  private redraw() {
    if (this.host) this.renderPage(this.host);
  }

  hide(): void {
    // A field that saves when it is left (a webhook address) is left now.
    const focused = this.containerEl.ownerDocument.activeElement;
    if (focused?.instanceOf(HTMLElement) && this.containerEl.contains(focused)) focused.blur();
    this.stopAll();
  }

  private stopAll() {
    this.stopLogin();
    for (const stop of this.stops.splice(0)) stop();
  }

  private readonly stopLogin = () => {
    window.clearInterval(this.loginTimer);
    this.loginTimer = 0;
    this.loginRun += 1;
  };

  // --- Rows. Each saves after `set` has put the new value in place. ---

  private row(parent: HTMLElement, name: string, desc = ''): Setting {
    const setting = new Setting(parent).setName(name);
    return desc ? setting.setDesc(desc) : setting;
  }

  /** Saves what a row just set; a function its `set` returned runs only once that is on disk. */
  private async save(after: unknown) {
    try {
      await this.plugin.saveSettings();
      if (typeof after === 'function') (after as () => void)();
    } catch (error) {
      const why = this.plugin.formatErrorForNotice(error);
      notify(`设置没能保存：${why}`, `The settings could not be saved: ${why}`, 6000);
    }
  }

  private toggle(
    parent: HTMLElement,
    name: string,
    value: boolean,
    set: (value: boolean) => unknown,
    desc?: string,
  ): Setting {
    return this.row(parent, name, desc).addToggle((toggle) =>
      toggle.setValue(value).onChange(async (next) => {
        await this.save(set(next));
      }),
    );
  }

  private choice<V extends string>(
    parent: HTMLElement,
    name: string,
    options: Partial<Record<V, string>>,
    value: V,
    set: (value: V) => unknown,
    desc?: string,
  ): Setting {
    return this.row(parent, name, desc).addDropdown((dropdown) =>
      dropdown
        .addOptions(options as Record<string, string>)
        .setValue(value)
        .onChange(async (next) => {
          await this.save(set(next as V));
        }),
    );
  }

  private slider(
    parent: HTMLElement,
    name: string,
    [min, max, step]: [number, number, number],
    value: number,
    set: (value: number) => unknown,
  ): Setting {
    return this.row(parent, name).addSlider((slider) =>
      slider
        .setLimits(min, max, step)
        .setValue(value)
        .setDynamicTooltip()
        .onChange(async (next) => {
          await this.save(set(next));
        }),
    );
  }

  private text(
    parent: HTMLElement,
    name: string,
    placeholder: string,
    value: string,
    set: (value: string, field: TextComponent) => unknown,
    desc?: string,
  ): Setting {
    return this.row(parent, name, desc).addText((field) =>
      field
        .setPlaceholder(placeholder)
        .setValue(value)
        .onChange(async (next) => {
          await this.save(set(next.trim(), field));
        }),
    );
  }

  /** A row of buttons outside any group, ending on the same right line as the controls. */
  private buttonRow(parent: HTMLElement, text: string) {
    return new ButtonComponent(parent.createDiv({ cls: 'ap-button-row' })).setButtonText(text);
  }

  /** 一段的标题 */
  private group(parent: HTMLElement, title: string) {
    new Setting(parent).setName(title).setHeading().settingEl.addClass('vs-settings-group');
  }

  private rows(parent: HTMLElement) {
    return parent.createDiv({ cls: 'vs-settings-section' });
  }

  /** 段内小节：一行小标题，不画卡片框 */
  private section(parent: HTMLElement, title: string, cls = '') {
    const section = parent.createDiv({ cls: `vs-settings-section ${cls}`.trim() });
    section.createDiv({ cls: 'vs-settings-section-title' }).createSpan({ text: title });
    return section;
  }

  private fold(parent: HTMLElement, title: string, cls = '') {
    const fold = parent.createEl('details', { cls: `vs-settings-advanced ${cls}`.trim() });
    fold.createEl('summary', { text: title });
    return fold;
  }

  // --- The page ---

  private renderPage(page: HTMLElement): void {
    this.host = page;
    this.stopAll();
    page.empty();
    page.addClass('vs-settings', 'ap', 'ap-settings');

    this.renderHeader(page);
    // 连接：一行现状；模型和后端的设置收在它下面，没连好时自动展开
    this.renderConnection(page);
    this.group(page, tr('笔记长什么样', 'How notes look'));
    this.renderPreview(page);

    this.group(page, tr('笔记写什么', 'What notes say'));
    const written = this.rows(page);
    this.writingStyle(written);
    this.processing(written);
    this.noteText(written);

    this.group(page, tr('放在哪、怎么看', 'Where notes go and how they open'));
    this.places(this.rows(page));

    if (Platform.isDesktopApp) {
      this.group(page, tr('网站登录', 'Site sign-ins'));
      this.signIns(this.rows(page));
    }

    this.ithaca(
      this.rows(
        this.fold(
          page,
          tr(
            'Ithaca 主题：手账外观、主题标记、数字用衬线、笔记样式类',
            'Ithaca theme: notebook look, theme marks, serif numbers, note CSS class',
          ),
          'vs-settings-ithaca',
        ),
      ),
    );

    const advanced = this.fold(
      page,
      tr(
        '高级：超时、并发、缓存、浏览器扩展、其他后端、连接码、cookies、请求字段名、调试日志',
        'Advanced: timeouts, parallelism, cache, browser extension, other backends, connection code, cookies, request field names, debug log',
      ),
    );
    this.files(this.section(advanced, tr('文件与命名', 'Files and names')));
    this.limits(this.section(advanced, tr('默认处理方式', 'Default processing')));
    this.quickCommands(this.section(advanced, tr('命令面板里的一键处理', 'One-step commands')));
    if (Platform.isDesktopApp) this.extensionBridge(advanced);
    this.webhooks(this.section(advanced, tr('处理服务', 'Backend')));
    if (this.plugin.installer.supported()) this.setupGuide(advanced);
    this.cookies(this.section(advanced, tr('Cookies 管理', 'Cookies')));
    this.platforms(
      this.section(advanced, tr('各平台说明', 'Platforms'), 'platform-matrix-section'),
    );
    this.payloadKeys(this.section(advanced, tr('请求字段名', 'Request field names')));
    this.debugging(this.section(advanced, tr('缓存与调试', 'Cache and debugging')));

    this.renderFeedback(page);
    this.stops.push(watchSettingGroups(page));
  }

  /** 页底：报告问题和功能建议，打开仓库的 issue 表单，只带三个版本号 */
  private renderFeedback(page: HTMLElement) {
    const row = page.createDiv({ cls: 'vs-settings-feedback' });
    const link = (text: string, kind: FeedbackKind) =>
      row
        .createEl('button', { text, cls: 'vs-feedback-link', attr: { type: 'button' } })
        .addEventListener('click', () => {
          window.open(
            feedbackUrl('Rexxall/obsidian-video-summary', kind, {
              pluginVersion: this.plugin.manifest.version,
              obsidianVersion: apiVersion,
              os: platformName(Platform),
            }),
          );
        });
    link(tr('报告问题', 'Report a problem'), 'bug');
    link(tr('功能建议', 'Suggest a feature'), 'feature');
  }

  /** 示例笔记：点哪一块，就跳到下面管它的那一项；改了设置，停手 200 毫秒后重画一次 */
  private renderPreview(page: HTMLElement) {
    const redraw = renderNotePreview(page, this.conf, (name) => this.reveal(name));
    let timer = 0;
    const follow = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(redraw, 200);
    };
    page.addEventListener('change', follow);
    page.addEventListener('input', follow);
    this.stops.push(() => {
      window.clearTimeout(timer);
      page.removeEventListener('change', follow);
      page.removeEventListener('input', follow);
    });
  }

  /** Paints the backend's state now and whenever it changes, while `el` is on the page. */
  private followBackend(el: HTMLElement, paint: (word: string) => void) {
    const { monitor } = this.plugin.backend;
    const now = () => {
      const word = statusWord(monitor.snapshot(), this.plugin.liteReady(), 'settings');
      // The settings page is English in a Japanese Obsidian: its status word is too.
      paint(tr(`后端${word}`, `Backend ${word}`));
    };
    now();
    const off = monitor.subscribe(() => (el.isConnected ? now() : off()));
  }

  /** 页头：标题 + 版本副行 + 后端状态，和状态栏同一颗点、同一个词；点开是体检面板 */
  private renderHeader(page: HTMLElement) {
    const header = page.createDiv({ cls: 'vs-settings-header' });
    const text = header.createDiv({ cls: 'vs-settings-heading' });
    text.createDiv({ text: tr('视频总结', 'Video summary'), cls: 'vs-settings-title' });
    text.createDiv({ text: `v${this.plugin.manifest.version}`, cls: 'vs-settings-sub' });

    const pill = header.createEl('button', {
      cls: 'vs-settings-pill',
      attr: { type: 'button', 'aria-label': tr('打开后端体检', 'Open the backend check-up') },
    });
    const dot = pill.createSpan({ cls: 'vs-backend-dot' });
    const label = pill.createSpan();
    const { backend } = this.plugin;
    this.followBackend(pill, (word) => {
      const snapshot = backend.monitor.snapshot();
      dot.className = `vs-backend-dot ${statusClass(snapshot, this.plugin.liteReady())}`;
      let reason = '';
      if (snapshot.status === 'starting') reason = snapshot.settingsStep || snapshot.step || '';
      if (snapshot.status === 'offline' && snapshot.diagnosis?.fault !== 'not-configured')
        reason = faultReason(snapshot.diagnosis, backend.endpoint(), 'settings');
      label.setText(reason ? `${word} · ${reason}` : word);
    });
    pill.addEventListener('click', () => new BackendHealthModal(this.app, this.plugin).open());
  }

  /**
   * One line of where the connection stands, with the model and backend settings folded under it.
   * They start open while nothing works yet, and stay as the reader left them after that.
   */
  private renderConnection(page: HTMLElement) {
    const { backend, installer } = this.plugin;
    const section = page.createDiv({ cls: `vs-settings-section ${CONNECTION_LINE_CLASS}` });
    const line = this.row(section, tr('连接', 'Connection'));
    const body = page.createDiv({ cls: CONNECTION_BODY_CLASS });
    this.connectionOpen ??= !(
      backend.monitor.snapshot().status === 'online' || this.plugin.liteReady()
    );
    this.followBackend(line.settingEl, (word) => {
      const lite = this.conf.liteTierEnabled
        ? tr('轻量档开', 'light tier on')
        : tr('轻量档关', 'light tier off');
      // The status word already says the light tier is ready: do not say it twice.
      line.setDesc(/light tier|轻量档/.test(word) ? word : `${word} · ${lite}`);
    });
    line.addButton((button) => {
      const show = (open: boolean) => {
        this.connectionOpen = open;
        body.toggle(open);
        button.setButtonText(open ? tr('收起', 'Hide') : tr('管理', 'Manage'));
      };
      button.onClick(() => show(!this.connectionOpen));
      this.openConnection = () => show(true);
      show(!!this.connectionOpen);
    });

    // 模型（两档共用，只填一把密钥就能用轻量档）在前，后端在后
    this.group(body, tr('模型', 'Model'));
    this.stops.push(renderModelSettings(body, this.plugin));
    this.group(body, tr('后端', 'Backend'));
    this.stops.push(
      renderBackendSettings(body, this.plugin, (parent) =>
        this.bilibiliLogin(parent, tr('哔哩哔哩登录', 'Bilibili login')),
      ),
    );
    // 这台设备不能由插件安装后端时（Windows），连接码这条老路也放在这里
    if (!installer.supported()) this.setupGuide(body);
  }

  /**
   * Brings one setting into view and marks it for a moment: opens the fold it sits in, and for the
   * writing style opens its editor too. Used by the sample note and the menus in video notes.
   */
  reveal(name: string) {
    const host = this.host;
    if (!host) return;
    if (name === tr('写作风格', 'Writing style') && !this.styleOpen) {
      this.styleOpen = true;
      this.redraw();
    }
    const row = Array.from(host.querySelectorAll<HTMLElement>('.setting-item')).find(
      (el) => rowName(el) === name,
    );
    if (!row) return;
    openFoldsAround(row, host, () => this.openConnection());
    // An instant jump: smooth scrolling does not run in a settings window without focus; the flash shows where it landed.
    row.scrollIntoView({ block: 'center' });
    row.removeClass('vs-setting-flash');
    void row.offsetWidth;
    row.addClass('vs-setting-flash');
    window.setTimeout(() => row.removeClass('vs-setting-flash'), 1800);
  }

  // --- What notes say ---

  private writingStyle(parent: HTMLElement) {
    const { conf } = this;
    const name = tr('写作风格', 'Writing style');
    const { status, text } = editableState(conf, 'noteStyle');
    const setting = this.row(
      parent,
      name,
      tr(
        '告诉模型你想要的笔记写法：用哪些 callout、要不要页边批注、引语怎么放。优先于默认写法，轻量档和后端都用。留空就用默认写法。',
        'How you want notes written: which callouts, margin notes, how quotes look. It is followed over the default way, by the light tier and the backend alike. Leave empty for the default.',
      ),
    );
    // 收起时只写一行现状，提示词全文点“编辑”才展开
    if (!this.styleOpen) {
      const firstLine = text.split('\n').find((l) => l.trim()) ?? '';
      let state = tr('没填，按默认写法', 'Empty: notes follow the default way');
      if (status === 'own')
        state = firstLine.length > 48 ? `${firstLine.slice(0, 48)}…` : firstLine;
      if (conf.noteStylePreset === 'ithaca')
        state = {
          default: tr('Ithaca 手账预设', 'Ithaca notebook preset'),
          updated: tr(
            'Ithaca 手账预设，你改过，预设也有新版',
            'Ithaca notebook preset, edited; the preset has a newer version',
          ),
          edited: tr('Ithaca 手账预设，你改过', 'Ithaca notebook preset, edited'),
        }[status === 'default' || status === 'updated' ? status : 'edited'];
      setting.setDesc(state);
    }
    // Folded, the buttons sit on the name's line; open, the box takes the full width below.
    setting.settingEl.toggleClass('is-collapsed', !this.styleOpen);
    setting.settingEl.toggleClass('vs-setting-stacked', this.styleOpen);
    setting.addTextArea((area) => {
      area.setPlaceholder(
        tr(
          '例如：例子放进 > [!example]，引语放进 > [!quote]。',
          'For example: examples in > [!example], quotes in > [!quote].',
        ),
      );
      area.inputEl.rows = 5;
      area.inputEl.addClass('vs-properties-input');
      this.editable(setting, area, 'noteStyle', name, tr('预设', 'preset'));
    });
    if (conf.noteStylePreset !== 'ithaca') {
      setting.addButton((button) =>
        button
          .setButtonText(tr('用 Ithaca 整本手账', 'Use Ithaca notebook'))
          .setTooltip(
            tr(
              '填入给 Ithaca 主题写的风格：黑纸结论、胶带例子、页边批注、原话小票、相片。会替换框里现有的内容；以后插件更新这套风格时，没改过的部分跟着更新。',
              'Fill in the style written for the Ithaca theme: black-paper conclusion, taped examples, margin notes, quote receipts, photos. Replaces what is in the box; when a later version improves the style, you get it unless you edited it.',
            ),
          )
          .onClick(async () => {
            const replace =
              status !== 'own' ||
              (await this.plugin.confirm(
                tr('换成 Ithaca 整本手账？', 'Use Ithaca notebook?'),
                tr(
                  '框里现在的写作风格会被替换。',
                  'The writing style in the box will be replaced.',
                ),
              ));
            if (!replace) return;
            useIthacaPreset(this.conf);
            this.conf.notebookStyle = true;
            this.plugin.applyNotebookStyle();
            await this.plugin.editablePromptsChanged();
            this.redraw();
          }),
      );
    }
    // Edit / Done goes last, after Compare, Reset and the preset button.
    setting.addButton((button) =>
      button.setButtonText(this.styleOpen ? tr('收起', 'Done') : tr('编辑', 'Edit')).onClick(() => {
        this.styleOpen = !this.styleOpen;
        this.redraw();
      }),
    );
  }

  /**
   * A text that ships with a default (`word`: preset or default): its field, a label once the
   * reader edited it or the default changed since, and the buttons to compare and reset.
   */
  private editable(
    setting: Setting,
    field: TextComponent | TextAreaComponent,
    key: EditableKey,
    name: string,
    word: string,
  ) {
    const { status, text } = editableState(this.conf, key);
    field.setValue(text).onChange(async (value) => {
      saveEditable(this.conf, key, key === 'noteStyle' ? value : value.trim());
      await this.plugin.editablePromptsChanged();
    });
    // The label follows the text once typing stops, without taking the cursor away mid-word.
    field.inputEl.addEventListener('blur', () => {
      if (editableState(this.conf, key).status !== status) this.redraw();
    });
    if (status === 'default' || status === 'own') return;
    const updated = status === 'updated';
    setting.nameEl.createSpan({
      cls: `vs-prompt-status${updated ? ' is-updated' : ''}`,
      text: updated ? tr(`${word}已更新`, `New ${word}`) : tr('已修改', 'Edited'),
    });
    setting.addButton((button) => {
      button
        .setButtonText(updated ? tr('对比', 'Compare') : tr(`对比${word}`, `Compare with ${word}`))
        .onClick(() =>
          new PromptCompareModal(this.app, this.plugin, key, name, () => this.redraw()).open(),
        );
      if (updated) button.setCta();
    });
    setting.addExtraButton((button) =>
      button
        .setIcon('rotate-ccw')
        .setTooltip(tr(`恢复${word}`, `Reset to ${word}`))
        .onClick(async () => {
          const ok = await this.plugin.confirm(
            tr(`把「${name}」换回当前${word}？`, `Reset "${name}" to the current ${word}?`),
            tr('你改过的文本会被替换。', 'Your text will be replaced.'),
          );
          if (!ok) return;
          resetEditable(this.conf, key);
          await this.plugin.editablePromptsChanged();
          this.redraw();
        }),
    );
  }

  private processing(parent: HTMLElement) {
    const { conf, plugin } = this;
    this.choice(
      parent,
      tr('默认语言', 'Default language'),
      languages(),
      conf.defaultLanguage,
      (value) => (this.conf.defaultLanguage = value),
    );
    this.choice(
      parent,
      tr('默认理解深度', 'Default depth'),
      { quick: tr('极速', 'Quick'), evidence: tr('证据', 'Evidence') },
      conf.defaultProcessingDepth,
      (value) => {
        this.conf.defaultProcessingDepth = value;
        plugin.api.setAnalysisDefaults({ processingDepth: value });
      },
      tr(
        '极速只读字幕；证据模式保留时间轴，笔记里的要点能跳回原话。',
        'Quick reads subtitles only; evidence keeps the timeline so key points link back to the quote.',
      ),
    );
    this.choice(
      parent,
      tr('默认内容类型', 'Default content type'),
      {
        auto: tr('自动识别', 'Automatic'),
        course: tr('课程', 'Course'),
        interview: tr('访谈', 'Interview'),
        tutorial: tr('教程', 'Tutorial'),
        news: tr('新闻', 'News'),
        meeting: tr('会议', 'Meeting'),
        review: tr('评测', 'Review'),
        general: tr('通用', 'General'),
      },
      conf.defaultContentType,
      (contentType) => {
        const autoRoute = contentType === 'auto';
        this.conf.defaultContentType = contentType;
        this.conf.autoRouteContent = autoRoute;
        plugin.api.setAnalysisDefaults({ contentType, autoRoute });
      },
    );
    this.readScreen(parent);
    this.toggle(
      parent,
      tr('观看价值判断', 'Worth watching?'),
      conf.attentionAssessmentEnabled,
      (value) => {
        this.conf.attentionAssessmentEnabled = value;
        plugin.api.setAnalysisDefaults({ attentionAssessment: value });
      },
      tr(
        '输出值得观看、建议略读或可以跳过，并给出高价值片段。',
        'Say whether a video is worth watching, worth skimming or skippable, with its best segments.',
      ),
    );
    this.toggle(
      parent,
      tr('生成学习练习', 'Generate learning exercises'),
      conf.generateLearningArtifacts,
      (value) => {
        this.conf.generateLearningArtifacts = value;
        plugin.api.setAnalysisDefaults({ generateLearning: value });
        selfTest.toggle(value);
      },
      tr(
        '随结果生成闪卡、自测题和费曼解释题；默认关闭以节省处理成本。',
        'Add flashcards, quiz questions and Feynman prompts to the result; off by default to save cost.',
      ),
    );
    // Only under learning on; off by default, so a note keeps the cards it had before.
    const selfTest = this.toggle(
      parent,
      tr('同时出三道简答题', 'Also three short-answer questions'),
      conf.learningSelfTestQuestions,
      (value) => (this.conf.learningSelfTestQuestions = value),
      tr(
        '轻量档：每道题指向回答它的那一句，复习时先看答案再自己判对错。',
        'Light tier: each points to the line that answers it; in review you see the answer, then mark yourself.',
      ),
    ).settingEl;
    selfTest.addClass('vs-setting-sub');
    selfTest.toggle(conf.generateLearningArtifacts);
  }

  /** The rows about reading the screen, shown by showScreenRows where something can do it. */
  private screenRows: HTMLElement[] = [];

  /**
   * Shown only where agy or Codex and a backend on this computer can run it, or once it is on.
   * Built in place and hidden, so the rows stay inside their group while the check runs.
   */
  private readScreen(parent: HTMLElement) {
    const { conf } = this;
    const engineNotes = {
      agy: tr(
        '画面发给 Google Gemini，用你自己的 Gemini 额度，9 分钟的视频不到 1 分钟看完。',
        'The picture goes to Google Gemini on your own quota; a 9-minute video is watched in under a minute.',
      ),
      codex: tr(
        '画面发给 OpenAI，用你自己的 Codex 额度。看得更细，界面上的数字和设置挑得更多；9 分钟的视频要看约 3 分钟。',
        'The picture goes to OpenAI on your own Codex quota. It notices more, such as numbers and settings on screen; a 9-minute video takes about 3 minutes to watch.',
      ),
      'agy-codex': tr(
        '先用 agy；它看不了时，再把画面发给 OpenAI，用你自己的 Codex 额度。',
        'agy goes first; when it fails, the picture goes to OpenAI on your own Codex quota.',
      ),
    };
    const show = () => {
      const mode = this.conf.visualReader;
      const engineNote = engineNotes[visualEngine(this.conf.visualEngine)];
      // While it is off, either program is reason enough to offer it.
      void this.plugin.visualReader.missing(mode === 'off').then((missing) => {
        const state = visualSettingState(mode, missing);
        if (state === 'hide') return;
        reader.setDesc(
          state === 'warn'
            ? tr(
                `这台电脑现在读不了画面：${missing ?? ''}。开着的话，每个视频会先试一次再只用文稿写。`,
                `This computer can't read the screen now: ${missing ?? ''}. While it is on, each video tries once, then is written from the speech only.`,
              )
            : tr(
                '先看一遍 720p 画面，再把讲的话和画面一起写成笔记；代码、界面、幻灯片上的字连同截图放在对应的那段旁边。',
                'The 720p picture is watched first, and the note is written from the speech and the screen together; code, screens and slide text sit next to the part they belong to, with frames.',
              ),
        );
        engine.setDesc(engineNote);
        for (const row of this.screenRows) row.show();
      });
    };
    const reader = this.choice(
      parent,
      tr('读画面', 'Read the screen'),
      {
        off: tr('关', 'Off'),
        lessons: tr('教程和课程', 'Tutorials and courses'),
        always: tr('每个视频', 'Every video'),
      },
      conf.visualReader,
      (value) => {
        this.conf.visualReader = value;
        show();
      },
    );
    const engine = this.choice(
      parent,
      tr('用什么看画面', 'Read the screen with'),
      {
        agy: tr('agy（Gemini）', 'agy (Gemini)'),
        codex: tr('Codex（Astra）', 'Codex (Astra)'),
        'agy-codex': tr('agy，失败时改用 Codex', 'agy, then Codex if it fails'),
      },
      visualEngine(conf.visualEngine),
      (value) => {
        this.conf.visualEngine = value;
        show();
      },
    );
    this.screenRows = [reader.settingEl, engine.settingEl];
    for (const row of this.screenRows) row.hide();
    show();
  }

  private noteText(parent: HTMLElement) {
    this.row(
      parent,
      tr('默认属性', 'Default properties'),
      tr(
        '处理成功时补进笔记，一行一个“名称: 值”。笔记里已有的值不覆盖；tags 和 aliases 会合并，多个值用逗号隔开。值里可以用 {{title}} {{tldr}} {{summary}}。',
        'Added to a note when it is processed, one "name: value" per line. Values the note already has are kept; tags and aliases are merged, with several values separated by commas. Values can use {{title}} {{tldr}} {{summary}}.',
      ),
    )
      .setClass('vs-setting-stacked')
      .addTextArea((area) => {
        area
          .setPlaceholder('learning_status: raw\ntags: type/video')
          .setValue(this.conf.defaultNoteProperties ?? '')
          .onChange(async (value) => {
            this.conf.defaultNoteProperties = value;
            await this.plugin.saveSettings();
          });
        area.inputEl.rows = 3;
        area.inputEl.addClass('vs-properties-input');
      });
    this.text(
      parent,
      tr('文章的标签', 'Article tags'),
      'type/article',
      this.conf.articleTags ?? '',
      (value) => (this.conf.articleTags = value),
      tr(
        '粘贴的文章或文稿（没有视频链接）用这里的标签，代替默认属性里的 tags。多个用逗号隔开，留空就不加。',
        'Pasted articles and transcripts (no video link) get these tags instead of the tags in the default properties. Separate several with commas; leave empty for none.',
      ),
    );
    const name = tr('文稿引用格式', 'Transcript quote format');
    const quote = this.row(
      parent,
      name,
      tr(
        '在阅读器里右键一段文稿“复制引用”“插入到笔记”或把它拖进笔记时使用。可用 {{text}} {{time}} {{link}} {{url}} {{speaker}} {{title}} {{note}}，\\n 表示换行。',
        'Used when you right-click a transcript line in Reader to copy a quote or insert it into a note, or drag it into a note. Available: {{text}} {{time}} {{link}} {{url}} {{speaker}} {{title}} {{note}}; \\n is a line break.',
      ),
    );
    quote.addText((field) => {
      field.setPlaceholder(DEFAULT_QUOTE_TEMPLATE);
      this.editable(quote, field, 'readerQuoteTemplate', name, tr('默认', 'default'));
    });
  }

  // --- Where notes go and how they open ---

  private places(parent: HTMLElement) {
    const { conf, plugin } = this;
    this.text(
      parent,
      tr('输出文件夹', 'Output folder'),
      tr('例如: Videos/2024', 'For example Videos/2024'),
      conf.outputFolder,
      (value, field) => {
        try {
          this.conf.outputFolder = normalizeVideoSummaryBaseFolder(value);
        } catch {
          field.setValue(this.conf.outputFolder);
          notify(
            '输出文件夹必须是库内的安全相对路径，不能包含 . 或 ..。',
            'The output folder must be a safe path inside the vault, without . or ..',
            6000,
          );
        }
      },
      tr(
        '新建视频笔记在库内的相对路径；不允许 .、.. 或绝对路径。',
        'Folder for new video notes, relative to the vault; ., .. and absolute paths are not allowed.',
      ),
    );
    this.toggle(
      parent,
      tr('自动保存', 'Save automatically'),
      conf.autoSave,
      (value) => (this.conf.autoSave = value),
    );
    this.toggle(
      parent,
      tr('处理后自动重命名', 'Rename after processing'),
      conf.autoRenameEnabled,
      (value) => (this.conf.autoRenameEnabled = value),
    );
    this.choice(
      parent,
      tr('重命名冲突策略', 'Name clash'),
      {
        'append-number': tr('追加编号', 'Add a number'),
        'append-date': tr('追加日期', 'Add the date'),
        skip: tr('跳过', 'Skip'),
      },
      conf.renameConflictStrategy,
      (value) => (this.conf.renameConflictStrategy = value),
    );
    this.toggle(
      parent,
      tr('视频笔记用阅读视图打开', 'Open video notes in reading view'),
      conf.readingViewForVideoNotes !== false,
      (value) => (this.conf.readingViewForVideoNotes = value),
      tr(
        '处理好的视频笔记打开时直接显示排好的样子；要改字时再切到编辑。',
        'A finished video note opens as it reads; switch to editing when you want to change it.',
      ),
    );
    this.toggle(
      parent,
      tr('时间戳在 Obsidian 里播放', 'Play timestamps in Obsidian'),
      conf.playTimestampsInObsidian !== false,
      (value) => (this.conf.playTimestampsInObsidian = value),
      tr(
        '点视频笔记里的时间，在旁边的陪读播放器里跳到那一秒；按住 Cmd/Ctrl 点仍用浏览器打开。',
        'Clicking a time in a video note plays that second in the read-along beside it; Cmd/Ctrl-click still opens the browser.',
      ),
    );
    const frames = this.choice(
      parent,
      tr('笔记里的画面', 'Frames in the note'),
      {
        row: tr('收成一行，点开再看', 'One line; opens on a click'),
        film: tr('胶片格，点开再看', 'Film frames; open on a click'),
        open: tr('直接展开', 'Open'),
      },
      screenBlockMode(conf.screenBlocks),
      (value) => {
        this.conf.screenBlocks = value;
        plugin.applyScreenBlockStyle();
        // Cards already on screen were folded or opened when drawn; draw them again in the new layout.
        for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
          if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
        }
      },
    ).settingEl;
    frames.hide();
    this.screenRows.push(frames);
    this.toggle(
      parent,
      tr('只保留指向已有笔记的双链', 'Keep only links to existing notes'),
      conf.unlinkMissingNotes ?? false,
      (value) => (this.conf.unlinkMissingNotes = value),
      tr(
        '笔记里的 [[双链]] 指向库里没有的笔记时，改成纯文字。',
        'A [[link]] in the note that points to a note your vault does not have becomes plain text.',
      ),
    );
  }

  /** Sites to sign in to once, in Obsidian's web viewer; its sign-ins are the side player's too. */
  private signIns(parent: HTMLElement) {
    const visit = (site: SignInSite) =>
      fire(async () => {
        if (await openInWebViewer(this.app, site.url)) {
          (this.app as unknown as { setting: { close(): void } }).setting.close();
          return;
        }
        notify(
          '请先在 Obsidian 设置的“核心插件”里打开“网页浏览器”。',
          'Turn on Web viewer under Core plugins in the Obsidian settings first.',
          6000,
        );
      });
    for (const site of PLAYER_SITES) {
      const row = this.row(
        parent,
        site.name,
        tr(
          '登录一次，侧栏播放器就用你的账号放，看过的进你的观看记录。',
          'Sign in once: the side player then plays with your account, and what you watch is in your history.',
        ),
      );
      row.addButton((button) => {
        button.setButtonText(tr('登录', 'Sign in')).onClick(visit(site));
        void isSignedIn(this.app, site)
          .catch(() => undefined)
          .then((signedIn) => {
            if (!signedIn) return;
            row.nameEl.createSpan({ cls: 'vs-signed-in', text: tr('已登录', 'Signed in') });
            button.setButtonText(tr('打开', 'Open'));
          });
      });
    }
    for (const url of this.conf.signInSites) {
      this.row(parent, new URL(url).host)
        .addExtraButton((button) =>
          button
            .setIcon('x')
            .setTooltip(
              tr('从这里移除（不会退出登录）', 'Remove from this list (you stay signed in)'),
            )
            .onClick(async () => {
              this.conf.signInSites = this.conf.signInSites.filter((other) => other !== url);
              await this.save(() => this.redraw());
            }),
        )
        .addButton((button) =>
          button.setButtonText(tr('打开', 'Open')).onClick(visit({ name: url, url })),
        );
    }
    let typed = '';
    const add = async () => {
      const url = siteAddress(typed);
      if (!url) {
        notify('请填一个网址，例如 x.com。', 'Enter an address, for example x.com.');
        return;
      }
      if (this.conf.signInSites.includes(url)) return;
      this.conf.signInSites = [...this.conf.signInSites, url];
      await this.save(() => this.redraw());
    };
    this.row(parent, tr('添加别的网站', 'Add another site'))
      .addText((field) => {
        field.setPlaceholder('x.com').onChange((value) => (typed = value));
        field.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.isComposing) void add();
        });
      })
      .addButton((button) => button.setButtonText(tr('添加', 'Add')).onClick(add));
  }

  private ithaca(parent: HTMLElement) {
    const { conf } = this;
    this.toggle(
      parent,
      tr('Ithaca 手账外观', 'Ithaca notebook look'),
      conf.notebookStyle === true,
      (value) => {
        this.conf.notebookStyle = value;
        this.plugin.applyNotebookStyle();
      },
      tr(
        '视频笔记用胶片页眉、相片墙、邮戳、便利贴和红色时间戳；只改视频笔记。配 Ithaca 主题时字体和纸色最完整。',
        'Video notes get a film header, a photo wall, postmarks, pinned notes and red timestamps; other notes are untouched. With the Ithaca theme the fonts and paper are complete.',
      ),
    );
    this.toggle(
      parent,
      tr('主题标记', 'Theme marks'),
      conf.themeMarks ?? false,
      (value) => (this.conf.themeMarks = value),
      tr(
        '给认识这些类的主题用：一句话结论放成副题（ih-sub），圈出第一个 ==重点==（ih-circ），status 为 ✅ 的笔记盖印章（ih-stamp-done）。页面上已有的副题、圈和印章保留不动。插件本身不带这些样式。',
        'For themes that style these classes: the one-line takeaway as a subtitle (ih-sub), a circle around the first ==highlight== (ih-circ), and a stamp on notes whose status is ✅ (ih-stamp-done). A subtitle, circle or stamp already on the page is kept. The plugin ships no style for them.',
      ),
    );
    this.toggle(
      parent,
      tr('数字用衬线', 'Serif numbers'),
      conf.serifNumbers !== false,
      (value) => {
        this.conf.serifNumbers = value;
        for (const leaf of this.app.workspace.getLeavesOfType('video-summary-view'))
          (leaf.view as { applySignature?: () => void }).applySignature?.();
      },
      tr(
        '侧栏笔记库的总数用 Didot 斜体，和其他插件的签名数字一致。',
        'The library count in the side panel in Didot italic, like the other plugins.',
      ),
    );
    this.text(
      parent,
      tr('笔记样式类', 'Note CSS class'),
      tr('例如 video-note', 'For example video-note'),
      conf.noteCssClass ?? '',
      (value) => (this.conf.noteCssClass = value),
      tr(
        '写进每篇视频笔记的 cssclasses，让库里的 CSS 片段给它换样子；插件本身不带这个样式。留空就不加。',
        "Added to each video note's cssclasses so a CSS snippet in your vault can style it; the plugin ships no style for it. Leave empty to add none.",
      ),
    );
  }

  // --- Advanced ---

  private files(parent: HTMLElement) {
    this.slider(
      parent,
      tr('批量处理并发数', 'Batch parallelism'),
      [1, 10, 1],
      this.conf.batchConcurrency,
      (value) => (this.conf.batchConcurrency = value),
    );
    this.text(
      parent,
      tr('成功状态值', 'Success status'),
      tr('例如 success', 'For example success'),
      this.conf.successStatusValue ?? 'success',
      (value) => {
        const normalized = normalizeSuccessStatusText(value, DEFAULT_SETTINGS.successStatusValue);
        if (normalized !== value) {
          notify(
            '成功状态不能用待处理、处理中、失败或排除的标记，已恢复为 success',
            'The success status cannot be a pending, processing, failed or excluded value; reset to success',
          );
        }
        this.conf.successStatusValue = normalized;
      },
      tr(
        '处理成功后写进 status。插件自己的状态另记在 video_summary_status，所以这里可以填你库里“待整理”的标记，例如 ❌。',
        'Written to status after a note is processed. The plugin keeps its own state in video_summary_status, so this can be your vault\'s "to review" mark, such as ❌.',
      ),
    );
  }

  private limits(parent: HTMLElement) {
    const model = this.conf.aiModel;
    const englishModel =
      model === BACKEND_DEFAULT_MODEL_LABEL ? 'the backend default model' : model;
    this.row(
      parent,
      tr('处理模型', 'Model'),
      tr(
        `由后端 .env 里的 VS_CHAT_MODEL 决定，所有总结步骤共用一个模型。上次检查：${model || '还没检查'}。换模型：插件装的后端在本页顶部的“模型”里改；其他后端改 .env，再运行一次启动脚本。`,
        `Set by VS_CHAT_MODEL in the backend's .env; every summary step uses this one model. Last check: ${englishModel || 'not checked yet'}. To change it: for a backend this plugin installed, use Model at the top of this page; otherwise edit .env and run the start script again.`,
      ),
    );
    this.slider(
      parent,
      tr('请求超时时间', 'Request timeout'),
      [1, 30, 1],
      this.conf.timeoutMinutes,
      (value) => {
        this.conf.timeoutMinutes = value;
        this.plugin.reinitializeApi();
      },
    );
  }

  private quickCommands(parent: HTMLElement) {
    const quick = (
      key: 'quickSummaryOptions' | 'quickTranscriptOptions',
      names: Record<'title' | 'language' | 'timeout', string>,
    ) => {
      const { language, timeoutMinutes } = this.conf[key];
      const box = parent.createDiv({ cls: 'vs-subsection' });
      box.createDiv({ text: names.title, cls: 'vs-subsection-title' });
      this.choice(box, names.language, languages(), language, (value) => {
        this.conf[key].language = value;
      });
      this.slider(box, names.timeout, [1, 30, 1], timeoutMinutes, (value) => {
        this.conf[key].timeoutMinutes = value;
      });
    };
    quick('quickSummaryOptions', {
      title: tr('一键总结配置', 'Quick summary settings'),
      language: tr('总结语言', 'Summary language'),
      timeout: tr('总结超时时间', 'Summary timeout'),
    });
    quick('quickTranscriptOptions', {
      title: tr('一键提取文稿配置', 'Quick transcript settings'),
      language: tr('文稿语言', 'Transcript language'),
      timeout: tr('文稿超时时间', 'Transcript timeout'),
    });
  }

  private extensionBridge(parent: HTMLElement) {
    const { conf, plugin } = this;
    const restart = async () => {
      await plugin.saveSettings();
      await plugin.startExtensionBridge();
      // Listening starts a moment later; redraw once it has.
      window.setTimeout(() => this.redraw(), 200);
    };
    this.row(
      parent,
      tr('后台接收，不切到 Obsidian', 'Receive in the background'),
      {
        listening: tr(
          `正在接收 · 端口 ${conf.extensionBridgePort}`,
          `Receiving · port ${conf.extensionBridgePort}`,
        ),
        'port-in-use': tr('端口被占用，换一个端口再试', 'The port is in use; choose another one'),
        unavailable: tr('这台设备不能接收', 'Not available on this device'),
        off: tr('已关闭', 'Off'),
      }[plugin.bridge?.state ?? 'off'],
    ).addToggle((toggle) =>
      toggle.setValue(conf.extensionBridgeEnabled === true).onChange(async (value) => {
        this.conf.extensionBridgeEnabled = value;
        await restart();
      }),
    );
    if (conf.extensionBridgeEnabled !== true) return;

    const code = bridgePairingCode(conf.extensionBridgePort, conf.extensionBridgeToken);
    const pairing = this.row(
      parent,
      tr('配对码', 'Pairing code'),
      tr(
        '粘贴到扩展的“设置 → Obsidian 配对码”。',
        'Paste it into the extension under Settings → Obsidian pairing code.',
      ),
    );
    // Shown shortened: the secret stays off screen and out of screenshots; Copy takes the whole code.
    pairing.controlEl.createEl('code', {
      text: `${code.slice(0, 16)}…${code.slice(-4)}`,
      cls: 'vs-bridge-code',
    });
    pairing
      .addButton((button) =>
        button.setButtonText(tr('复制', 'Copy')).onClick(async () => {
          await navigator.clipboard.writeText(code);
          notify('已复制配对码', 'Pairing code copied');
        }),
      )
      .addExtraButton((button) =>
        button
          .setIcon('refresh-cw')
          .setTooltip(
            tr('换一个配对码；旧的立即失效', 'New pairing code; the old one stops working'),
          )
          .onClick(async () => {
            this.conf.extensionBridgeToken = newBridgeToken();
            await restart();
          }),
      );
    this.row(parent, tr('端口', 'Port')).addText((text) => {
      text.inputEl.type = 'number';
      text.setValue(String(conf.extensionBridgePort));
      text.inputEl.addEventListener('change', async () => {
        const port = Number(text.getValue());
        if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
        this.conf.extensionBridgePort = port;
        await restart();
      });
    });
  }

  private webhooks(section: HTMLElement) {
    const { plugin } = this;
    const active = () => this.conf.activeWebhookId;
    const choose = this.row(
      section,
      tr('默认 webhook（n8n 或兼容服务）', 'Default webhook (n8n or compatible)'),
    );
    const result = section.createDiv({ cls: 'setup-diagnostic-result' });
    const list = section.createDiv({ cls: 'webhook-profiles-container' });
    let drawOptions = () => {};
    const refresh = () => {
      drawOptions();
      drawProfiles();
    };
    choose.addDropdown((dropdown) => {
      drawOptions = () => {
        dropdown.selectEl.empty();
        for (const { id, name, url } of this.conf.webhookProfiles)
          dropdown.addOption(id, name || url || tr('未命名 Webhook', 'Unnamed webhook'));
        dropdown.setValue(active());
      };
      dropdown.onChange(async (value) => {
        await plugin.setActiveWebhook(value);
        refresh();
      });
    });
    choose.addButton((button) => {
      const idle = tr('测试当前后端', 'Test the current backend');
      button.setButtonText(idle).onClick(
        whileOff(button, async () => {
          button.setButtonText(tr('测试中...', 'Testing...'));
          try {
            const res = await plugin.api.testConnection();
            const label = tr('兼容 n8n 的 webhook', 'n8n-compatible webhook');
            if (res.success)
              notify(
                `${label} 连接成功（${res.durationMs}ms）`,
                `${label} connected (${res.durationMs} ms)`,
                3000,
              );
            else
              notify(
                `${label} 连接失败: ${res.error || '未知错误'}${res.hint ? `\n建议: ${res.hint}` : ''}`,
                `${label} connection failed: ${res.error || 'unknown error'}${res.hint ? `\nSuggestion: ${res.hint}` : ''}`,
                8000,
              );
            this.connectionResult(result, res);
          } catch (error) {
            this.connectionResult(result, {
              success: false,
              error: plugin.formatErrorForNotice(error),
            });
          } finally {
            button.setButtonText(idle);
          }
        }),
      );
    });

    const drawProfile = (profile: WebhookProfile) => {
      const row = list.createDiv({ cls: 'webhook-profile-row' });
      const input = (
        cls: string,
        value: string,
        attr: Record<string, string>,
        type: 'text' | 'password' = 'text',
      ) => row.createEl('input', { type, value, cls, attr });
      const signedChange = async () => {
        if (profile.id === active()) plugin.reinitializeApi(profile.url);
        await plugin.saveSettings();
      };

      const name = input('webhook-name-input', profile.name || '', {
        placeholder: tr('Webhook 名称', 'Webhook name'),
      });
      name.oninput = async () => {
        profile.name = name.value;
        await plugin.saveSettings();
        drawOptions();
      };
      const url = input('webhook-url-input', profile.url || '', {
        placeholder: tr('Webhook 地址', 'Webhook address'),
      });
      // On change, not on every letter: a half-typed address is some other server.
      url.onchange = async () => {
        await plugin.changeWebhookAddress(profile, url.value);
        secret.value = profile.secret;
        drawOptions();
      };
      const header = input(
        'webhook-auth-header-input',
        profile.headerName || DEFAULT_WEBHOOK_AUTH_HEADER,
        {
          placeholder: DEFAULT_WEBHOOK_AUTH_HEADER,
          'aria-label': tr('Webhook 鉴权请求头名称', 'Webhook auth header name'),
          title: tr(
            '附带工作流必填：须与 n8n Header Auth 的 Header 名称一致',
            'Required by the bundled workflow: must match the n8n Header Auth header name',
          ),
        },
      );
      header.oninput = async () => {
        profile.headerName = header.value.trim() || DEFAULT_WEBHOOK_AUTH_HEADER;
        await signedChange();
      };
      const secret = input(
        'webhook-auth-secret-input',
        profile.secret || '',
        {
          placeholder: plugin.webhookSecretMissing(profile)
            ? tr('这台设备还没有 Secret，请填一次', 'Not on this device yet: enter it once')
            : tr('鉴权 Secret（附带工作流必填）', 'Auth secret (required by the bundled workflow)'),
          'aria-label': tr('Webhook 鉴权密钥', 'Webhook auth secret'),
          title: tr(
            '附带工作流必填；只有另行部署的兼容旧端点才可留空（留空时不发送鉴权 Header）',
            'Required by the bundled workflow; only an older compatible endpoint you deployed yourself may leave it empty (then no auth header is sent)',
          ),
          autocomplete: 'off',
          spellcheck: 'false',
        },
        'password',
      );
      secret.oninput = async () => {
        profile.secret = secret.value;
        delete profile.secretServer;
        await signedChange();
      };

      const actions = row.createDiv({ cls: 'webhook-profile-actions' });
      actions.createEl('button', {
        text: profile.id === active() ? tr('默认', 'Default') : tr('设为默认', 'Make default'),
        cls: 'action-btn secondary webhook-default-btn',
      }).onclick = async () => {
        await plugin.setActiveWebhook(profile.id);
        refresh();
      };
      actions.createEl('button', {
        text: tr('删除', 'Delete'),
        cls: 'btn-text-only webhook-delete-btn',
      }).onclick = async () => {
        const rest = this.conf.webhookProfiles.filter((p) => p.id !== profile.id);
        if (!rest.length) {
          notify('至少需要保留一个 webhook', 'Keep at least one webhook');
          return;
        }
        this.conf.webhookProfiles = rest;
        plugin.forgetWebhookSecret(profile);
        if (active() === profile.id) await plugin.setActiveWebhook(rest[0].id, { silent: true });
        else await plugin.saveSettings();
        refresh();
      };
    };
    const drawProfiles = () => {
      list.empty();
      this.conf.webhookProfiles.forEach(drawProfile);
      if (!this.conf.webhookProfiles.length)
        list.createEl('p', {
          text: tr('尚未配置任何 webhook。', 'No webhook configured yet.'),
          cls: DESCRIPTION,
        });
    };
    refresh();

    this.buttonRow(section, tr('添加 webhook', 'Add webhook'))
      .setCta()
      .onClick(async () => {
        this.conf.webhookProfiles.push({
          id: `webhook-${Date.now()}`,
          name: `Webhook ${this.conf.webhookProfiles.length + 1}`,
          url: '',
          headerName: DEFAULT_WEBHOOK_AUTH_HEADER,
          secret: '',
        });
        await plugin.saveSettings();
        refresh();
      });
  }

  private connectionResult(box: HTMLElement, result: ConnectionTestResult) {
    const { durationMs, hint, workflow, warnings, bodySnippet } = result;
    resultBox(
      box,
      result.success,
      result.success
        ? tr('连接诊断通过', 'Connection check passed')
        : tr('连接诊断失败', 'Connection check failed'),
    );
    const add = (tag: 'p' | 'pre', text: string | undefined) => {
      if (text) box.createEl(tag, { text });
    };
    add(
      'p',
      [
        durationMs !== undefined && tr(`耗时 ${durationMs}ms`, `Took ${durationMs}ms`),
        result.status && `HTTP ${result.status}`,
        result.error,
      ]
        .filter(Boolean)
        .join(' | '),
    );
    add('p', hint && tr(`建议: ${hint}`, `Suggestion: ${hint}`));
    if (workflow) {
      const fact = (zh: string, en: string, value: string | undefined) =>
        value && `${tr(zh, en)}: ${value}`;
      add(
        'pre',
        [
          fact('名称', 'Name', workflow.name),
          fact('版本', 'Version', workflow.version),
          fact('类型', 'Variant', workflow.variant),
          fact('Path', 'Path', workflow.webhookPath),
          fact('模型标签', 'Model tags', workflow.models?.join(', ')),
          fact('依赖工具', 'Required tools', workflow.requiredTools?.join(', ')),
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }
    if (warnings?.length) {
      const list = box.createEl('ul', { cls: 'setup-warning-list' });
      for (const text of warnings) list.createEl('li', { text });
    }
    add('pre', bodySnippet);
  }

  /** 首次配置：粘贴连接码 → 检查 → 试运行。每一步出错都写明怎么修。 */
  private setupGuide(parent: HTMLElement) {
    const { plugin } = this;
    const section = this.section(parent, tr('首次配置', 'First-run setup'), 'setup-guide-section');
    section.firstElementChild?.addClass('setup-guide-title-row');
    const dismiss = async (dismissed: boolean) => {
      this.conf.setupGuideDismissed = dismissed;
      await plugin.saveSettings();
      this.redraw();
    };
    if (this.conf.setupGuideDismissed) {
      this.row(
        section,
        tr('首次配置已完成', 'First-run setup done'),
        tr(
          '换了后端、连接出错或想重新检查时，再打开它。',
          'Open it again after changing the backend, when the connection fails, or to check again.',
        ),
      ).addButton((button) =>
        button.setButtonText(tr('重新打开', 'Open again')).onClick(() => dismiss(false)),
      );
      return;
    }

    const intro = section.createEl('p', { cls: DESCRIPTION });
    intro.appendText(tr('还没有后端？看', 'No backend yet? See the '));
    intro.createEl('a', { text: tr('安装教程', 'install guide'), href: SETUP_GUIDE_URL });
    intro.appendText(tr('。', '.'));

    const results = createDiv({ cls: 'setup-check-list' });
    const check = async (deep: boolean) => {
      results.empty();
      results.createDiv({
        text: deep
          ? tr(
              '完整检查中，会调用一次模型和语音转写，约 10–30 秒…',
              'Full check in progress; it calls the model and speech-to-text once, about 10–30 seconds…',
            )
          : tr('检查中…', 'Checking…'),
        cls: 'setup-check-progress',
      });
      const outcome = await plugin.api.checkBackend(deep);
      renderSetupSteps(results, interpretSetupCheck({ ...outcome, deep }));
      const model = reportedChatModel(outcome.report);
      if (!model || model === this.conf.aiModel) return;
      this.conf.aiModel = model;
      plugin.api.setAiModel(model);
      await plugin.saveSettings();
    };

    let codeInput: HTMLInputElement | null = null;
    const applyCode = async (raw: string) => {
      const code = parseConnectionCode(raw, DEFAULT_N8N_WEBHOOK_URL);
      if (!code) {
        notify(
          '这不是连接码。请粘贴启动脚本最后显示的那一整行。',
          'That is not a connection code. Paste the whole last line the start script printed.',
          8000,
        );
        return;
      }
      await plugin.applyConnection(code);
      if (codeInput) codeInput.value = '';
      notify('连接码已保存，正在检查…', 'Connection code saved; checking…');
      await check(false);
    };
    this.row(
      section,
      tr('① 连接码', '① Connection code'),
      tr(
        '启动脚本的最后一行，已复制到剪贴板。连接码相当于口令，不要发给别人。',
        'The last line of the start script, already on your clipboard. It works like a password; keep it to yourself.',
      ),
    )
      .addText((text) => {
        codeInput = text.inputEl;
        codeInput.type = 'password';
        text.setPlaceholder(
          tr('粘贴启动脚本给的连接码', 'Paste the connection code from the start script'),
        );
        codeInput.addEventListener('keydown', (event) => {
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') fire(() => applyCode(text.getValue()))();
        });
      })
      .addButton((button) =>
        button
          .setButtonText(tr('从剪贴板粘贴', 'Paste from clipboard'))
          .setCta()
          .onClick(async () => {
            let clip: string;
            try {
              clip = await navigator.clipboard.readText();
            } catch {
              notify(
                '读不到剪贴板，请手动粘贴到输入框后按回车。',
                'Cannot read the clipboard; paste into the box and press Enter.',
              );
              return;
            }
            await applyCode(clip);
          }),
      );

    this.row(
      section,
      tr('② 检查', '② Check'),
      tr(
        '快速检查只看后端和连接码；完整检查还会确认模型和语音转写的密钥真的能用。',
        'The quick check covers the backend and the connection code; the full check also confirms the model and speech-to-text keys work.',
      ),
    )
      .addButton((button) =>
        button
          .setButtonText(tr('快速检查', 'Quick check'))
          .onClick(whileOff(button, () => check(false))),
      )
      .addButton((button) =>
        button
          .setButtonText(tr('完整检查', 'Full check'))
          .setCta()
          .onClick(whileOff(button, () => check(true))),
      );
    section.appendChild(results);

    const trial = createDiv({ cls: 'setup-diagnostic-result' });
    this.row(
      section,
      tr('③ 试运行', '③ Trial run'),
      tr(
        '用一段内置的短文稿生成一次总结，确认整条流程能跑通。会消耗极少量模型额度。',
        'Summarises a short built-in text to confirm the whole chain works. Uses a tiny amount of model credit.',
      ),
    ).addButton((button) =>
      button.setButtonText(tr('试运行', 'Trial run')).onClick(
        whileOff(button, async () => {
          trial.empty();
          trial.removeClass('is-success', 'is-error');
          trial.createEl('p', { text: tr('正在生成总结…', 'Generating a summary…') });
          const { ok, durationMs, message } = await plugin.api.trialRun(
            setupTrialTranscript(),
            this.conf.defaultLanguage,
          );
          const seconds = (durationMs / 1000).toFixed(1);
          resultBox(
            trial,
            ok,
            ok
              ? tr(`跑通了，用时 ${seconds} 秒`, `It works, ${seconds} s`)
              : tr('没有跑通', 'It did not work'),
          );
          trial.createEl('p', { text: message });
        }),
      ),
    );
    section.appendChild(trial);

    this.bilibiliLogin(section, tr('④ 哔哩哔哩登录（可选）', '④ Bilibili login (optional)'));
    this.pasteCookies(section);
    this.buttonRow(section, tr('完成，收起', 'Done, collapse')).onClick(() => dismiss(true));
  }

  private pasteCookies(section: HTMLElement) {
    const box = section.createEl('details', { cls: 'setup-cookie-paste' });
    box.createEl('summary', {
      text: tr('不方便扫码？粘贴 cookies.txt', 'Cannot scan? Paste a cookies.txt'),
    });
    box.createEl('p', {
      text: tr(
        '也可以用视频总结浏览器扩展的“同步 B 站登录”，或用任意“导出 cookies.txt”扩展在 bilibili.com 导出，把全文粘贴到这里。内容只发给你自己的后端。',
        'You can also use the Video Summary browser extension\'s "Sync Bilibili login", or export bilibili.com with any "export cookies.txt" extension and paste the whole file here. It goes only to your own backend.',
      ),
      cls: DESCRIPTION,
    });
    const text = box.createEl('textarea', {
      cls: 'setup-cookie-text',
      attr: {
        rows: '4',
        placeholder: tr('粘贴 cookies.txt 的全文', 'Paste the whole cookies.txt'),
        spellcheck: 'false',
      },
    });
    const status = box.createEl('p', { cls: DESCRIPTION });
    const save = this.buttonRow(box, tr('保存到后端', 'Save to backend'));
    save.onClick(
      whileOff(save, async () => {
        const result = await this.plugin.api.uploadCookies('bilibili', text.value);
        status.setText(result.message);
        if (result.ok) text.value = '';
      }),
    );
  }

  /** 扫码登录 B 站：登录 cookie 直接交给自己的后端，插件不保存。 */
  private bilibiliLogin(section: HTMLElement, title: string) {
    const { plugin } = this;
    const panel = createDiv({ cls: 'setup-qr' });
    const status = createEl('p', { cls: DESCRIPTION });
    this.stopLogin();
    const finish = (zh: string, en: string) => {
      this.stopLogin();
      panel.empty();
      status.setText(tr(zh, en));
    };
    const expired = () =>
      finish(
        '二维码过期了，再点一次“扫码登录”。',
        'The QR code expired; press "Scan to log in" again.',
      );
    const ask = async (ticket: QrLoginTicket, run: number) => {
      const result = await pollQrLogin(ticket.key);
      // Left or begun again meanwhile: only a login confirmed on the phone still counts.
      if (run !== this.loginRun && result.state !== 'done') return;
      if (result.state === 'scanned')
        status.setText(tr('已扫码，请在手机上点确认。', 'Scanned; confirm on your phone.'));
      if (result.state === 'expired') expired();
      if (result.state === 'error')
        finish(`登录没有完成：${result.message}`, `Login not completed: ${result.message}`);
      if (result.state !== 'done') return;
      finish('已登录，正在交给后端…', 'Logged in; handing it to the backend…');
      const saved = await plugin.api.uploadCookies('bilibili', result.cookies);
      status.setText(
        saved.ok
          ? tr(
              `B 站登录已交给后端。${saved.message}`,
              `Bilibili login handed to the backend. ${saved.message}`,
            )
          : saved.message,
      );
    };
    this.row(
      section,
      title,
      tr(
        '用哔哩哔哩手机客户端扫码登录后，能拿到它的字幕和 AI 字幕，不用再转写。登录信息只交给你自己的后端，插件不保存。',
        'Scan with the Bilibili phone app to log in; the backend can then use Bilibili subtitles and AI subtitles instead of transcribing. The login goes only to your own backend; the plugin does not keep it.',
      ),
    ).addButton((button) =>
      button.setButtonText(tr('扫码登录', 'Scan to log in')).onClick(async () => {
        finish('正在向哔哩哔哩要二维码…', 'Asking Bilibili for a QR code…');
        const asked = this.loginRun;
        let ticket: QrLoginTicket;
        try {
          ticket = await startQrLogin();
        } catch (error) {
          const reason = plugin.formatErrorForNotice(error);
          status.setText(tr(`拿不到二维码：${reason}`, `Could not get a QR code: ${reason}`));
          return;
        }
        if (asked !== this.loginRun) return;
        drawQrCode(panel, ticket.url);
        status.setText(
          tr(
            '用哔哩哔哩手机客户端扫一扫，并在手机上确认登录。',
            'Scan with the Bilibili phone app and confirm the login on your phone.',
          ),
        );
        const started = Date.now();
        let busy = false;
        this.stopLogin();
        const run = this.loginRun;
        this.loginTimer = window.setInterval(() => {
          if (busy) return;
          if (Date.now() - started > 180_000) {
            expired();
            return;
          }
          busy = true;
          fire(() => ask(ticket, run).finally(() => (busy = false)))();
        }, 2000);
        plugin.register(this.stopLogin);
      }),
    );
    section.appendChild(panel);
    section.appendChild(status);
  }

  /**
   * Cookies 管理：定位后端文件夹的 cookies 目录，一键打开 + 检测各平台 cookies 文件状态。
   * 解决 Bilibili HTTP 412 / 抖音小红书下载失败时"cookies 到底放没放、过没过期"的排查痛点。
   */
  private cookies(section: HTMLElement) {
    section.createEl('p', {
      text: tr(
        '受限平台（哔哩哔哩、抖音、抖音国际版、小红书）经常需要浏览器导出的 cookies。目录是后端文件夹里的 cookies；文件名如 bilibili_cookies.txt。',
        'Restricted platforms (Bilibili, Douyin, TikTok, Xiaohongshu) often need cookies exported from your browser. They go in the cookies folder inside the backend folder, named like bilibili_cookies.txt.',
      ),
      cls: DESCRIPTION,
    });
    const result = section.createDiv({ cls: 'setup-diagnostic-result' });
    this.text(
      section,
      tr('后端文件夹', 'Backend folder'),
      '/path/to/video-summary-backend',
      this.conf.backendDirPath || '',
      (value) => (this.conf.backendDirPath = value),
      tr(
        '有 compose.yaml 的那个文件夹。“启动后端”找不到现成的容器时，在这里运行 docker compose up。',
        'The folder with compose.yaml. When Start backend finds no existing container, it runs docker compose up here.',
      ),
    );
    this.text(
      section,
      tr('后端镜像', 'Backend image'),
      `ghcr.io/rexxall/video-summary-backend:${this.plugin.manifest.version}`,
      this.conf.backendImage || '',
      (value) => (this.conf.backendImage = value),
      tr(
        '留空用官方镜像。下载不动时可以填镜像站上的同一个镜像，下次安装或更新时生效。',
        'Leave empty for the official image. When the download does not work, enter the same image on a mirror; it applies at the next install or update.',
      ),
    );
    this.text(
      section,
      tr('Cookies 目录', 'Cookies folder'),
      '/path/to/video-summary-backend/cookies',
      this.conf.cookiesDirPath || '',
      (value) => (this.conf.cookiesDirPath = value),
    )
      .addButton((button) =>
        button.setButtonText(tr('打开目录', 'Open folder')).onClick(() => {
          const dir = (this.conf.cookiesDirPath || '').trim();
          if (!dir) {
            notify('请先填写 cookies 目录路径', 'Fill in the cookies folder first');
            return;
          }
          try {
            if (openPathInSystem(dir)) return;
            notify(
              '当前环境不支持打开系统目录（仅桌面端可用）',
              'Opening system folders is not available here (desktop only)',
            );
          } catch (error) {
            const { message } = error as Error;
            notify(`打开目录失败: ${message}`, `Could not open the folder: ${message}`);
          }
        }),
      )
      .addButton((button) =>
        button
          .setButtonText(tr('检测 cookies', 'Check cookies'))
          .setCta()
          .onClick(() => this.checkCookies(result)),
      );
  }

  /** 扫描 cookies 目录，列出 *_cookies.txt 的存在性与新鲜度 */
  private checkCookies(box: HTMLElement) {
    const say = (text: string) => box.createEl('p', { text });
    const fail = (text: string, title?: string) => {
      resultBox(box, false, title);
      say(text);
    };
    const dir = (this.conf.cookiesDirPath || '').trim();
    if (!dir) return fail(tr('请先填写 cookies 目录路径。', 'Fill in the cookies folder first.'));

    let fs: DesktopFs | undefined;
    let path: DesktopPath | undefined;
    try {
      fs = desktopRequire('fs') as DesktopFs | undefined;
      path = desktopRequire('path') as DesktopPath | undefined;
    } catch {
      // Told below.
    }
    if (!fs || !path)
      return fail(
        tr(
          '当前环境不支持文件系统访问（仅桌面端可用）。',
          'File system access is not available here (desktop only).',
        ),
      );

    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
        return fail(
          tr(`找不到目录: ${dir}`, `Folder not found: ${dir}`),
          tr('目录不存在', 'Folder not found'),
        );
      const files = fs.readdirSync(dir).filter((name) => /(^|_)cookies\.txt$/i.test(name));
      if (!files.length)
        return fail(
          tr(
            `目录里没有 *_cookies.txt。Bilibili 需要 bilibili_cookies.txt；用浏览器扩展（如 Get cookies.txt LOCALLY）导出后放进来即可。`,
            `No *_cookies.txt in the folder. Bilibili needs bilibili_cookies.txt; export it with a browser extension (such as Get cookies.txt LOCALLY) and put it here.`,
          ),
          tr('没有找到任何 cookies 文件', 'No cookies files found'),
        );

      resultBox(
        box,
        true,
        tr(`找到 ${files.length} 个 cookies 文件`, `Found ${files.length} cookies files`),
      );
      const STALE_DAYS = 30;
      const list = box.createEl('ul', { cls: 'setup-warning-list' });
      let anyStale = false;
      for (const name of files) {
        let text = tr(`${name} — 无法读取文件信息`, `${name} — cannot read file info`);
        try {
          const { mtimeMs, size } = fs.statSync(path.join(dir, name));
          const days = Math.floor((Date.now() - mtimeMs) / 86_400_000);
          const kb = Math.max(1, Math.round(size / 1024));
          const stale = days > STALE_DAYS;
          anyStale ||= stale;
          text = tr(
            `${stale ? '⚠️ ' : ''}${name} — ${kb}KB，更新于 ${days} 天前${stale ? `（超过 ${STALE_DAYS} 天，可能已失效）` : ''}`,
            `${stale ? '⚠️ ' : ''}${name} — ${kb} KB, updated ${days} days ago${stale ? ` (over ${STALE_DAYS} days, may have expired)` : ''}`,
          );
        } catch {
          // The file is listed without its age.
        }
        list.createEl('li', { text });
      }
      if (!files.some((name) => /^bilibili_/i.test(name)))
        say(
          tr(
            '提示：未发现 bilibili_cookies.txt，哔哩哔哩返回 HTTP 412 时需要它。',
            'Tip: no bilibili_cookies.txt; Bilibili needs it when it returns HTTP 412.',
          ),
        );
      if (anyStale)
        say(
          tr(
            '有文件较旧。平台 cookies 通常几周内失效，下载失败时优先重新导出。',
            'Some files are old. Platform cookies usually expire within weeks; export again if downloads fail.',
          ),
        );
    } catch (error) {
      const { message } = error as Error;
      fail(tr(`检测失败: ${message}`, `Check failed: ${message}`));
    }
  }

  private platforms(section: HTMLElement) {
    const labels = {
      recommended: tr('推荐', 'Recommended'),
      supported: tr('可用', 'Works'),
      limited: tr('受限', 'Limited'),
      local: tr('本地', 'Local'),
    };
    const list = section.createDiv({ cls: 'platform-matrix-list' });
    for (const { platform, requirements, status } of platformCapabilities()) {
      const row = list.createDiv({ cls: `platform-matrix-row is-${status}` });
      row.createEl('strong', { text: platform });
      row.createSpan({ text: requirements, cls: 'platform-matrix-need' });
      row.createSpan({ text: labels[status], cls: 'platform-status-label' });
    }
  }

  private payloadKeys(section: HTMLElement) {
    section.createEl('p', {
      text: tr(
        '只有改过 n8n 工作流的字段名时才需要改。',
        'Change these only if your n8n workflow uses different field names.',
      ),
      cls: DESCRIPTION,
    });
    const keys = this.conf.payloadKeys;
    const names: Record<keyof typeof keys, string> = {
      mode: tr('处理模式键', 'Mode key'),
      language: tr('语言键', 'Language key'),
      ai: tr('模型键', 'Model key'),
      info_only: tr('仅信息标志键', 'Info-only flag key'),
      link: tr('视频链接键', 'Video link key'),
      provided_transcript: tr('手动文稿键', 'Manual transcript key'),
      local_file: tr('本地文件键', 'Local file key'),
    };
    for (const key of Object.keys(names) as (keyof typeof keys)[]) {
      const standard = DEFAULT_SETTINGS.payloadKeys[key];
      this.text(section, names[key], standard, keys[key], (value) => {
        keys[key] = value || standard;
        this.plugin.api.setPayloadKeys(keys);
      });
    }
  }

  private debugging(section: HTMLElement) {
    const { conf, plugin } = this;
    this.toggle(section, tr('调试模式', 'Debug mode'), conf.enableDebugMode, (value) => {
      this.conf.enableDebugMode = value;
      plugin.api.setDebug(value);
    });
    this.toggle(
      section,
      tr('处理前后端自检', 'Check the backend before processing'),
      conf.preflightCheckEnabled !== false,
      (value) => {
        this.conf.preflightCheckEnabled = value;
        // With the check off nothing holds jobs back: a queue held by it goes now.
        // Not while the backend restarts with new settings: that hold ends when it is back.
        return () => {
          const restarting =
            plugin.installer?.restarting || plugin.backend.monitor.snapshot().status === 'starting';
          if (this.conf.preflightCheckEnabled === false && !restarting) plugin.jobs.setHeld(false);
        };
      },
      tr(
        '后端不可达时先提示，另一个后端可用时建议切换。',
        'Warns when the backend is unreachable and suggests the other one if it works.',
      ),
    );
    this.toggle(
      section,
      tr('短链自动展开', 'Expand short links'),
      conf.expandShortLinks !== false,
      (value) => {
        this.conf.expandShortLinks = value;
        plugin.api.setExpandShortLinks(value);
      },
      tr(
        '把 b23.tv、v.douyin.com、xhslink.com 等短链换成最终链接再发送，减少下载失败。',
        'Sends the final link instead of b23.tv, v.douyin.com, xhslink.com and other short links, so fewer downloads fail.',
      ),
    );
    const entries = (count: number) => tr(`${count} 条`, `${count} entries`);
    const kept = conf.historyLimit ?? DEFAULT_SETTINGS.historyLimit;
    const history = this.slider(
      section,
      tr('处理历史上限', 'History limit'),
      [100, 1000, 50],
      kept,
      (value) => {
        this.conf.historyLimit = value;
        history.setDesc(entries(value));
      },
    ).setDesc(entries(kept));
    this.cache(section.createDiv({ cls: 'vs-subsection' }));
  }

  private cache(box: HTMLElement) {
    const { conf, plugin } = this;
    const title = (text: string) => box.createDiv({ text, cls: 'vs-subsection-title' });
    title(tr('缓存配置', 'Cache'));
    renderCacheStatus(this.row(box, tr('缓存状态', 'Cache status')), plugin);
    const enabled = this.toggle(
      box,
      tr('启用缓存', 'Use the cache'),
      conf.enableCache ?? true,
      (value) => {
        this.conf.enableCache = value;
        plugin.api.setCacheEnabled(value);
        if (value) notify('✅ 缓存已启用', '✅ Cache on', 2000);
        else notify('❌ 缓存已禁用', '❌ Cache off', 2000);
      },
      tr(
        '缓存已处理的视频结果，避免重复调用API（节省费用）',
        'Keep processed results to avoid calling the API again (saves money)',
      ),
    );
    enabled.controlEl.addClass('cache-setting-item');
    const days = (count: number) => tr(`${count} 天`, `${count} days`);
    const kept = conf.cacheExpiryDays ?? DEFAULT_SETTINGS.cacheExpiryDays;
    const expiry = this.slider(
      box,
      tr('缓存过期时间', 'Cache expiry'),
      [1, 365, 1],
      kept,
      (value) => {
        this.conf.cacheExpiryDays = value;
        plugin.api.setCacheConfig(1000, value);
        expiry.setDesc(days(value));
      },
    ).setDesc(days(kept));
    expiry.controlEl.addClass('cache-setting-item', 'cache-expiry-slider');
    box.createEl('hr', { cls: 'cache-divider' });
    title(tr('缓存管理', 'Cache management'));
    renderCacheActions(box, plugin);
  }
}
