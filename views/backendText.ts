import { BackendDiagnosis, BackendSnapshot, isLocalEndpoint } from '../core/BackendHealth';
import { LaunchResult } from '../core/BackendLauncher';
import { tr } from '../utils/i18n';

/**
 * Where the words go: the side panel and status bar speak Japanese where Obsidian does; the
 * settings page is still English there, so its lines take the English, never a mix.
 */
export type Surface = 'panel' | 'settings';

function say(surface: Surface, zh: string, en: string, ja: string): string {
  return surface === 'settings' ? tr(zh, en) : tr(zh, en, ja);
}

/**
 * One word for the status bar and the side panel. liteReady: the light tier can make notes
 * without a backend, so a backend that was never set up is not a fault.
 */
export function statusWord(
  snapshot: BackendSnapshot,
  liteReady = false,
  surface: Surface = 'panel',
): string {
  switch (snapshot.status) {
    case 'online':
      return say(surface, '在线', 'online', 'オンライン');
    case 'offline':
      if (snapshot.diagnosis?.fault !== 'not-configured')
        return say(surface, '离线', 'offline', 'オフライン');
      return liteReady
        ? say(
            surface,
            '未安装 · 轻量档可用',
            'not set up · light tier ready',
            '未設定 · ライトティア利用可',
          )
        : say(surface, '未安装', 'not set up', '未設定');
    case 'starting':
      return say(surface, '启动中', 'starting', '起動中');
    case 'checking':
      return say(surface, '检查中', 'checking', '確認中');
    default:
      return say(surface, '未检查', 'not checked', '未確認');
  }
}

export function statusClass(snapshot: BackendSnapshot, liteReady = false): string {
  if (snapshot.status === 'online') return 'is-online';
  if (snapshot.status === 'offline') {
    return liteReady && snapshot.diagnosis?.fault === 'not-configured'
      ? 'is-unknown'
      : 'is-offline';
  }
  if (snapshot.status === 'unknown') return 'is-unknown';
  return 'is-checking';
}

/** A few words saying what is wrong. Never contains the address or the token. */
export function faultReason(
  diagnosis: BackendDiagnosis | undefined,
  endpoint: string,
  surface: Surface = 'panel',
): string {
  const t = (zh: string, en: string, ja: string) => say(surface, zh, en, ja);
  switch (diagnosis?.fault) {
    case 'not-configured':
      return t('还没安装后端', 'no backend yet', 'バックエンドがまだありません');
    case 'unreachable':
      return isLocalEndpoint(endpoint)
        ? t('后端没在运行', 'the backend is not running', 'バックエンドが動いていません')
        : t('连不上服务器', 'the server cannot be reached', 'サーバーに接続できません');
    case 'workflow-inactive':
      return t('工作流没激活', 'the workflow is not active', 'ワークフローが有効になっていません');
    case 'workflow-error':
      return t('工作流执行出错', 'the workflow failed', 'ワークフローの実行に失敗しました');
    case 'empty-response':
      return t(
        '工作流没有回内容',
        'the workflow sent nothing back',
        'ワークフローから何も返ってきません',
      );
    case 'auth':
      return t('口令不对', 'wrong token', 'トークンが違います');
    case 'no-secret':
      return t('这台设备没有口令', 'no token on this device', 'この端末にトークンがありません');
    case 'timeout':
      return t('没有应答', 'no answer', '応答がありません');
    case 'http':
      return t(
        `地址不对（HTTP ${diagnosis.status ?? '?'}）`,
        `wrong address (HTTP ${diagnosis.status ?? '?'})`,
        `アドレスが違います（HTTP ${diagnosis.status ?? '?'}）`,
      );
    default:
      return '';
  }
}

