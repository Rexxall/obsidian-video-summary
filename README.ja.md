<p align="right"><a href="README.md">English</a> · <a href="README.zh-CN.md">中文</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-ja-dark.png">
  <img src="assets/readme/hero-ja-light.png" width="100%" alt="Video Summary：動画のリンクを貼れば、ノートが仕上がる。フィルムのコマに、仕上がった要約ノートが写っている。">
</picture>

<p align="center"><a href="https://community.obsidian.md/plugins/video-summary"><b>Obsidian からインストール</b></a> · <a href="https://rexxall.github.io/video-summary/">使い方を見る</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-ja-dark.svg">
  <img src="assets/readme/demo-ja-light.svg" width="100%" alt="Video Summary の 3 ステップ：サイドパネルに動画のリンクを貼る。横に開始ボタン。仕上がったノートの冒頭に要約。話し手ごとに分かれた節。">
</picture>

<p align="center"><b>YouTube ならバックエンドは不要です。</b>字幕のある動画で ⌘⇧S を押すと、<a href="https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn">ブラウザ拡張機能</a>が字幕をそのまま要約モデルに渡します。</p>

## 3 ステップで始める

1. 「Settings → Community plugins → Browse」で **Video Summary** を検索し、インストールして有効にします。サイドパネルの **See an example note** を押すと、何も設定しないうちに完成したノートを確認できます。
2. 「Settings → Video Summary → Connection」でバックエンドを用意します（macOS）。モデルを選び、キーを追加して **Install and start** を押し、開いたターミナルで Return を 1 回押すとバックエンドがダウンロードされます。チェックと試運転はそのあと自動で進みます。Windows では[起動スクリプト](docs/INSTALL.ja.md)を使ってください。
3. サイドパネルにリンクを貼り、**Start** を押します。

**必要なもの：** デスクトップ版 Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> 以降と、Docker Desktop または OrbStack。**費用：** プラグインとバックエンドは無料です。要約モデルは各社の従量課金です（2026-10-29 の実測では、47 分の動画を含む 8 本の要約で、DeepSeek のオフピーク時間帯に約 0.4 元）。手順の詳細は[インストールガイド](docs/INSTALL.ja.md)へ。

Obsidian が中国語以外の設定のとき、プラグインの画面は英語で表示されます。そのため、このページのボタン名やコマンド名は英語のまま書いています。

## AI エージェントから使う

[`skills/video-summary/`](skills/video-summary/) に、エージェントからこのプラグインを操作する手順があります。
フォルダーごと、Claude Code なら `~/.claude/skills/`、Codex なら `~/.codex/skills/` にコピーしてください。
Obsidian デスクトップ版の「設定 → 一般」でコマンドラインインターフェースを有効にしてください。

## そのほか

<details>
<summary><b>はじめての設定（詳しい手順）</b></summary>

1. Video Summary をインストールして有効にし、コマンドパレットから **Open the Video Summary side panel** を実行します。
2. **See an example note** を押します。論文を 3 回に分けて読む方法についてのインタビューを、完成したノート 1 本として書き出します。デモの印が付いていて、何も設定しないうちに結果を確認できます。
3. 自分の動画を処理するには、Docker Desktop か OrbStack を入れて **Settings → Video Summary → Connection** を開きます。macOS では、要約モデルを選び、要約用と音声認識用のキーを追加して（Obsidian のシークレットストレージに保存されます）、**Install and start** を押します。プラグインがバックエンドのフォルダー（`~/video-summary-backend`）を書き出してターミナルを開きます。ターミナルは実行するコマンドを表示し、Return を押すまで 550 MB のバックエンドイメージをダウンロードしません。プラグインが自分でダウンロードや更新をすることはありません。
4. Obsidian に戻ると、設定ページがそのまま続きを進めます。モデルとキーをバックエンドに渡し、全体のチェックと試運転まで行います。Windows ではこの手順は未検証です（起動スクリプトと接続コードを使ってください。[インストールガイド](docs/INSTALL.ja.md)）。
5. サイドパネルにリンクを貼り、**Start** を押します。

</details>

<details>
<summary><b>すべての機能</b></summary>

