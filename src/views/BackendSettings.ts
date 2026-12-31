import { SecretComponent, Setting } from 'obsidian';
import type VideoSummaryPlugin from '../main';
import type { SetupStep } from '../core/BackendSetup';
import { SPEECH_DEFAULTS, hasSecretStorage } from '../core/ModelSettings';
import { aiLang } from '../core/AiKit';
import { getProvider } from '../vendor/rex-ai-kit/index';
import { renderAiSettings } from '../vendor/rex-ai-kit/settingsUI';
import { dockerEngineApp, openDockerEngine } from '../utils/desktop';
import { fire } from '../utils/fire';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';
import { backendEverWorked, installUnfinished } from '../core/NoBackendPaths';

/** Draws the Bilibili QR login row. */
type DrawLogin = (parent: HTMLElement) => void;

/** Redraws the Backend group when the model group changes something it depends on (the key). */
let refreshBackendGroup: (() => void) | null = null;

/** Draws now and again whenever `key` changes: redrawing takes the focus out of a field being typed in. */
function drawOnChange(key: () => unknown, draw: () => void) {
  let last = '';
  const redraw = () => {
    last = JSON.stringify(key());
    draw();
  };
  redraw();
  return { redraw, check: () => JSON.stringify(key()) !== last && redraw() };
}

/**
 * The Backend group of the settings page. Before a backend exists it shows only
 * the step to do now and one button; afterwards the model, the keys and three
 * buttons. Returns a function that stops it following the backend's state.
 */
export function renderBackendSettings(
  parent: HTMLElement,
  plugin: VideoSummaryPlugin,
  drawLogin: DrawLogin,
): () => void {
  const { installer, backend } = plugin;
  const root = parent.createDiv({ cls: 'vs-settings-section vs-backend-settings' });
  let disposed = false;
  const group = drawOnChange(
    () => {
      const progress = installer.progress();
      const facts = installer.facts();
      const snapshot = backend.monitor.snapshot();
      return [
        progress.phase,
        progress.message,
        progress.steps?.length ?? -1,
        facts?.docker,
        facts?.container?.id,
        facts?.container?.running,
        facts?.container?.restart,
        facts?.container?.image,
        snapshot.status,
        snapshot.step,
        snapshot.diagnosis?.fault,
        plugin.hasBackend(),
        plugin.ai.hasKey(plugin.settings.ai),
      ];
    },
    () => {
      root.empty();
      drawBackend(root, plugin, drawLogin, () => {
        if (!disposed) group.redraw();
      });
    },
  );
  const check = () => {
    if (!disposed) group.check();
  };
  const offs = [installer.subscribe(check), backend.monitor.subscribe(check)];
  refreshBackendGroup = check;
  if (installer.supported()) void installer.refreshFacts();
  void backend.monitor.check(30_000);
  return () => {
    disposed = true;
    if (refreshBackendGroup === check) refreshBackendGroup = null;
    for (const off of offs) off();
  };
}

/** The plugin runs the packaged backend, so the model and keys chosen here reach it. */
function isManaged(plugin: VideoSummaryPlugin): boolean {
  const facts = plugin.installer.facts();
  // While Docker is off that cannot be seen, so a backend the plugin has already handed settings to still counts.
  return (
    !!facts?.bundled || (!!facts && !facts.container && !!plugin.settings.backendAppliedConfig)
  );
}

/** A remote backend or someone's own n8n keeps its model and keys on its side. */
function isExternal(plugin: VideoSummaryPlugin): boolean {
  return !!plugin.installer.facts() && !isManaged(plugin) && plugin.hasBackend();
}

/**
 * The Model group: summary model and keys, used by both tiers, and the light-tier
 * switch. Shown whatever state the backend is in, so a new person can make a first
 * note with a key alone. Returns a function that stops it following the backend.
 */
