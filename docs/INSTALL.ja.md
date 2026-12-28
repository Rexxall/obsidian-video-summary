# インストール

[中文](../INSTALL.md) · [English](INSTALL.en.md)

画像のとおりに進めてください。文中の ①②③ は画像の番号と同じです。

| 要約したいもの                                                   | 手順        | かかる時間                                    |
| ---------------------------------------------------------------- | ----------- | --------------------------------------------- |
| 字幕のある YouTube・Bilibili の動画、手元の文字起こし            | 手順 1〜5   | キーがあれば約 5 分                           |
| 字幕のない動画、手元の音声・動画、TikTok、X、Douyin、Xiaohongshu | 続けて 6〜8 | さらに約 10 分。Docker を初めて入れるなら長め |

## 手順 1：プラグインを入れる

Obsidian の設定で ① **コミュニティプラグイン** を開きます。制限モードが有効なら無効にしてから、② **閲覧** を押します。

<img src="tutorial/1-browse-ja.webp" width="800" alt="コミュニティプラグインのページ：1 コミュニティプラグイン、2 閲覧">

① **Video Summary** を検索し、② 開発者が rexxall のものを選び、③ **インストール** を押します。終わったら同じ場所の **有効化** を押します。

<img src="tutorial/2-install-ja.webp" width="840" alt="プラグイン一覧：1 検索、2 Video Summary を選ぶ、3 インストール">

先に完成したノートを見たいときは、コマンドパレット（⌘P、Windows は Ctrl+P）で「サンプルノートを開く」を実行します。キーは要りません。

## 手順 2：モデルを選び、キーを入れる

要約は言語モデルが書くので、モデルのサービスのキーが一つ必要です。画像の DeepSeek は安く、実測では要約 8 回で合計約 0.4 元でしたが（2026 年 10 月）、使う前に少額のチャージが必要です。無料で試すなら、無料枠のある Gemini を選べます。

**設定 → Video Summary** を開きます（プラグインの項目は英語、キーの選択など Obsidian 側のボタンは日本語で表示されます）。**Model** で ① サービスを選び、② **Get a key** からサイトにログインしてキーを作ってコピーし、③ 戻って **リンク…** を押します。

<img src="tutorial/3-model-ja.webp" width="711" alt="モデルの設定：1 Provider、2 Get a key、3 リンク">

キーの一覧が先に開いたら、シークレットの追加を選びます。続いて ① キーに名前を付け、② コピーしたキーを貼り付け、③ **保存** を押します。キーは Obsidian のキーチェーンに保存され、ノートには書かれません。

<img src="tutorial/4-key-ja.webp" width="608" alt="シークレットを追加：1 名前、2 キーを貼り付け、3 保存">

**Check** を押します。**Key works** と出れば完了です。**Key rejected** と出たら、コピーが途中で切れていることが多いので、**変更** を押し、シークレットの追加からもう一度保存してください。

<img src="tutorial/5-check-ja.webp" width="711" alt="キーを選んだ状態。Check を押す">

このパソコンで Claude Code か Codex にログイン済みなら、Provider でそれを選べばキーは要りません。ただし手順 6〜8 のバックエンドでは使えず、キーが必要です。

## 手順 3：ブラウザ拡張機能を入れる

Chrome、Edge、Brave のどれかで [Chrome ウェブストアの Video Summary Capture](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn) を開き、「Chrome に追加」を押します。

<details>
<summary>ストアが開けないとき</summary>