- **入力：** リンク 1 本、複数のリンク（1 行に 1 本）、バックエンドの `uploads/` フォルダーにあるファイル、貼り付けた文字起こし、または `link` プロパティを持つノート。`obsidian://video-summary` の URI と[ブラウザ拡張機能](browser-extension/README.md)を使えば、Obsidian の外からリンクを送れます。
- **文字起こし：** 貼り付けた文字起こしを最優先し、次に動画自体の字幕（Bilibili は投稿者の字幕、次に Bilibili の AI 字幕。弾幕コメントは使いません。TikTok はその字幕）、最後に音声認識を使います。YouTube と Bilibili がいちばん安定しています。Douyin、TikTok、X、小紅書（RED）は cookies が必要なことがよくあります。動画がアップロードされた WeChat の記事は動画を文字起こしし、動画のない記事は記事のノートになります。詳しくは[プラットフォーム対応表](docs/PLATFORM_CAPABILITY_MATRIX.md)。
- **ノート：** 要約、要点、タイムスタンプ付きの文字起こし。構成は動画の種類（講義、インタビュー、チュートリアル、ニュース、会議、レビュー）に合わせます。書き終えた動画をサイドパネル、開いているノート、ライブラリの行のいずれかで **Run again** すると、新しい結果は隣のコピーに入り、元のノートは残ります。途中までのノートを再処理するときは、プラグインが管理するブロックだけを置き換え、処理中にノートを編集すると止まります。ノートの名前を変えたり、移動したり、同期したりしても、動画の記録とのつながりは保たれます。コピーしたノートには別の記録ができます。つながりが切れたら **Reconnect this note to its video record** でつなぎ直せます。
- **エビデンスモード：** 時間で区切った区間、出典と確からしさ付きの主張、そして「見る・流し見・飛ばす」の判定と見どころの区間。
- **Reader：** 動画と文字起こしを並べ、行をクリックするとその位置に移動し、ハイライトを残せます。手元のメディアと YouTube は再生に合わせて追従し、Bilibili はクリックしたときに移動します。ノートの時刻をクリックすると、隣の Reader でその秒から再生します。Cmd/Ctrl を押しながらクリックするとブラウザで開きます。
- **学習：** 任意で、フラッシュカードと問題を作り、復習の予定を手元で組みます。
- **複数の動画をまたいで：** 文字起こしとエビデンスをまとめて検索、2 本以上の動画の主張を並べた表、そしてモデルを呼ばずに再生リストを講座にまとめる機能。
- **サイドパネル：** 開いているノート、入力欄、処理中のジョブ（段階、経過時間、キャンセル、再試行）、すべての動画ノートのライブラリ。プレビューをオンにすると、結果をノートに書き込む前に 1 件ずつ確認できます。
- **設定：** 見本のノートから始まります。プロパティ、画面、時刻、引用をクリックすると、それを決めている設定項目に飛びます。動画ノートの中で引用や画面などの部分を右クリックしても、その設定を変えられます。自分で手を入れた書き方や引用の形式は、プリセットが新しくなっても上書きされません。**Compare** で両方を見比べてから、**Keep mine**、**Edit merged**、**Use new preset** のどれかを選びます。

ノートは話している内容から書きます。**Read the screen (agy on this computer)** をオンにすると（チュートリアルと講義だけ、またはすべての動画）、agy（Antigravity）が 720p の映像も読み、ノートは音声と映像の両方から書かれます。コード、画面、スライドの文字が、要約の該当する段落の横に、その場面の画像付きで入ります。各画面はサムネイル付きの 1 行にたたまれていて、開くと全体が見えます。この PC に Antigravity とバックエンドが必要で、自分の Gemini の利用枠を使います。初期設定はオフです。バックエンドが何をするか、n8n のワークフローの形、エラーの探し方は[バックエンド対応表](docs/BACKEND_CAPABILITY_MATRIX.md)へ。

<table>
<tr>
<td width="50%"><img src="docs/screenshots/first-open.png" alt="バックエンドに接続する前のサイドパネル"><br>設定前のサイドパネルは、はじめての設定か見本のノートを選べます。</td>
<td width="50%"><img src="docs/screenshots/setup.png" alt="接続の行と見本のノートがある設定画面"><br>設定画面は見本のノートから始まり、部分をクリックするとその設定に移ります。</td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/setup-check.jpg" alt="バックエンドのチェック"><br>バックエンドのチェック：Docker、コンテナ、サービス、ワークフロー。</td>
<td width="50%"><img src="docs/screenshots/batch.jpg" alt="一括処理"><br>一括処理：保管庫の動画ノートを選ぶか、再生リストを講座として取り込みます。</td>
</tr>
</table>

</details>

<details>
<summary><b>必要なものと費用</b></summary>