export function renderModelSettings(parent: HTMLElement, plugin: VideoSummaryPlugin): () => void {
  const root = parent.createDiv({ cls: 'vs-settings-section vs-model-settings' });
  let stopRows = () => {};
  const group = drawOnChange(
    () => [isManaged(plugin), isExternal(plugin)],
    () => {
      root.empty();
      if (isExternal(plugin)) {
        root.createEl('p', {
          cls: 'setting-item-description vs-backend-external',
          text: tr(
            '你的后端用它自己的模型和密钥（n8n 的凭据或它的 .env）；这里的只给轻量档用。',
            'Your backend uses its own model and keys (its n8n credentials or its .env); the ones here are for the light tier only.',
          ),
        });
      }
      stopRows();
      stopRows = drawModelRows(root, plugin, isManaged(plugin));
      new Setting(root)
        .setName(tr('轻量档', 'Light tier'))
        .setDesc(
          tr(
            'YouTube 有字幕的视频和粘贴的文稿直接交给总结模型，不经过后端，边写边显示。',
            'YouTube videos with captions and pasted transcripts go straight to the summary model, without the backend, and appear as they are written.',
          ),
        )
        .addToggle((toggle) =>
          toggle.setValue(plugin.settings.liteTierEnabled !== false).onChange(async (value) => {
            plugin.settings.liteTierEnabled = value;
            await plugin.saveSettings();
          }),
        );
    },
  );
  const off = plugin.installer.subscribe(group.check);
  return () => {
    stopRows();
    off();
  };
}

function drawBackend(
  root: HTMLElement,
  plugin: VideoSummaryPlugin,
  drawLogin: DrawLogin,
  redraw: () => void,
) {
  const { installer } = plugin;
  if (['terminal', 'configure', 'check', 'trial'].includes(installer.progress().phase)) {
    drawProgress(root, plugin);
    return;
  }
  const facts = installer.facts();
  const unfinished =
    installer.supported() &&
    installUnfinished({
      installerFolder: installer.backendDir(),
      backendDirPath: (plugin.settings.backendDirPath || '').trim(),
      docker: facts?.docker,
      hasContainer: !!facts?.container,
      backendWorked: backendEverWorked(plugin.settings),
      folderOwnedByPlugin: installer.folderOwnedByPlugin(),
      localConnection: plugin.backend.canStart() && installer.connectionIsFolders(),
    });
  if (installer.progress().phase === 'failed') drawFailure(root, plugin);
  if ((!plugin.hasBackend() && installer.supported()) || unfinished)
    drawFirstRun(root, plugin, redraw);
  else drawInstalled(root, plugin, drawLogin);
}

/** One line of progress for install, update and the automatic check that follows. */
function drawProgress(root: HTMLElement, plugin: VideoSummaryPlugin) {
  const { installer } = plugin;
  const { phase, message } = installer.progress();
  const stages = [
    ['terminal', tr('下载', 'Download')],
    ['configure', tr('设置', 'Set up')],
    ['check', tr('检查', 'Check')],
    ['trial', tr('试跑', 'Trial')],
  ];
  const at = stages.findIndex(([stage]) => stage === phase);
  const card = root.createDiv({ cls: 'vs-install' });
  const track = card.createDiv({
    cls: 'vs-install-track',
    attr: { role: 'list', 'aria-label': tr('安装进度', 'Install progress') },
  });
  stages.forEach(([, label], index) => {
    const state = index < at ? 'is-done' : index === at ? 'is-now' : '';
    const item = track.createDiv({
      cls: `vs-install-stage ${state}`.trim(),
      attr: { role: 'listitem' },
    });
    item.createSpan({ cls: 'vs-install-dot' });
    item.createSpan({ text: label });
  });
  card.createDiv({ cls: 'vs-install-message', text: message, attr: { 'aria-live': 'polite' } });

  const row = card.createDiv({ cls: 'vs-install-actions' });
  if (phase !== 'terminal') return;
  addButton(row, tr('重新打开终端', 'Open Terminal again'), () => installer.reopenTerminal());
  addButton(row, tr('取消', 'Cancel'), () => installer.cancel());
}

function addButton(
  row: HTMLElement,
  text: string,
  run: (button: HTMLButtonElement) => unknown,
  label?: string,
) {
  const attr = { type: 'button', ...(label && { 'aria-label': label }) };
  const button = row.createEl('button', { text, attr });
  button.addEventListener(
    'click',
    fire(() => run(button)),
  );
  return button;
}

