<p align="right"><a href="README.md">English</a> · <a href="README.zh-CN.md">中文</a></p>

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-ja-dark.png">
  <img src="assets/readme/hero-ja-light.png" width="100%" alt="Video Summary：動画のリンクを貼れば、ノートが仕上がる。フィルムのコマに、かに星雲が写っている。">
</picture>
</p>

<p align="center">動画を Obsidian のノートにします。まず要約、続いて要点。時刻をクリックすると動画のその場面に戻れます。</p>

<p align="center"><a href="https://community.obsidian.md/plugins/video-summary"><b>Obsidian からインストール</b></a> · <a href="https://rexxall.github.io/video-summary/">使い方を見る</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-ja-dark.svg">
  <img src="assets/readme/demo-ja-light.svg" width="100%" alt="ノートの時刻をクリックすると、隣の動画がその秒に飛び、文字起こしも追いかける。3 回のクリックで、オリオン、猫の目、かにの 3 つの星雲。">
</picture>

<p align="center"><b>時刻をクリックすると、動画がその秒から再生されます。</b></p>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-ja-dark.webp">
  <img src="assets/readme/note-ja-light.webp" width="100%" alt="仕上がったノートの冒頭：タイトル、動画の 3 コマ、要約、つながりを示す図。">
</picture>
</p>

<details>
<summary><b>このノートの続き：年表、表、引用</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-more-ja-dark.webp">
  <img src="assets/readme/note-more-ja-light.webp" width="100%" alt="同じノートの続き：年表、色の意味の表、ピン留めのメモ、レシート風の引用 2 枚。">
</picture>

</details>

<p align="center"><sub>実際のノートです。テーマは自作のもの。動画：<a href="https://www.youtube.com/watch?v=wySmu7mOA3k">NASA Goddard、Tour Stunning Hubble Nebulae Images</a>。</sub></p>

<p align="center"><sub>リンクの貼り付けには <a href="#b-バックエンドあり">バックエンド</a> が必要です。ない場合は動画ページで ⌘⇧S を押します。</sub></p>

## ほかとの違い

### 字幕だけでなく、画面も見る

1:02 の画面には、1 つのスペクトルに 6 種類の物質の名前が書かれていますが、話の中では触れられません。ノートにはこの場面の画像と説明が残り、画像の中の文字もコピーできるテキストになります。

<details>
<summary><b>ノートの中のこの画面を見る</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/screen-ja-dark.webp">
  <img src="assets/readme/screen-ja-light.webp" width="100%" alt="ノートの中の 4 つの画面。3 つは 1 行に折りたたまれ、1:02 の画面だけが開いている。左に説明と、画面の文字 7 行を開くボタン、右にその場面の画像。">
</picture>

</details>

<p align="center"><sub><a href="#b-バックエンドあり">バックエンド</a> と、この PC の Codex か Gemini が必要です。最初はオフです。動画：<a href="https://www.youtube.com/watch?v=_1mpHBAXh1c">NASA Goddard、Spectroscopy, Explained</a>。</sub></p>

### 見たあとに復習できる

学習カードをオンにすると、ノートの最後に暗記カードと確認問題が付きます。答えは開くまで隠れていて、動画の何秒が根拠かも分かります。期限の来たカードは、コマンド一つでまとめて復習できます。

<details>
<summary><b>暗記カードを見る</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/cards-ja-dark.webp">
  <img src="assets/readme/cards-ja-light.webp" width="100%" alt="ノートの最後にある暗記カード。1 枚目の答えが開いていて、根拠は 1:43 と 1:49。">
</picture>

</details>

### もう契約している AI で動く

この PC で Claude Code、Codex、Gemini（Antigravity）にログインしていれば、そのままノートを書かせられます。API キーも別の支払いも要らず、契約プランの利用枠を使います。API キーや、Ollama・LM Studio のローカルモデルでも動きます。

### ほかにも

- **ショートカット一つ。** YouTube や Bilibili の動画ページで ⌘⇧S を押すと、ノートが保管庫に入ります。拡張機能は、ページ内の動画リンクをまとめて集めることもできます。
- **字幕を優先。** まず動画の字幕を使い、ないときだけ音声を文字にします。
- **動画に合わせた構成。** 講座、インタビュー、チュートリアル、ニュース、会議、レビューで、それぞれ形が変わります。
- **好きなように変えられる。** 設定を開くとサンプルノートが出ます。変えたいところをクリックするだけです。
- **増えても探せる。** すべての文字起こしをまとめて検索し、複数の動画の主張を並べて比べ、再生リストを講座にまとめられます。
- **中身をいじれるバックエンド。** 自分の PC で動く n8n のワークフローです。どの手順も書き換えられ、自作のものにもつなげます。
- **プラグインの登録も計測もなし。** ノートは普通の Markdown で、キーは自分の PC に残ります。

## インストール

**初めての方へ：** [画像つきの手順](docs/INSTALL.ja.md)のとおりに進めてください。