| 部分 | 中身 | 費用 |
| --- | --- | --- |
| プラグイン | Obsidian デスクトップ版 | 無料、アカウント不要 |
| バックエンドの実行 | 自分のパソコンの Docker で動く n8n、yt-dlp、ffmpeg。起動スクリプトが用意します | 無料：Docker Desktop と OrbStack は個人利用なら無料。サーバーを借りる必要はありません |
| 音声認識 | SiliconFlow の `SenseVoiceSmall`。字幕のない動画と、手元の音声・動画だけに使います | モデルは無料ですが、SiliconFlow はアカウント残高が 0 だと無料モデルも使えません。一度だけ少額をチャージしてください |
| 要約モデル | 自分で選ぶモデル：OpenAI、Anthropic、Gemini、DeepSeek、Ollama など。ライトティアでは、この PC の Claude Code や Codex も使えます | 各社のトークン従量課金。2026-10-29 の実測では、47 分の動画を含む 8 本の要約がオフピークで約 0.4 元でした。各社の料金ページで確認してください |

Bilibili へのログインは任意で無料です。「Settings → Video Summary → Connection」の **Bilibili login** で QR コードを読み取ると、バックエンドが Bilibili の字幕と AI 字幕を読めるようになります。

</details>

<details>
<summary><b>コマンドと設定</b></summary>

コマンドパレットから実行します（名前は Obsidian の言語設定に従います。日本語の設定では英語で表示されます）：

- **Quick summary of the current note**、**Summarise the whole note as a transcript**、**Quick transcript**
- **Process the current note again**、**Process all pending videos**、**Batch process videos**、**Test the current video backend**
- **Collect the video links in this note into the side panel**
- **Update video info (body unchanged)**、**Update video info and rename**
- **Read the screen into the current note**
- **Search video memory across media**、**Build a multi-video claim lab**、**Review this video's learning cards**、**Review all due video learning cards**
- **Reconnect this note to its video record**、**Process again from the local reproducible artifact**、**Create or safely update the video library view (.base file)**、**Mark as not a video note**

コマンド ID は 2.6.0 で変わりました。手動で入れた 2.4.1 でホットキーを設定していた場合は、設定し直してください。

設定画面のいちばん上は、接続状態の 1 行（モデルとバックエンドはその下にたたまれ、直す必要があるときだけ開きます）と見本のノートです。その下は、決めることごとにまとまっています：ノートに何を書くか、どこに置いてどう開くか、Ithaca テーマ、そして Advanced（タイムアウト、並列数、キャッシュ、ブラウザ拡張機能、ほかのバックエンドとその Header Auth のシークレット、接続コード、cookies、独自の n8n ワークフロー向けのリクエスト項目名、デバッグログ）。キャッシュの結果を使い回すのは、入力元と処理の設定がすべて同じときだけです。

</details>

<details>
<summary><b>安全性、プライバシー、プラグインが触れるもの</b></summary>

| 何を | 送り先 | 保存場所 |
| --- | --- | --- |
| リンク、貼り付けた文字起こしや手元のファイル、ノート名、処理の種類と言語 | `127.0.0.1` の自分のバックエンドだけ（ライトティアは下を参照） | 保管庫のノート。エビデンスと学習データはプラグインのフォルダー |
| 動画の字幕や音声 | 自分のバックエンドが動画サイトから取得 | バックエンドの作業ボリューム。1 日より古いダウンロードは消えます |
| 字幕のない音声 | 自分のバックエンドが音声認識のため SiliconFlow に送信 | プラグインは保存しません |
| 文字起こしの本文 | 自分のバックエンドが要約モデルに送信 | 残ります：ノートの文字起こし部分、プラグインの `data/` フォルダーの写し（`knowledge-artifacts/`、`reproducibility/`、`cache/`、ノートに書き込むまでは `pending-results/`。エビデンス、検索、ダウンロードし直さない再処理に使います）、そしてその隣の `history.json`（直近 50 件の結果）。ノートを消してもキャッシュを消しても、これらの写しは残ります。どれも保管庫の `.obsidian` の中にあるので、保管庫のバックアップや同期と一緒に動きます |
| モデルと音声認識のキー | 自分のバックエンドを通して、それぞれの提供元だけに | 設定で選んだキー：Obsidian のシークレットストレージと、バックエンド自身の Docker ボリューム（n8n の暗号化された認証情報ストアと、コンテナのユーザーだけが読めるファイル 1 つ）。起動スクリプトで入れたキー：バックエンドの `.env`。保管庫、`data.json`、コマンドライン、n8n の実行記録には入りません |
| 接続コード（バックエンドのアドレスとパスワード） | 自分のバックエンドだけ | 保管庫にあるプラグインの `data.json`。保管庫と一緒に同期されます。バックエンドは `127.0.0.1` で待ち受けるので、別のパソコンにはそのパソコン用のバックエンドと接続コードが必要です |
| Bilibili、X、Douyin へのログイン | 自分のバックエンドだけ | バックエンド。プラグインは保存しません |
| ライトティア：文字起こしの本文、タイトル、要約用のキー | プラグインが要約モデルに直接送信 | 文字起こしの本文と同じく、ノート、プラグインの `data/` フォルダー、`history.json`。キーはシークレットストレージに残ります |
| Read the screen（初期設定はオフ）：動画の映像 | 自分のバックエンドが 720p でダウンロードし、この PC の agy が自分の Antigravity アカウントで Google Gemini に送信 | 選ばれた場面の画像をノートの横に保存。ダウンロードした動画は削除します |

