<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/icon-dark.svg"><img src="assets/readme/icon-light.svg" width="96" height="96" alt="Video Summary icon"></picture>

# Video Summary

**動画のリンク、手元の録音・録画、または文字起こしから、要約・タイムスタンプ付き文字起こし・要点をまとめた Obsidian ノートを作ります。**

[English](README.md) · [中文](README.zh-CN.md) · 日本語

[**Obsidian からインストール**](https://community.obsidian.md/plugins/video-summary) · [使い方を見る](https://rexxall.github.io/video-summary/)

<img src="docs/screenshots/hero.png" width="860" alt="左は完成した例のノート、右はサイドパネルのノート一覧">

</div>

Obsidian が中国語以外の設定のとき、プラグインの画面は英語で表示されます。

## はじめかた

1. Video Summary を有効にし、コマンドパレットからサイドパネルを開きます。
2. **See an example note**（例のノートを見る）を押すと、完成したノートが 1 本作られます。何も設定せずに結果を確認できます。
3. 自分の動画を処理するには、Docker Desktop か OrbStack を入れて **Settings → Video Summary → Connection** を開きます。macOS では、要約モデルを選び、要約用と音声認識用のキーを追加して（Obsidian のシークレットストレージに保存されます）、**Install and start** を押します。プラグインがバックエンドのフォルダ（`~/video-summary-backend`）を書き出してターミナルを開きます。ターミナルは実行するコマンドを表示し、Return を押すまで約 550 MB のイメージをダウンロードしません。プラグインが自分でダウンロードや更新をすることはありません。
4. Obsidian に戻ると、設定ページがモデルとキーをバックエンドに渡し、チェックと試運転まで自動で進めます。Windows ではこの手順は未検証です。起動スクリプトと接続コードを使ってください（[インストールガイド](docs/INSTALL.ja.md)）。
5. サイドパネルにリンクを貼り、**Start** を押します。

## 主な機能

- 動画のリンク、手元の録音・録画、貼り付けた文字起こしから、要約・要点・タイムスタンプ付き文字起こしのノートを作ります。YouTube と Bilibili がいちばん安定しています。
- ノートの時刻をクリックすると、隣の Reader でその秒から再生します。Cmd/Ctrl を押しながらクリックするとブラウザで開きます。
- 書き終えた動画をサイドパネルの **Run again** でもう一度処理すると、結果は隣のコピーに入り、元のノートは残ります。開いているノートからも、ライブラリの行からも実行できます。
- ノートの名前を変えたり、移動したり、別の端末と同期したりしても、動画の記録とのつながりは保たれます。コピーしたノートには別の記録ができます。つながりが切れたら **Reconnect this note to its video record** でつなぎ直せます。
- 設定画面は見本のノートから始まります。プロパティ、画面、時刻、引用をクリックすると、それを決めている設定項目に飛びます。動画ノートの中で引用や画面を右クリックしても、その設定を変えられます。
- 自分で手を入れた書き方や引用の形式は、プリセットが新しくなっても上書きされません。**Compare** で両方の変更を見比べてから、どちらを使うか選べます。

## AI エージェントから使う

[`skills/video-summary/`](skills/video-summary/) に、エージェントからこのプラグインを操作する手順があります。
フォルダーごと、Claude Code なら `~/.claude/skills/`、Codex なら `~/.codex/skills/` にコピーしてください。
Obsidian デスクトップ版の「設定 → 一般」でコマンドラインインターフェースを有効にしてください。

## 必要なものと費用

- プラグイン：無料、アカウント不要、デスクトップ版のみ。
- バックエンド：自分のパソコンの Docker（Docker Desktop または OrbStack、個人利用は無料）で動きます。
- 文字起こし：SiliconFlow の `SenseVoiceSmall`。字幕のない動画と手元のファイルだけに使います。モデルは無料ですが、残高が 0 だと使えません。
- 要約モデル：OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、Qwen、Kimi、Zhipu、SiliconFlow、Ollama、LM Studio、OpenAI 互換のサーバーから選べます。ライトティアでは、この PC の Claude Code や Codex も使えます。料金は各社の従量課金です。

## データの行き先

リンクや文字起こしは自分のパソコンのバックエンド（`127.0.0.1`）にだけ送られます。任意の「Read the screen」をオンにすると、この PC の agy（Antigravity）が 720p の映像を自分の Gemini アカウントで読み、コードや画面、スライドの文字を該当する段落の横に画像付きで入れます（各画面はサムネイル付きの1行にたたまれ、クリックで開きます）（初期設定はオフ）。設定で選んだキーは Obsidian のシークレットストレージと、バックエンド自身の Docker ボリュームに置かれます（起動スクリプトで入れたキーはバックエンドの `.env`）。保管庫には入りません。テレメトリーや解析はなく、作者には何も送られません。設定画面の下にある **Report a problem** と **Suggest a feature** は、ブラウザで GitHub の issue フォームを開くだけです。プラグイン、Obsidian、OS のバージョンが入力済みになり、保管庫の中身は含まれません。**Receive in the background** をオンにしたときだけ、デスクトップ版は `127.0.0.1` のポート（既定 27183）で待ち受け、ブラウザ拡張機能が Obsidian を前面に出さずに動画を渡せるようになります（初期設定はオフ）。ペアリングコード付きの要求だけを受け付け、Web ページからの要求は拒否します（どちらも **Settings → Video Summary → Advanced** にあります）。再処理ではプラグインが管理するブロックだけを置き換え、自分で書いた部分は残ります。文字起こしはノートのほか、プラグインの `data/` フォルダー（証拠、検索、再処理用の写し）と `history.json`（直近 50 件の結果）にも残り、ノートを消してもキャッシュを消しても残ります。どちらも保管庫の `.obsidian` にあるので、保管庫のバックアップや同期と一緒に動きます。詳しくは [英語版 README](README.md#what-the-plugin-touches) の「Safety, privacy and what the plugin touches」。

## ライセンス

MIT
