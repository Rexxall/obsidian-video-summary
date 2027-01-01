import { App, Modal } from 'obsidian';
import type VideoSummaryPlugin from '../main';
import { endpointOrigin, endpointPort } from '../core/BackendHealth';
import { locateContainer } from '../core/BackendLauncher';
import { dockerEngineApp, runProgram } from '../utils/desktop';
import { tr } from '../utils/i18n';
import { safeExternalHttpUrl } from '../utils/SafeExternalUrl';
import { faultNextStep, faultReason, statusClass, statusWord } from './backendText';
import { plainButton } from './ui';

interface DockerFacts {
  engine: 'missing' | 'stopped' | 'running';
  container: { name: string; running: boolean } | null;
}

/** The check-up behind the status bar dot: each layer of the backend, and the one next step. */
export class BackendHealthModal extends Modal {
  private static opened = new Set<BackendHealthModal>();
  private off: (() => void) | null = null;
  private docker: DockerFacts | null = null;
  private dockerPending = false;

  constructor(
    app: App,
    private readonly plugin: VideoSummaryPlugin,
  ) {
    super(app);
  }

  /** Closes every open check-up; the plugin calls it when it unloads. */
  static closeAll() {
    [...BackendHealthModal.opened].forEach((modal) => modal.close());
  }

  onOpen() {
    BackendHealthModal.opened.add(this);
    this.modalEl.addClass('vs-health-modal');
    this.setTitle(tr('处理后端', 'Processing backend', '処理バックエンド'));
    this.off = this.plugin.backend.monitor.subscribe((snapshot) => {
      // Docker is asked again whenever a check or a start finishes.
      if (snapshot.status === 'online' || snapshot.status === 'offline') this.loadDocker();
      this.render();
    });
    this.render();
    this.loadDocker();
    void this.plugin.backend.monitor.check(5_000);
  }

  onClose() {
    BackendHealthModal.opened.delete(this);
    this.off?.();
    this.off = null;
    this.contentEl.empty();
  }

  private loadDocker() {
    const { backend } = this.plugin;
    if (!backend.canStart() || this.dockerPending) return;
    this.dockerPending = true;
    void (async () => {
      const info = await runProgram('docker', ['info', '--format', '{{.ServerVersion}}'], {
        timeoutMs: 6000,
      });
      const engine = info.notFound ? 'missing' : info.code === 0 ? 'running' : 'stopped';
      const container =
        engine === 'running'
          ? await locateContainer(runProgram, endpointPort(backend.endpoint()))
          : null;
      this.docker = { engine, container };
      this.dockerPending = false;
      if (this.off) this.render();
    })();
  }