字幕のある YouTube・Bilibili の動画と、貼り付けた文字起こしは、A だけで使えます。字幕のない動画、手元の録音・録画、Douyin、TikTok、X、小紅書には [バックエンド](#b-バックエンドあり) も必要です。

### A. バックエンドなし

必要なものは要約モデル一つです。キーがあれば約 5 分。これから登録するならさらに約 5〜15 分かかります。

1. **設定 → コミュニティプラグイン → 閲覧** で **Video Summary** を検索し、インストールして有効にします。先に仕上がりを見たいときは、コマンドパレットで **サンプルノートを開く** を実行します。設定は要りません。
2. **Settings → Video Summary → Connection → Model**（接続 → モデル）で **Provider**（サービス）を選び、**API key** にキーを追加します（Obsidian のキーチェーンに保存されます）。サービスのキーは従量課金です。私たちの計測では DeepSeek で要約 8 本が約 0.4 人民元でした（2026-10-29）。Gemini には無料枠があります。この PC で動くモデルならキーは要りません。**On this computer**（この PC）の中からログイン済みの Claude Code か Codex、または Gemini を動かす Antigravity（agy）を選びます。Ollama か LM Studio を選んだときは、**Model**（モデル）でダウンロード済みのモデルを選ぶか、名前を入力します。**Light tier**（ライトティア）はオンのままにします。
3. Chrome、Edge、Brave などの Chromium 系ブラウザに [Video Summary Capture](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn) を入れます（Firefox と Safari は非対応）。ストアが開けないときは、[最新リリース](https://github.com/Rexxall/obsidian-video-summary/releases/latest)の **Other downloads** から `video-summary-capture-<バージョン>.zip` を落として展開し、`chrome://extensions` で **デベロッパー モード** をオンにして **パッケージ化されていない拡張機能を読み込む** からそのフォルダーを選びます。
4. 拡張機能の **設定** で **保管庫** に保管庫の名前を入れて Enter を押します（最初に ⌘⇧S を押すとこの画面が自動で開きます）。拡張機能 0.10 以前では **保存** を押し、**メインボタン** も **Obsidian で要約** にします。
5. 字幕のある YouTube か Bilibili の動画ページで ⌘⇧S（Windows・Linux は Ctrl+Shift+S）を押すと、保管庫にノートができます。Bilibili の AI 字幕は、そのブラウザで bilibili.com にログインしていると使えます。

**文字起こしが手元にあるなら：** コマンドパレットで **Open the Video Summary side panel** を実行し、入力欄に文字起こしを貼って **開始** を押します。ノートに動画のリンクを残すには、リンクを入力欄に、文字起こしを **オプション → 文字起こし・ファイル・話数 → 文字起こし（手動）** に貼ります。字幕ファイル（`.srt`・`.vtt`・`.txt`。MacWhisper、whisper.cpp、動画編集ソフトの書き出しなど）は入力欄にドロップしても使えます。タイムスタンプはノートに残ります。サイドパネルにリンクだけを貼った場合はバックエンドが必要です。

### B. バックエンドあり

A に加えて Docker Desktop か OrbStack が必要です。Docker が動いていてキーもあれば約 10 分。何もない状態からなら 30〜60 分を見込んでください。

<details>
<summary><b>バックエンドの導入手順</b></summary>

バックエンドが字幕や音声を自分で取りに行き、音声を文字に起こし、`uploads/` フォルダーのファイルも読みます。

1. A の 1・2 をサービスのキーで済ませます。バックエンドは Docker の中で動くので、この PC の Claude Code や Codex は使えません。
2. 字幕のない動画や手元のファイルも扱うなら、モデルの下の **Speech-to-text key**（音声認識キー）に [SiliconFlow](https://cloud.siliconflow.cn/account/ak)（中国のサイト）のキーを追加します。SenseVoiceSmall は無料ですが、残高が 0 だと断られるので、一度だけ少額をチャージしてください。字幕のある動画にはこのキーは要りません。
3. [OrbStack](https://orbstack.dev) か [Docker Desktop](https://www.docker.com/products/docker-desktop/) を入れて起動します。
4. macOS では **Connection → Backend**（接続 → バックエンド）の **Install and start** を押し、開いたターミナルで Return を一度押すと、約 550 MB のバックエンドをダウンロードします。チェックと試運転は自動で進みます。Windows と Linux は[起動スクリプト](docs/INSTALL.ja.md)を使います。
5. サイドパネルにリンクを貼り、**開始** を押します。

</details>

デスクトップ版 Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> 以降が必要です。プラグインとバックエンドは無料で、モデルの料金は提供元から請求されます。詳しくは[インストールガイド](docs/INSTALL.ja.md)。

Obsidian を日本語にすると、サイドパネルは日本語、設定画面は英語で表示されます。

## 主な機能

- 動画のリンク、手元の録音・録画、貼り付けた文字起こしから、要約・要点・タイムスタンプ付き文字起こしのノートを作ります。YouTube と Bilibili がいちばん安定しています。
- ノートの時刻をクリックすると、隣の Reader でその秒から再生します。Cmd/Ctrl を押しながらクリックするとブラウザで開きます。
- 書き終えた動画をサイドパネルの **もう一度実行** で処理し直すと、結果は隣のコピーに入り、元のノートは残ります。開いているノートからも、ライブラリの行からも実行できます。
- 処理中にノートへ書いた内容は残ります。リンクや文字起こしを変えた場合、結果はノートに書き込まれず、サイドパネルで待ちます。同じ動画をもう一度取り込んでも、ノートにある文字起こしはそのままです。
- 書き込み前のプレビューをオンにすると、一括処理やコマンドの結果も、確認するまでノートに書き込まれません。
- フラッシュカードと確認問題の答えは折りたたまれ、開くまで見えません。根拠はその場面への時刻リンクです。
- ノートの名前を変えたり、移動したり、別の端末と同期したりしても、動画の記録とのつながりは保たれます。コピーしたノートには別の記録ができます。つながりが切れたら **Reconnect this note to its video record** でつなぎ直せます。
- 設定画面は見本のノートから始まります。プロパティ、画面、時刻、引用をクリックすると、それを決めている設定項目に飛びます。動画ノートの中で引用や画面を右クリックしても、その設定を変えられます。
- 自分で手を入れた書き方や引用の形式は、プリセットが新しくなっても上書きされません。**Compare** で両方の変更を見比べてから、どちらを使うか選べます。

## 必要なものと費用

- プラグイン：無料、アカウント不要、デスクトップ版のみ。
- バックエンド（B のみ）：自分のパソコンの Docker（Docker Desktop または OrbStack、個人利用は無料）で動きます。
- 文字起こし：SiliconFlow の `SenseVoiceSmall`。字幕のない動画と手元のファイルだけに使います。モデルは無料ですが、残高が 0 だと使えません。
- 要約モデル：OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、Qwen、Kimi、Zhipu、SiliconFlow、Ollama、LM Studio、OpenAI 互換のサーバーから選べます。ライトティアでは、この PC の Claude Code や Codex も使えます。サービスの料金は従量課金です。

## データの行き先

リンクや文字起こしは自分のパソコンのバックエンド（`127.0.0.1`）にだけ送られます。任意の「Read the screen」をオンにすると、この PC の agy（Antigravity、自分の Gemini アカウント）か Codex（自分の ChatGPT アカウント）が映像を読み、コードや画面、スライドの文字を該当する段落の横に画像付きで入れます（各画面はサムネイル付きの1行にたたまれ、クリックで開きます）（初期設定はオフ）。設定で選んだキーは Obsidian のシークレットストレージと、バックエンド自身の Docker ボリュームに置かれます（起動スクリプトで入れたキーはバックエンドの `.env`）。保管庫には入りません。テレメトリーや解析はなく、作者には何も送られません。設定画面の下にある **Report a problem** と **Suggest a feature** は、ブラウザで GitHub の issue フォームを開くだけです。プラグイン、Obsidian、OS のバージョンが入力済みになり、保管庫の中身は含まれません。**Receive in the background** をオンにしたときだけ、デスクトップ版は `127.0.0.1` のポート（既定 27183）で待ち受け、ブラウザ拡張機能が Obsidian を前面に出さずに動画を渡せるようになります（初期設定はオフ）。ペアリングコード付きの要求だけを受け付け、Web ページからの要求は拒否します（どちらも **Settings → Video Summary → Advanced** にあります）。再処理ではプラグインが管理するブロックだけを置き換え、自分で書いた部分は残ります。文字起こしはノートのほか、プラグインの `data/` フォルダー（証拠、検索、再処理用の写し）と `history.json`（直近 50 件の結果）にも残り、ノートを消してもキャッシュを消しても残ります。どの動画がどのノートに入っているかもこのフォルダーに記録し、ノートのプロパティには書きません。記録が失われたり別の端末で開いたりしても、同じ動画をもう一度取り込むと、ノートの `link` から元のノートを見つけます。どちらも保管庫の `.obsidian` にあるので、保管庫のバックアップや同期と一緒に動きます。詳しくは [英語版 README](README.md#what-the-plugin-touches) の「Safety, privacy and what the plugin touches」。

## その他

<details>
<summary><b>AI エージェントから使う</b></summary>

[`skills/video-summary/`](skills/video-summary/) に、エージェントからこのプラグインを操作する手順があります。
フォルダーごと、Claude Code なら `~/.claude/skills/`、Codex なら `~/.codex/skills/` にコピーしてください。
Obsidian デスクトップ版の「設定 → 一般」でコマンドラインインターフェースを有効にしてください。

</details>

<details>
<summary><b>うまく動かないときは</b></summary>

うまく動かないときは、インストールガイドの「[うまく動かないとき](docs/INSTALL.ja.md#うまく動かないとき)」を見るか、設定画面のいちばん下にある **Report a problem** から報告してください。

行き詰まったら、このページとインストールガイドをお使いの AI（Claude Code、Codex など）に渡し、エラー文を貼って、お使いのパソコン上で調べてもらってください。API キーとパスワードは貼らないでください。

</details>

## ライセンス

MIT