プラグインにはクライアント側のテレメトリー、解析、広告、自動更新の仕組みはなく、作者には何も送りません。

### プラグインが触れるもの

**保管庫のノート。** 動画ノートを見つけるために、保管庫の Markdown ファイルを一覧します。使うのは、サイドパネルのライブラリ、未処理の動画の一括処理、ジョブに対応するノートを開くとき、そして結果の書き込み、拡張機能からの受け取り、講座の取り込みで重複を作らないよう既存のノートを探すときです。frontmatter は Obsidian のメタデータキャッシュから読みます。探している項目（動画のリンク、入力元のハッシュ、アーティファクト ID）が frontmatter にないときだけ、ノートの本文からその項目を読みます。読んだ内容はパソコンの外に出ません。フォルダーを一覧するのは出力先のフォルダーを選ぶときだけで、ノートを変えるのはそのノートを処理するときだけ、それもプラグインが管理するブロックだけです。

**クリップボード。** 書き込むのは、コピーのボタンを押したときだけです（ノートの動画リンク、文字起こしの引用、ジョブのエラーや生の結果）。読むのは、はじめての設定で **Paste from clipboard** を押して接続コードを取り込むときだけです。

**手元のキャッシュ。** 処理結果、エビデンス、学習の進み具合、Bilibili のカバー画像のアドレスは、プラグインの `data/` フォルダーにファイルとして保存します（結果とカバーは `data/cache/`）。`data.json` やブラウザのローカルストレージには置きません。キャッシュ設定の **Clear all** でキャッシュした結果を消せます。

**ブラウザ拡張機能のためのローカルポート。** **Receive in the background** をオンにするまでは使いません。オンにすると、デスクトップ版のプラグインが `127.0.0.1`（既定はポート 27183、変更可）で待ち受け、ブラウザ拡張機能が Obsidian を前面に出さずに動画を渡せるようになります。受け付けるのは **Settings → Video Summary → Advanced** に表示されるペアリングコード付きの要求だけで、Web ページからの要求は拒否し、`obsidian://video-summary` のリンクと同じことしかしません。オフにするのも同じ場所です。

**ネットワーク。** 自分のバックエンドのほかに接続するのは次のとおりです。ライトティアのジョブでの要約モデルのアドレス（ジョブに文字起こしがあり、ライトティアがオンのときだけ）。再生リストの取り込みでの動画サイト（`youtube.com`、`api.bilibili.com`）、Bilibili のカバー画像（`api.bilibili.com`）、短縮リンクの展開、Bilibili の QR ログイン（`passport.bilibili.com`。ログイン結果は自分のバックエンドにだけ渡します）、埋め込みの YouTube と Bilibili のプレーヤー。これらのサイトには IP アドレスが見えます。設定画面の下にある **Report a problem** と **Suggest a feature** は、ブラウザで GitHub の issue フォームを開くだけです。プラグイン、Obsidian、OS のバージョンが入力済みになり、保管庫の中身は含まれません。カバー画像は既知の動画サイトのメディア用ドメインから HTTPS でのみ読み込みます。モデルが書いた Markdown は、表示や保存の前に画像、埋め込み、動作する HTML を無効にします。

**Node と Electron の利用**（デスクトップ版のみ）。`fs` と `path` は cookies フォルダーのファイルを一覧し、サイズと日時を読むだけで、中身は読みません。`http` と `https` は短縮リンクに 1 回だけ要求を送り、`Location` ヘッダーだけを読みます。ライトティアのジョブでは要約モデルの返答を逐次受け取るのにも使います。Electron の `shell.openPath` は Finder やエクスプローラーでフォルダーを表示します。