  private render() {
    const { backend } = this.plugin;
    const snapshot = backend.monitor.snapshot();
    const endpoint = backend.endpoint();
    const { diagnosis, status } = snapshot;
    const canStart = backend.canStart();
    const el = this.contentEl;
    el.empty();

    const head = el.createDiv({ cls: 'vs-health-head', attr: { 'aria-live': 'polite' } });
    head.createSpan({ cls: `vs-backend-dot ${statusClass(snapshot)}` });
    const word = statusWord(snapshot);
    head.createSpan({
      cls: 'vs-health-state',
      text: word.charAt(0).toUpperCase() + word.slice(1),
    });
    const reason =
      status === 'starting'
        ? snapshot.step
        : status === 'offline' && faultReason(diagnosis, endpoint);
    if (reason) head.createSpan({ cls: 'vs-health-reason', text: reason });

    const serviceDown = diagnosis?.fault === 'unreachable' || diagnosis?.fault === 'timeout';
    // Nothing was ever installed: Start backend would have nothing to start.
    const neverSetUp = this.plugin.jobService.nothingInstalled();
    // The one next step. Where Start backend is that step, say what the button does instead.
    const step = neverSetUp
      ? tr(
          '还没装后端。有字幕的 YouTube、B 站视频和粘贴的文稿不用后端，选好总结模型就能处理；别的视频和本地文件要先在设置里装后端。',
          'No backend is installed. YouTube and Bilibili videos with captions and pasted transcripts need none: choose a summary model and they run. Other videos and local files need the backend, set up in Settings.',
          'バックエンドはまだありません。字幕のある YouTube・Bilibili の動画と貼り付けた文字起こしは、要約モデルを選べばバックエンドなしで処理できます。ほかの動画や手元のファイルには、設定でバックエンドを用意してください。',
        )
      : status === 'offline' &&
        (backend.lastStartFailure ||
          (canStart && diagnosis?.fault === 'unreachable'
            ? tr(
                '“启动后端”会打开 Docker 并启动已装好的后端容器，不下载也不更新任何东西。',
                'Start backend opens Docker and starts the backend container that is already installed. It downloads and updates nothing.',
                '「バックエンドを起動」は Docker を開き、インストール済みのバックエンドのコンテナを起動します。ダウンロードや更新はしません。',
              )
            : faultNextStep(diagnosis, endpoint, canStart)));
    if (step) el.createDiv({ cls: 'vs-health-step', text: step });

    const list = el.createDiv({ cls: 'vs-health-list' });
    type Tone = 'ok' | 'bad' | 'none';
    const row = (label: string, value = '—', tone: Tone = 'none') => {
      const item = list.createDiv({ cls: 'vs-health-row' });
      item.createSpan({ cls: 'vs-health-label', text: label });
      item.createSpan({ cls: `vs-health-value is-${tone}`, text: value });
    };
    const checked = status === 'online' || status === 'offline';

    if (canStart) this.dockerRows(row, endpointPort(endpoint));

    const service = tr('服务', 'Service', 'サービス');
    const workflow = tr('工作流', 'Workflow', 'ワークフロー');
    // Nothing was asked, or there is nothing to ask.
    const answer = checked && diagnosis?.fault !== 'not-configured' ? diagnosis : undefined;
    if (!answer) row(service);
    else if (serviceDown) row(service, tr('没有应答', 'No answer', '応答なし'), 'bad');
    else row(service, tr('有应答', 'Answering', '応答あり'), 'ok');
    if (!answer || serviceDown) row(workflow);
    else if (answer.ok)
      row(workflow, tr('已激活，能回复', 'Active and answering', '有効・応答あり'), 'ok');
    else if (answer.fault === 'http') row(workflow);
    else row(workflow, faultReason(answer, endpoint), 'bad');
    row(tr('地址', 'Address', 'アドレス'), endpoint.replace(/[?#].*$/, '') || undefined);

    const actions = el.createDiv({ cls: 'vs-health-actions' });
    const busy = status === 'starting' || status === 'checking';
    const origin = safeExternalHttpUrl(endpointOrigin(endpoint));
    if (origin && !serviceDown && checked) {
      plainButton(actions, tr('打开 n8n', 'Open n8n', 'n8n を開く'), () =>
        window.open(origin, '_blank', 'noopener,noreferrer'),
      );
    }
    plainButton(actions, tr('重新检查', 'Check again', '再確認'), () =>
      backend.monitor.check(),
    ).disabled = busy;
    if (neverSetUp) {
      plainButton(
        actions,
        tr('去设置', 'Open settings', '設定を開く'),
        () => {
          this.close();
          this.plugin.openSettingsPage();
        },
        'mod-cta',
      );
    } else if (canStart && status !== 'online') {
      plainButton(
        actions,
        status === 'starting'
          ? tr('启动中…', 'Starting…', '起動中…')
          : tr('启动后端', 'Start backend', 'バックエンドを起動'),
        () => backend.start(),
        'mod-cta',
        {
          'aria-label': tr(
            '打开 Docker 并启动后端容器',
            'Open Docker and start the backend container',
            'Docker を開いてバックエンドのコンテナを起動します',
          ),
        },
      ).disabled = busy;
    }
  }

  private dockerRows(
    row: (label: string, value?: string, tone?: 'ok' | 'bad' | 'none') => void,
    port: number,
  ) {
    const engineLabel = tr('Docker 引擎', 'Docker engine', 'Docker エンジン');
    const label = tr('容器', 'Container', 'コンテナ');
    if (!this.docker) {
      row(engineLabel, '…');
      row(label, '…');
      return;
    }
    const { engine, container } = this.docker;
    if (engine !== 'running') {
      const stopped = tr('没在运行', 'Not running', '停止中');
      const missing = tr('没有安装', 'Not installed', '未インストール');
      row(engineLabel, engine === 'stopped' ? stopped : missing, 'bad');
      row(label);
      return;
    }
    const app = dockerEngineApp();
    const name = app ? ` · ${app.name}` : '';
    row(engineLabel, tr(`运行中${name}`, `Running${name}`, `実行中${name}`), 'ok');
    if (!container) {
      const none = tr(
        `没有占用 ${port} 端口的容器`,
        `None on port ${port}`,
        `ポート ${port} のコンテナはありません`,
      );
      row(label, none, 'bad');
      return;
    }
    const state = container.running
      ? tr('运行中', 'running', '実行中')
      : tr('已停止', 'stopped', '停止');
    row(label, `${container.name} · ${state}`, container.running ? 'ok' : 'bad');
  }
}