/** Nothing installed yet: only the step to do now, and one button. */
function drawFirstRun(root: HTMLElement, plugin: VideoSummaryPlugin, redraw: () => void) {
  const { installer } = plugin;
  const facts = installer.facts();
  const setting = new Setting(root);
  if (!facts) {
    setting.setName(tr('正在看这台电脑上有没有 Docker…', 'Looking for Docker on this computer…'));
    return;
  }

  if (facts.docker === 'missing') {
    const desc = createFragment();
    desc.appendText(
      tr(
        '视频在你自己的电脑上处理，需要 Docker。装 ',
        'Videos are processed on your own computer, which needs Docker. Install ',
      ),
    );
    desc.createEl('a', { text: 'OrbStack', href: 'https://orbstack.dev/download' });
    desc.appendText(tr('（Mac，较轻）或 ', ' (Mac, lighter) or '));
    desc.createEl('a', {
      text: 'Docker Desktop',
      href: 'https://www.docker.com/products/docker-desktop/',
    });
    desc.appendText(tr('，打开它，再回到这里。', ', open it, then come back here.'));
    setting
      .setName(tr('先装 Docker', 'Install Docker first'))
      .setDesc(desc)
      .addButton((button) =>
        button
          .setButtonText(tr('装好了', 'Installed'))
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            await installer.refreshFacts();
            redraw();
          }),
      );
    return;
  }

  if (facts.docker === 'stopped') {
    const app = dockerEngineApp();
    setting
      .setName(tr('打开 Docker', 'Open Docker'))
      .setDesc(tr('Docker 已经装了，但没在运行。', 'Docker is installed but not running.'))
      .addButton((button) =>
        button
          .setButtonText(
            app ? tr(`打开 ${app.name}`, `Open ${app.name}`) : tr('重新检查', 'Check again'),
          )
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            button.setButtonText(tr('正在打开…', 'Opening…'));
            if (app) await openDockerEngine();
            for (let i = 0; i < 30; i += 1) {
              if ((await installer.refreshFacts()).docker === 'running') break;
              await new Promise((resolve) => window.setTimeout(resolve, 2000));
            }
            redraw();
          }),
      );
    return;
  }

  // Docker runs: the model and keys are chosen in the Model group above; one button does the rest.
  const ready = plugin.ai.hasKey(plugin.settings.ai);
  setting
    .setName(tr('安装并启动', 'Install and start'))
    .setDesc(
      ready
        ? tr(
            `写好后端文件夹（${installer.backendDir()}），再打开终端，由你按回车下载约 550 MB 的后端镜像。之后的检查和试跑自动完成。`,
            `Writes the backend folder (${installer.backendDir()}), then opens Terminal, where you press Return to download the backend image (about 550 MB). The check and the trial run follow by themselves.`,
          )
        : tr('先在上面选一把总结密钥。', 'Choose a summary key above first.'),
    )
    .addButton((button) =>
      button
        .setButtonText(tr('安装并启动', 'Install and start'))
        .setCta()
        .setDisabled(!ready)
        .onClick(() => void installer.install()),
    );
}

function drawFailure(root: HTMLElement, plugin: VideoSummaryPlugin) {
  const { message, steps } = plugin.installer.progress();
  const box = root.createDiv({ cls: 'vs-install is-failed' });
  box.createDiv({ cls: 'vs-install-message', text: message });
  if (steps?.length) renderSetupSteps(box.createDiv({ cls: 'setup-check-list' }), steps);
}

/** Draws the result list of a backend check. */
export function renderSetupSteps(container: HTMLElement, steps: SetupStep[]) {
  container.empty();
  const icons = { ready: '✓', warning: '!', missing: '✗', pending: '·' };
  for (const { state, label, detail, fix } of steps) {
    const row = container.createDiv({ cls: `setup-check-item is-${state}` });
    row.createSpan({ text: icons[state], cls: 'setup-check-icon' });
    const body = row.createDiv({ cls: 'setup-check-text' });
    body.createEl('strong', { text: label });
    body.createSpan({ text: detail });
    if (fix && state !== 'ready')
      body.createSpan({ text: tr(`怎么办：${fix}`, `What to do: ${fix}`), cls: 'setup-check-fix' });
  }
}

