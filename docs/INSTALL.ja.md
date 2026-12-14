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
4. Obsidian に戻ると、モデルとキーの受け渡し、フルチェック、試運転まで自動で進みます。あとはサイドパネルにリンクを貼って **開始** を押します。

以後、モデルやキーの変更、**Check**、**Stop**、**Update backend**（プラグインの方が新しいときだけ表示。同じくターミナルで確認します）は同じページで行います。キーは `docker exec` の標準入力でバックエンドに渡され、コマンドライン・HTTP リクエスト・n8n の実行記録には残りません。

## 起動スクリプトを使う場合（Windows、Linux、または好みで）

この方法で入れたバックエンドは、プラグインがそのまま引き継ぎます。接続コードは引き続き有効です。接続コードの手順は、macOS と Linux では **Settings → Video Summary → Advanced**、Windows では **Connection** にあります。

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

サイドパネルの入力欄に動画のリンクを貼り、**開始** を押します。ノートは要約と要点から始まり、節ごとの整理とタイムスタンプ付きの文字起こしが続きます。

<img src="screenshots/install-5-note-en.jpg" width="860" alt="最初の動画ノート">

## 日常のコマンド

`./vs-backend.sh`（Windows は `.\vs-backend.ps1`）に何も付けないと起動（`.env` の変更もこれで反映）、ほかに `check`、`code`、`keys`、`logs`、`stop`、`update`（このバージョンのイメージを取り直す。取れなければ作り直す）があります。新しいバージョンにするときは、新しいバックエンドの zip を古いフォルダーに上書き展開し（`.env` は残ります）、`update` を実行します。

モデルを変えるときは `.env` の `VS_CHAT_BASE_URL`、`VS_CHAT_MODEL`、`VS_CHAT_API_KEY` を書き換え、起動スクリプトをもう一度実行します。バックエンドは `127.0.0.1` だけで待ち受けます。外部に公開する前に [backend/SECURITY.md](../backend/SECURITY.md) を読んでください。

## うまく動かないとき

まずフルチェックを実行します。**Settings → Video Summary → Connection** を開き（たたまれていれば **Manage**）、**Backend** の **Check** を押します。モデルと音声認識を一度ずつ呼び出し、直すべき設定を表示します。**First-run setup** の **Full check**（**Advanced** の中。Windows では **Connection** の中）も同じチェックです。設定画面のこの部分は、Obsidian を日本語にしていても英語で表示されます。

よくあるケース：

| 症状                                                                                                  | 原因                                                    | 対処                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 起動スクリプトが、Docker が見つからない・動いていないと表示する                                       | Docker が入っていない、または起動していない             | Docker Desktop か OrbStack を開き、動作中になってからスクリプトをもう一度実行する                                                                   |
| macOS で「Apple は検証できません」と出る                                                              | ダウンロードしたファイルに対する macOS の保護           | 上の手順 2 のとおり「システム設定 → プライバシーとセキュリティ」から開く                                                                            |
| 起動スクリプトでイメージのダウンロードが遅い・失敗する                                                | GitHub のイメージ置き場につながらない                   | スクリプトが自動で手元のビルドに切り替える（約 10 分）。中国本土では `.env` に `VS_MIRROR=cn` を書くと、最初から国内ミラーでビルドする              |
| **Install and start** のターミナルでダウンロードに失敗する                                            | GitHub のイメージ置き場につながらない                   | **Advanced → Backend image** にミラー上の同じイメージを入れ、もう一度 **Install and start** を押す                                                  |
| 起動スクリプトが、ポート 5678 が使用中なので 5679 を使うと表示する                                    | 別の n8n などが同じポートを使っている                   | そのままでよい。接続コードには新しいポートが入っている                                                                                              |
| チェックに「Cannot reach the backend」と出る                                                          | バックエンドが動いていない                              | 設定の **Start**、またはサイドパネルの **バックエンドを起動** を押す。起動スクリプトで入れた場合は、Docker を開いてからスクリプトを再実行してもよい |
| 「This backend is an older version and cannot take the model and keys from settings yet」と出る       | バックエンドがプラグインより古い                        | **Update backend** を押す。または、これまでどおりバックエンドの `.env` にキーを書く                                                                 |
| チェックに「The backend is running but not ready for requests yet」と出る                             | 起動した直後で、n8n がまだ読み込み中                    | 1 分ほど待ってからもう一度チェックする                                                                                                              |
| チェックに「The backend rejected this connection code」と出る                                         | `.env` を作り直した、またはコードのコピーが途中で切れた | `./vs-backend.sh code` で表示し直して貼り付ける                                                                                                     |
| 「The provider rejected the key」と出る                                                               | キーの入力ミス、またはキーが削除されている              | **Model** の **API key**（音声認識なら **Speech-to-text key**）で入れ直す。起動スクリプトで入れた場合は `./vs-backend.sh keys` で入れ直す           |
| 「The provider account has no balance」や「Payment required」と出る                                   | 残高がない。SiliconFlow は残高が 0 だと無料モデルも断る | サービスの管理画面で少額チャージする                                                                                                                |
| 「the provider does not list this model」と出る                                                       | `VS_CHAT_MODEL` のモデル名が違う                        | サービスのドキュメントでモデル名を確かめる。動作確認済みの設定は[中国語版ガイド](../INSTALL.md#换模型)の表にある                                    |
| 「The backend cannot reach …」と出る、YouTube につながらない                                          | ネットワークかプロキシの問題                            | ネットワークを確かめる。プロキシが必要なら `.env` に `VS_HTTP_PROXY` を書く                                                                         |
| Bilibili の動画のダウンロードで 412 が出る                                                            | 古いダウンローダーが Bilibili に止められた              | バックエンドを新しくする。それでもだめなら **Bilibili login** の **Scan to log in** でログインする                                                  |
| Bilibili の動画で字幕が使われず、音声認識になる                                                       | ログインしていない、または動画に字幕がない              | **Scan to log in** でログインする。字幕のない動画は音声認識しか使えない                                                                             |
| 手元のファイルで「must be a supported file name placed directly in the backend uploads folder」と出る | ファイルが `uploads` にない、またはパス付きで書いた     | ファイルをバックエンドの `uploads` に置き、ノートにはファイル名だけを書く                                                                           |
| ノートに「Error: 模型调用失败」と出る                                                                 | モデルのキー、残高、モデル名のどれかに問題がある        | エラーの後ろの説明（中国語）に従って `.env` を直す                                                                                                  |

### どの手順で失敗したかを n8n で見る

接続コードのアドレス（既定は <http://127.0.0.1:5678>）をブラウザで開きます。初回は n8n のアカウントを作ります（このパソコンのバックエンドにだけ保存されます）。上部の **Executions** で最新の実行を開き、**AI: Write Note** の出力を見てください。モデルやキーのエラーでも、エラーをプラグインに返すため実行は Success と表示されます。

<img src="screenshots/n8n-workflow.jpg" width="860" alt="n8n の Video Summary ワークフロー">

それでも解決しないときは、`./vs-backend.sh logs` の最後の数十行（キーらしき部分は消してから）を添えて [Issue](https://github.com/Rexxall/obsidian-video-summary/issues) を作成してください。設定画面のいちばん下にある **Report a problem** からも報告できます。