[最新リリース](https://github.com/Rexxall/obsidian-video-summary/releases/latest)の **Other downloads** から `video-summary-capture-<バージョン>.zip` をダウンロードして展開します。`chrome://extensions` を開き、**デベロッパー モード** をオンにして、**パッケージ化されていない拡張機能を読み込む** から展開したフォルダを選びます。

</details>

## 手順 4：動画のページで ⌘⇧S を押す

話されている言語の字幕がある YouTube か Bilibili の動画を開き（翻訳字幕だけの動画は対象外です）、**⌘⇧S**（Windows・Linux は Ctrl+Shift+S）を押します。

初回は拡張機能の設定が開きます。**保管庫** に Obsidian の保管庫の名前を入れて Enter を押すと、開いていた動画が自動で送られます。ショートカットを押し直す必要はありません。名前は Obsidian の左下にあります。一字一句同じにしてください。設定が開かないときは、ツールバーの拡張機能アイコンを押します。

<img src="tutorial/6-vault-ja.webp" width="380" alt="拡張機能の設定：保管庫の名前を入れる">

次からはショートカットだけで送れます。拡張機能のアイコンから **Obsidian で要約** を押しても同じです。

<img src="tutorial/7-send-ja.webp" width="380" alt="拡張機能：「Obsidian で要約」を押す">

Bilibili の AI 字幕を使うには、先にこのブラウザで bilibili.com にログインしておきます。

## 手順 5：ノートを読む

ノートは自動で開き、書かれるそばから表示されます。赤いタイムスタンプをクリックすると、動画のその位置から再生されます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/note-ja-dark.webp">
  <img src="../assets/readme/note-ja-light.webp" width="100%" alt="完成したノート：タイトル、動画の画面、要約、構成図。">
</picture>

<sub>画像は私自身のテーマで表示しています。</sub>

文字起こしが手元にあるなら、拡張機能は要りません。コマンドパレットで「Open the Video Summary side panel」を実行し、入力欄に本文を貼るか、`.srt`、`.vtt`、`.txt` をドロップして **開始** を押します。

**字幕のある動画だけなら、ここまでで完了です。**

## 手順 6：Docker を入れる

バックエンドは自分のパソコンで動く小さなサービスです。Docker の中で動き、字幕のない動画の音声をダウンロードして SiliconFlow に送り、文字にします。そのため手順 7 では SiliconFlow のキーも必要です。

[OrbStack](https://orbstack.dev)（Mac 用、軽量）か [Docker Desktop](https://www.docker.com/products/docker-desktop/) を入れて開き、動作中と表示されるまで待ちます。

Windows と Linux は、このあと[起動スクリプト](#起動スクリプトを使う場合windowslinuxまたは好みで)に進んでください。手順 7 は macOS でのみ検証しています。

## 手順 7：バックエンドを入れる

**設定 → Video Summary** に戻ります。① **Speech-to-text key** の **リンク…** を押し、一覧からシークレットの追加を選んで、手順 2 と同じように [SiliconFlow のキー](https://cloud.siliconflow.cn/account/ak)（中国のサイト）を保存します。音声認識モデルは無料ですが、残高が 0 元だと使えないので、先に 1〜2 元をチャージします。② **Install and start** を押します。

<img src="tutorial/8-backend-ja.webp" width="711" alt="バックエンドの設定：1 Speech-to-text key、2 Install and start">

ターミナルが開き、これから実行するコマンドが表示されます。**Return を一度押す** とダウンロードが始まります。約 550 MB で、通常 1〜5 分です。

<img src="tutorial/9-return-ja.webp" width="760" alt="ターミナルが Return を待っている">

終わったら Obsidian に戻ります。設定、チェック、試運転は自動で進み、問題があれば直し方が表示されます。

<img src="tutorial/10-progress-ja.webp" width="679" alt="進み具合：ダウンロード、設定、チェックが終わり、試運転中">

Bilibili をよく見るなら、**Scan to log in** を押してスマホのアプリで読み取ると、Bilibili の字幕がそのまま使われます。

## 手順 8：リンクを貼る

コマンドパレットで「Open the Video Summary side panel」を実行し、① 字幕のない動画のリンクを貼り、② **開始** を押します。ダウンロードと文字起こしは自動で進みます。

<img src="tutorial/11-start-ja.webp" width="406" alt="サイドパネル：1 リンクを貼る、2 開始">

## あとから変えるとき

モデルやキーの変更、**Check**、**Stop**、**Update backend**（プラグインの方が新しいときだけ表示。同じくターミナルで確認します）は同じページで行います。ログイン時に自動で起動するには、**Start with the computer** をオンにし、OrbStack か Docker Desktop もログイン時に開くように設定します。プラグインが自分で何かをダウンロード・更新することはありません。キーは `docker exec` の標準入力でバックエンドに渡され、コマンドライン・HTTP リクエスト・n8n の実行記録には残りません。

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