/** The backend exists: status, Bilibili, start at login, three buttons. The model is in its own group. */
function drawInstalled(root: HTMLElement, plugin: VideoSummaryPlugin, drawLogin: DrawLogin) {
  const { installer, backend } = plugin;
  const facts = installer.facts();
  const { status } = backend.monitor.snapshot();
  const { phase, message, steps } = installer.progress();
  const managed = isManaged(plugin);

  if (phase === 'done')
    root
      .createDiv({ cls: 'vs-install is-done' })
      .createDiv({ cls: 'vs-install-message', text: message });

  drawLogin(root);

  if (managed && facts?.container) {
    new Setting(root)
      .setName(tr('开机后自动启动', 'Start with the computer'))
      .setDesc(
        tr(
          'Docker 启动时把后端一起带起来。Docker 自己要设成登录时打开。',
          'Docker brings the backend up when it starts. Docker itself has to open at login.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(installer.autoStart()).onChange(async (value) => {
          if (!(await installer.setAutoStart(value)))
            notify('没改成，Docker 没有接受。', 'Not changed; Docker did not accept it.');
        }),
      );
  }

  const results = root.createDiv({ cls: 'setup-check-list' });
  // After a clean install the one line above says enough; the list appears on Check or on failure.
  if (steps?.length && phase === 'idle') renderSetupSteps(results, steps);

  const buttons = root.createDiv({ cls: 'ap-button-row vs-backend-buttons' });
  addButton(buttons, tr('检查', 'Check'), async (button) => {
    button.disabled = true;
    results.empty();
    results.createDiv({
      cls: 'setup-check-progress',
      text: tr(
        '完整检查中，会调用一次模型和语音转写，约 10–30 秒…',
        'Full check in progress; it calls the model and speech-to-text once, about 10–30 seconds…',
      ),
    });
    renderSetupSteps(results, await installer.check());
    button.disabled = false;
  });

  if (backend.canStart()) {
    const running = status === 'online';
    addButton(
      buttons,
      running ? tr('停止', 'Stop') : tr('启动', 'Start'),
      async (button) => {
        button.disabled = true;
        await (running ? installer.stop() : backend.start());
        await installer.refreshFacts();
      },
      running
        ? tr('停止后端容器，数据保留', 'Stop the backend container; data is kept')
        : tr('打开 Docker 并启动后端容器', 'Open Docker and start the backend container'),
    ).disabled = status === 'starting' || status === 'checking';
  }

  if (managed && installer.supported() && installer.outdated() && installer.folderWritable()) {
    addButton(
      buttons,
      tr('更新后端', 'Update backend'),
      () => installer.update(),
      tr(
        '打开终端，由你按回车下载新版后端',
        'Opens Terminal, where you press Return to download the new backend',
      ),
    ).addClass('mod-cta');
    root.createEl('p', {
      cls: 'setting-item-description vs-backend-update',
      text: tr(
        `后端是 ${facts?.imageVersion || '旧版'}，这版插件配的是 ${plugin.manifest.version}。“更新后端”会打开终端，由你按回车下载。`,
        `The backend is ${facts?.imageVersion || 'an older version'}; this plugin version goes with ${plugin.manifest.version}. Update backend opens Terminal, where you press Return to download it.`,
      ),
    });
  }
}

/**
 * Summary model (the shared rex-ai-kit group: provider, Keychain key with Check, model) and the
 * speech-to-text key. Returns a function that cancels a Check still running.
 */
function drawModelRows(
  root: HTMLElement,
  plugin: VideoSummaryPlugin,
  applyToBackend: boolean,
): () => void {
  const { app, settings } = plugin;
  const changed = async () => {
    await plugin.saveSettings();
    if (applyToBackend) plugin.installer.scheduleApply();
    refreshBackendGroup?.();
  };

  const ui = renderAiSettings(root, {
    app,
    client: plugin.ai,
    slot: settings.ai,
    scene: 'balanced',
    lang: aiLang(),
    heading: false,
    // Claude Code and Codex on this computer: the transcript is text, so they can write notes.
    allowLocalAgents: true,
    onChange: async (slot) => {
      settings.ai = slot;
      settings.modelCache = plugin.ai.cache.toJSON();
      await changed();
      localNote();
    },
  });

  // The backend runs in Docker: it cannot start a program on this computer.
  const note = root.createEl('p', { cls: 'setting-item-description vs-model-local-note' });
  const localNote = () => {
    const local = !!getProvider(settings.ai.provider)?.localAgent;
    note.toggleAttribute('hidden', !(local && applyToBackend));
    note.setText(
      tr(
        '后端在 Docker 里，用不了这台电脑上的程序：后端处理的视频仍用它自己的模型。',
        'The backend runs in Docker and cannot use programs on this computer: videos it processes keep its own model.',
      ),
    );
  };
  localNote();

  if (!hasSecretStorage(app)) return () => ui.destroy();

  const speech = new Setting(root).setName(tr('语音转写密钥', 'Speech-to-text key'));
  const desc = createFragment();
  desc.createEl('a', { text: tr('去哪拿', 'Where to get one'), href: SPEECH_DEFAULTS.keyUrl });
  speech.setDesc(desc);
  speech.addComponent((el) =>
    new SecretComponent(app, el)
      .setValue(settings.speechKeySecret || '')
      .onChange(async (value) => {
        settings.speechKeySecret = (value || '').trim();
        await changed();
      }),
  );
  return () => ui.destroy();
}