**プラグインが実行するプログラム**（デスクトップ版のみ、この PC のバックエンドに対してだけ）。バックエンドのチェックとバックエンドの設定では、Docker とバックエンドのコンテナが動いているかを見るために `docker info`、`docker ps`、`docker inspect` を実行します。**Start backend** は OrbStack か Docker Desktop を開き、webhook のポートを使っているコンテナに `docker start` を実行します。コンテナがまだないときは、バックエンドのフォルダーで `docker compose up -d --no-build --pull never` を実行します。**Stop** は `docker stop` を、パソコンと一緒に起動する切り替えは `docker update --restart` を実行します。設定でモデルやキーを変えると、値を標準入力で渡して `docker exec -i … configure.mjs apply` を実行し、続けて `docker restart` を実行します。**Install and start** と **Update backend** は、プラグインが書き出したスクリプトでターミナルを開きます。スクリプトは `docker compose pull && docker compose up -d` を表示し、Return を押してから実行します。どのプログラムも、決まった引数で直接実行し、シェルを通しません。プラグインがバックエンドを自分でダウンロード、ビルド、更新することはありません。ダウンロードと更新は、そのターミナルの中で、確認してから行われます。

**保管庫の外のファイル。** **Install and start** はバックエンドのフォルダー（既定は `~/video-summary-backend`）に、`compose.yaml`、ランダムなトークンとポートを書いた `.env`、`install-backend.command`、空の `uploads` と `cookies` フォルダーを書き出します。既存の `.env` は今ある行をすべて残します。手元のメディアはファイル名としてバックエンドに送ります。同梱のバックエンドが読むのは `uploads/` フォルダーの直下に置いたファイルだけで、Reader が再生するのは保管庫の中のファイルだけです。エビデンス、学習の進み具合、再現用の記録、講座の目録はプラグインの `data/` フォルダーに、直近 50 件の結果（文字起こしを含む）はその隣の `history.json` に保存します。再インストール後も残したい場合はバックアップし、保管庫を人と共有する前には両方を消してください。webhook のシークレットはプラグインの `data.json` に暗号化せずに保存されます。このファイルが漏れたら変更してください。

</details>

<details>
<summary><b>手動インストールとリリースの検証</b></summary>

[最新のリリース](https://github.com/Rexxall/obsidian-video-summary/releases/latest)から `main.js`、`manifest.json`、`styles.css` をダウンロードし、`<保管庫>/.obsidian/plugins/video-summary/` に置きます。Obsidian を再起動し、**Settings → Community plugins** で **Video Summary** を有効にします。ダウンロードしたファイルを検証するには：

```bash
gh attestation verify main.js --repo Rexxall/obsidian-video-summary
```

デスクトップ版のみ、Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> 以降。生成される `.base` のライブラリビューには、Obsidian 1.9.10 と Bases コアプラグインが必要です。 <!-- docs-sync: ok -->

バックエンドには別のリリース `backend-v<バージョン>` があり、プラグインのリリースの **Other downloads** からリンクしています（`video-summary-backend-<バージョン>.zip` と `SHA256SUMS`）。Docker Desktop か OrbStack が必要で、Linux では `./vs-backend.sh` を実行します。`127.0.0.1` でだけ待ち受け、すべての要求で接続コードのトークンを確認します。詳しい手順は[インストールガイド](docs/INSTALL.ja.md)、セキュリティについては [backend/SECURITY.md](backend/SECURITY.md) へ。

ソースからのビルドは [CONTRIBUTING.md](CONTRIBUTING.md) を見てください。

</details>

<details>
<summary><b>ブラウザ拡張機能</b></summary>

`browser-extension/` には、Chromium 用の拡張機能 **Video Summary Capture**（[Chrome ウェブストア](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn)）が入っています。見ている動画を再生位置ごと Obsidian か同じバックエンドに送ります。ページ内の動画リンクを探す、キューに貯める、タイムスタンプ付きの Markdown リンクをコピーする、といったこともできます。詳しくは [browser-extension/README.md](browser-extension/README.md)。

</details>

不具合の報告：[github.com/Rexxall/obsidian-video-summary/issues](https://github.com/Rexxall/obsidian-video-summary/issues)。各バージョンの変更点：[CHANGELOG.md](CHANGELOG.md)。MIT ライセンス。[LICENSE](LICENSE) を見てください。