/** One sentence the person can act on. */
export function faultNextStep(
  diagnosis: BackendDiagnosis | undefined,
  endpoint: string,
  canStart: boolean,
): string {
  switch (diagnosis?.fault) {
    case 'not-configured':
      return tr(
        '到“设置 → Video Summary → 连接 → 后端”里安装并启动。',
        'Go to Settings → Video Summary → Connection → Backend to install and start it.',
        'Settings → Video Summary → Connection → Backend でインストールして起動してください。',
      );
    case 'unreachable':
      if (canStart)
        return tr(
          '点“启动后端”。',
          'Choose Start backend.',
          '「バックエンドを起動」を押してください。',
        );
      return isLocalEndpoint(endpoint)
        ? tr(
            '打开 Docker，再运行后端文件夹里的启动脚本。',
            'Open Docker, then run the start script in the backend folder.',
            'Docker を開いて、バックエンドのフォルダで起動スクリプトを実行してください。',
          )
        : tr(
            '确认服务器开着，这台电脑能连到它。',
            'Make sure the server is up and this computer can reach it.',
            'サーバーが動いていて、この PC から接続できるか確認してください。',
          );
    case 'workflow-inactive':
      return tr(
        '打开 n8n，把视频总结工作流右上角的开关打开。',
        'Open n8n and switch the video summary workflow on (top right).',
        'n8n を開いて、動画要約のワークフローをオンにしてください（右上）。',
      );
    case 'workflow-error':
      return tr(
        '打开 n8n 的 Executions，看最近一次执行在哪个节点报错。',
        'Open Executions in n8n and see which node failed in the latest run.',
        'n8n の Executions を開き、最新の実行でどのノードが失敗したか確認してください。',
      );
    case 'empty-response':
      return tr(
        '打开 n8n 的 Executions，看最近一次执行停在哪个节点；没有报错就检查回复节点还连着。',
        'Open Executions in n8n and see where the latest run stopped; with no error there, check that the Respond node is still connected.',
        'n8n の Executions を開き、最新の実行がどこで止まったか確認してください。エラーがなければ、Respond ノードがつながっているか確認してください。',
      );
    case 'auth':
      return tr(
        '重新运行启动脚本，把它显示的连接码粘贴到设置里。',
        'Run the start script again and paste the connection code it shows into settings.',
        '起動スクリプトをもう一度実行し、表示された接続コードを設定に貼り付けてください。',
      );
    case 'no-secret':
      return tr(
        '钥匙串不随库同步：在这台设备的设置里再粘贴一次连接码，或填一次鉴权 Secret。',
        'The Keychain does not sync: paste the connection code or enter the auth secret once in the settings on this device.',
        'キーチェーンは同期されません。この端末の設定で、接続コードを貼り付けるか認証 Secret を一度入力してください。',
      );
    case 'timeout':
      return tr(
        '后端可能还在启动，过半分钟再检查。',
        'The backend may still be starting; check again in half a minute.',
        'バックエンドはまだ起動中かもしれません。30 秒ほどしてから、もう一度確認してください。',
      );
    case 'http':
      return tr(
        '连接码指向的不是视频总结的 webhook，重新粘贴一次连接码。',
        'The connection code does not point at the video summary webhook; paste it again.',
        '接続コードが動画要約の Webhook を指していません。もう一度貼り付けてください。',
      );
    default:
      return '';
  }
}

/** Why the start button did not get the backend up, with the next step. */
export function launchFailureText(
  result: Extract<LaunchResult, { ok: false }>,
  diagnosis: BackendDiagnosis | undefined,
  endpoint: string,
): string {
  const detail = result.detail ? `（${result.detail}）` : '';
  const detailEn = result.detail ? ` (${result.detail})` : '';
  switch (result.stage) {
    case 'no-docker':
      return tr(
        '这台电脑上没找到 Docker。先装 OrbStack 或 Docker Desktop，再运行后端文件夹里的启动脚本。',
        'Docker was not found on this computer. Install OrbStack or Docker Desktop, then run the start script in the backend folder.',
        'この PC に Docker が見つかりません。OrbStack か Docker Desktop をインストールしてから、バックエンドのフォルダで起動スクリプトを実行してください。',
      );
    case 'engine':
      return tr(
        'Docker 引擎没起来。手动打开 OrbStack 或 Docker Desktop，等它显示运行中，再点一次。',
        'The Docker engine did not come up. Open OrbStack or Docker Desktop yourself, wait until it says running, then try again.',
        'Docker エンジンが起動しませんでした。OrbStack か Docker Desktop を自分で開き、実行中になるのを待ってから、もう一度お試しください。',
      );
    case 'no-folder':
      return tr(
        'Docker 在运行，但没找到后端容器。在设置里填后端文件夹，或运行一次里面的启动脚本。',
        'Docker is running, but no backend container was found. Set the backend folder in settings, or run the start script in it once.',
        'Docker は動いていますが、バックエンドのコンテナが見つかりません。設定でバックエンドのフォルダを指定するか、そのフォルダで起動スクリプトを一度実行してください。',
      );
    case 'container':
      return tr(
        `后端容器没起来${detail}。在后端文件夹运行 docker compose logs 看原因。`,
        `The backend container did not start${detailEn}. Run docker compose logs in the backend folder to see why.`,
        `バックエンドのコンテナが起動しませんでした${detailEn}。バックエンドのフォルダで docker compose logs を実行して原因を確認してください。`,
      );
    default:
      return tr(
        `容器起来了，但${faultReason(diagnosis, endpoint)}。${faultNextStep(diagnosis, endpoint, false)}`,
        `The container is up, but ${faultReason(diagnosis, endpoint)}. ${faultNextStep(diagnosis, endpoint, false)}`,
        `コンテナは起動しましたが、${faultReason(diagnosis, endpoint)}。${faultNextStep(diagnosis, endpoint, false)}`,
      );
  }
}
