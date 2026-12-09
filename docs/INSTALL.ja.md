# インストール

[中文（完整版）](../INSTALL.md) · [English](INSTALL.en.md)

Video Summary は、Obsidian プラグインと、自分のパソコンの Docker で動くバックエンドの二つでできています。バックエンドは起動スクリプトだけで用意でき、プログラミングは不要です。

字幕のある YouTube・Bilibili の動画と、貼り付けた文字起こしだけなら、バックエンドは要りません。要約モデル一つとブラウザ拡張機能で足ります（[README の A](../README.ja.md#a-バックエンドなし)）。

**かかる時間：** Docker が動いていてキーも手元にあれば約 10 分です。バックエンドのイメージは約 550 MB で、ダウンロードは通常 1〜5 分です。何もない状態から（Docker を入れ、要約モデルのサービスに登録して支払いを設定する）なら 30〜60 分を見込んでください。イメージが落とせず手元でビルドする場合は、さらに約 10 分かかります。

## macOS：設定ページからセットアップ

macOS でのみ検証しています。Windows と Linux は下の起動スクリプトを使ってください。

1. プラグインと [OrbStack](https://orbstack.dev) または [Docker Desktop](https://www.docker.com/products/docker-desktop/) を入れ、Docker を起動します。入っていない、または動いていないときは、設定ページがその旨とダウンロード先を表示します。
2. **Settings → Video Summary → Connection**（接続。たたまれていれば **Manage**）を開き、**Model** で **Provider** を選びます。新規インストールでは Anthropic が選ばれています（Anthropic、OpenAI、Gemini、DeepSeek のどれかのキーがすでにキーチェーンにあれば、その最初のもの）。安く済ませるなら DeepSeek です。バックエンドは Docker の中で動くので、この PC の Claude Code や Codex は使えません。サービスを選んでください。続いて **API key** と、**Speech-to-text key**（[SiliconFlow](https://cloud.siliconflow.cn/account/ak)、中国のサイト）を追加します。音声認識キーは字幕のない動画と手元の録音・録画にだけ使います。無料のモデルでも残高が 0 だと断られるので一度だけ少額をチャージするか、いまは空けておきます。キーは Obsidian のシークレットストレージに保存され（Obsidian 1.11.4 以降）、保管庫や `data.json` には入りません。
3. **Install and start** を押します。プラグインがバックエンドのフォルダ（`~/video-summary-backend`）を書き出し、アドレスとトークンを自分で記憶するので、接続コードを貼る必要はありません。続いてターミナルが開き、実行するコマンド `docker compose pull && docker compose up -d` を表示して、**Return を押すまで待ちます**。押すと約 550 MB のイメージをダウンロードします。Obsidian はプラグイン自身が依存プログラムをダウンロード・更新することを認めていないため、この一手だけは利用者が確認します。プラグインが自分でダウンロードや更新をすることはありません。
4. Obsidian に戻ると、モデルとキーの受け渡し、フルチェック、試運転まで自動で進みます。あとはサイドパネルにリンクを貼って **Start** を押します。

以後、モデルやキーの変更、**Check**、**Stop**、**Update backend**（プラグインの方が新しいときだけ表示。同じくターミナルで確認します）は同じページで行います。キーは `docker exec` の標準入力でバックエンドに渡され、コマンドライン・HTTP リクエスト・n8n の実行記録には残りません。

## 起動スクリプトを使う場合（Windows、Linux、または好みで）

この方法で入れたバックエンドは、プラグインがそのまま引き継ぎます。接続コードは引き続き有効です。macOS では接続コードの手順は **Settings → Video Summary → Advanced** にあります。

### 1. プラグインと Docker

- **プラグイン：** Obsidian の **設定 → コミュニティプラグイン → 閲覧** で **Video Summary** を検索し、インストールして有効にします。まだ見つからない場合は[最新リリース](https://github.com/Rexxall/obsidian-video-summary/releases/latest)の `main.js`、`manifest.json`、`styles.css` を `<保管庫>/.obsidian/plugins/video-summary/` に置きます。
- **Docker：** [Docker Desktop](https://www.docker.com/products/docker-desktop/)（Windows・macOS）または [OrbStack](https://orbstack.dev)（macOS）を入れて起動します。
- **キー：** OpenAI 互換の要約モデルのキー（起動スクリプトの既定は DeepSeek の `deepseek-flash`）。字幕のない動画や手元のファイルも扱うなら [SiliconFlow](https://cloud.siliconflow.cn/account/ak) のキーも（SenseVoice は無料ですが、残高が 0 だと断られます）。

### 2. バックエンドをダウンロードして起動

[最新リリース](https://github.com/Rexxall/obsidian-video-summary/releases/latest)の説明の下にある **Other downloads** から `video-summary-backend-<バージョン>.zip`（バックエンド専用のリリース `backend-v<バージョン>`）をダウンロードし、保管庫の外の消さない場所に展開します。macOS は `start-mac.command` をダブルクリックします。初回は「Apple は検証できません」と出るので「完了」を押し、1 時間以内に「システム設定 → プライバシーとセキュリティ」を開いて、「セキュリティ」で「開く」→「このまま開く」を押し、ログインパスワードを入力します（[Apple の説明](https://support.apple.com/ja-jp/guide/mac-help/mh40616/mac)）。次からはダブルクリックで開きます。Windows は `start-windows.cmd` をダブルクリック、Linux は `./vs-backend.sh` です。

初回は二つのキーを聞かれます。貼り付けても画面には出ません。Enter を押してください（Enter だけで後回しにもできます）。

<img src="screenshots/install-1-keys.png" width="720" alt="起動スクリプトがモデルと文字起こしのキーを聞いている画面">

続いてイメージをダウンロードして起動し、最後に**接続コード**を表示してクリップボードにコピーします。バックエンドのパスワードにあたるので、人に渡さないでください。`./vs-backend.sh code` で再表示できます。

<img src="screenshots/install-2-code.png" width="720" alt="準備完了と接続コード（画像では隠してあります）">

### 3. コードを貼り付け、チェックし、試運転

Obsidian の **設定 → Video Summary → Advanced → First-run setup**（Windows では **Connection** の中）で、コードを貼り付け、**Full check**、**Trial run** の順に進めます。問題があれば直し方が表示されます。Bilibili ログインは任意です。

<img src="screenshots/install-3-check-en.png" width="720" alt="初期設定：接続コードを貼り付け、すべてのチェックが通った画面">

<img src="screenshots/install-4-trial-en.png" width="720" alt="試運転の成功">

### 4. 動画を要約する

サイドパネルの入力欄に動画のリンクを貼り、**Start** を押します。ノートは要約と要点から始まり、節ごとの整理とタイムスタンプ付きの文字起こしが続きます。

<img src="screenshots/install-5-note-en.jpg" width="860" alt="最初の動画ノート">

## 日常のコマンド

`./vs-backend.sh`（Windows は `.\vs-backend.ps1`）に何も付けないと起動（`.env` の変更もこれで反映）、ほかに `check`、`code`、`keys`、`logs`、`stop`、`update`（このバージョンのイメージを取り直す。取れなければ作り直す）があります。新しいバージョンにするときは、新しいバックエンドの zip を古いフォルダーに上書き展開し（`.env` は残ります）、`update` を実行します。

ダウンロードが遅い・できないときは、スクリプトが自動で手元のビルドに切り替えます（約 10 分）。

モデルを変えるときは `.env` の `VS_CHAT_BASE_URL`、`VS_CHAT_MODEL`、`VS_CHAT_API_KEY` を書き換え、起動スクリプトをもう一度実行します。バックエンドは `127.0.0.1` だけで待ち受けます。外部に公開する前に [backend/SECURITY.md](../backend/SECURITY.md) を読んでください。

どの手順で失敗したかは、接続コードのアドレス（既定は <http://127.0.0.1:5678>）をブラウザで開いて確認できます。初回は n8n のアカウントを作ります（このパソコンのバックエンドにだけ保存されます）。上部の **Executions** で最新の実行を開き、**AI: Write Note** の出力を見てください。モデルやキーのエラーでも実行は Success と表示されます。

<img src="screenshots/n8n-workflow.jpg" width="860" alt="n8n の Video Summary ワークフロー">
