<p align="right"><a href="README.md">English</a> · <a href="README.ja.md">日本語</a></p>

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-zh-dark.png">
  <img src="assets/readme/hero-zh-light.png" width="100%" alt="Video Summary：贴一个视频链接，拿到一篇写好的笔记。一条胶片，画框里是蟹状星云。">
</picture>
</p>

<p align="center">把视频写成 Obsidian 库里的一篇笔记：先是总结，再是要点，点时间就回到视频里的那一刻。</p>

<p align="center"><a href="https://community.obsidian.md/plugins/video-summary"><b>在 Obsidian 里安装</b></a> · <a href="https://rexxall.github.io/video-summary/">看它怎么用</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-zh-dark.svg">
  <img src="assets/readme/demo-zh-light.svg" width="100%" alt="点笔记里的时间，旁边的视频就跳到那一秒，文稿也跟着走。点三次，看到三片星云：猎户座、猫眼、蟹状。">
</picture>

<p align="center"><b>点一个时间，视频就从那一秒开始放。</b></p>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-zh-dark.webp">
  <img src="assets/readme/note-zh-light.webp" width="100%" alt="一篇写好的笔记的开头：标题、三张视频画面、总结，还有一张关系图。">
</picture>
</p>

<details>
<summary><b>这篇笔记的后半页：要点、摘录、便签</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-more-zh-dark.webp">
  <img src="assets/readme/note-more-zh-light.webp" width="100%" alt="同一篇笔记往下：要点、摘录、图钉便签，还有两张像小票一样的原话。">
</picture>

</details>

<p align="center"><sub>一篇真实笔记，用的是我自己的主题。视频：<a href="https://www.youtube.com/watch?v=wySmu7mOA3k">NASA 戈达德，哈勃星云之旅</a>。</sub></p>

<p align="center"><sub>贴链接要 <a href="#b-装后端">装后端</a>。不装的话，在视频页按 ⌘⇧S。</sub></p>

## 它有什么不一样

### 不只读字幕，还看画面

1 分 03 秒，画面在一张光谱上标出六种物质，讲解一个也没念。笔记留下这一帧，写明它在讲什么，图上的字也抄成了能复制的文字。

<details>
<summary><b>看笔记里的这一画面</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/screen-zh-dark.webp">
  <img src="assets/readme/screen-zh-light.webp" width="100%" alt="笔记里的四处画面。三处收成一行，1:03 那处点开了：左边一句说明和“屏幕文字 7 行”按钮，右边是那一帧。">
</picture>

</details>

<p align="center"><sub>需要 <a href="#b-装后端">后端</a>，以及这台电脑上的 Codex 或 Gemini；默认关闭，想用再开。视频：<a href="https://www.youtube.com/watch?v=_1mpHBAXh1c">NASA Goddard，Spectroscopy, Explained</a>。</sub></p>

### 看完还能复习

打开学习卡，笔记末尾就有闪卡和自测题。答案点开才显示，并写明出自第几秒。一条命令，就能开始复习所有到期的卡片。

<details>
<summary><b>看闪卡长什么样</b></summary>
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/cards-zh-dark.webp">
  <img src="assets/readme/cards-zh-light.webp" width="100%" alt="笔记末尾的闪卡。第一张的答案已点开，证据写着 1:49。">
</picture>

</details>

### 用你已经在付费的 AI

这台电脑登录了 Claude Code、Codex 或 Gemini（Antigravity），就直接用它写笔记：不用 API 密钥，不另外花钱，用的是你套餐里的额度。也可以用 API 密钥，或者 Ollama、LM Studio 里的本地模型。

### 还有这些

- **一个快捷键。** 在 YouTube、B 站的视频页按 ⌘⇧S，笔记就进库。浏览器插件还能把一页里的视频链接全收走。
- **字幕优先。** 先用视频自带的字幕，没有才转写语音。
- **按视频类型写。** 课程、访谈、教程、新闻、会议、评测，各有各的结构。
- **样子由你定。** 设置打开就是一篇示例笔记，点哪里，就改哪里的写法。
- **越攒越好找。** 所有文稿一次搜完，几个视频的说法并排比，播放列表整理成课程。
- **后端随你改。** 它是你自己电脑上的 n8n 工作流，哪一步都能改，也能接你自己的。
- **插件不用注册，也没有遥测。** 笔记是普通 Markdown，密钥留在你的电脑上。

## 安装

**第一次装？** 照着 [图文教程](INSTALL.md) 做，每一步都有截图。

有字幕的 YouTube、B 站视频和粘贴的文稿，做完 A 就能用。没字幕的视频、本地音视频、抖音、TikTok、X、小红书，还要 [装后端](#b-装后端)。

### A. 不装后端

要准备一个总结模型。已有密钥约 5 分钟；现注册再加约 5–15 分钟。

1. 在“设置 → 第三方插件 → 浏览”里搜索 **Video Summary**，安装并启用。想先看成品，在命令面板运行“打开示例笔记”，不用先设置。
2. 打开“设置 → Video Summary → 连接 → 模型”，选 **服务商**，在 **API 密钥** 里添一把密钥（存进 Obsidian 的钥匙串）。服务商的密钥按用量收费：我们实测 DeepSeek 8 次总结共约 0.4 元人民币（2026-10-29），Gemini 有免费额度。本机的模型不用密钥：在 **本机** 一组里选已登录的 Claude Code、Codex，或用 Antigravity（agy）跑 Gemini；选 Ollama、LM Studio 的，还要在 **模型** 里选或填一个已经下载好的模型。**轻量档** 保持打开。
3. 在 Chrome、Edge、Brave 等 Chromium 浏览器里装 [Video Summary Capture](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn)（Firefox、Safari 不支持）。打不开应用商店时，到 [最新 Release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) 的 **Other downloads** 下载 `video-summary-capture-<版本>.zip`，解压，打开 `chrome://extensions`，开 **开发者模式**，点 **加载已解压的扩展程序**，选这个文件夹。
4. 打开扩展的 **设置**，填 **库名**，按回车（第一次按 ⌘⇧S 会自己打开这一页）。扩展 0.10 及更早的版本要点 **保存**，还要把 **主按钮** 改成 **在 Obsidian 里总结**。
5. 在有字幕的 YouTube 或 B 站视频页按 ⌘⇧S（Windows、Linux 是 Ctrl+Shift+S），笔记就写进库里。B 站的 AI 字幕要先在这个浏览器里登录 bilibili.com。

**手里有文稿？** 在命令面板运行“打开视频总结侧栏”，把文稿贴进输入框，点 **开始**。想让笔记保留视频链接，就把链接贴进输入框，文稿贴进 **选项 → 文稿、文件和分集 → 手动文稿**。字幕文件（`.srt`、`.vtt`、`.txt`，MacWhisper、whisper.cpp 或剪映导出的都行）可以直接拖进输入框，时间戳会留在笔记里。侧栏里只贴一个链接，要走后端。

### B. 装后端

要准备 A 的全部，加 Docker Desktop 或 OrbStack。Docker 已在运行、已有密钥约 10 分钟；什么都没有按 30–60 分钟算。

<details>
<summary><b>后端安装步骤</b></summary>

后端自己取字幕和音频、转写语音，还能读它 `uploads/` 文件夹里的文件。

1. 照 A 的第 1、2 步做，用服务商的密钥。后端跑在 Docker 里，用不了本机的 Claude Code 和 Codex。
2. 要处理没字幕的视频和本地文件，在模型下面再填 **语音转写密钥**：[硅基流动](https://cloud.siliconflow.cn/account/ak) 的密钥。它的 SenseVoiceSmall 模型免费，但账户余额为 0 时会被拒绝，充值一两元即可。有字幕的视频用不到这把密钥。
3. 装 [OrbStack](https://orbstack.dev) 或 [Docker Desktop](https://www.docker.com/products/docker-desktop/)，打开它。
4. macOS：在“连接 → 后端”里点 **安装并启动**，在弹出的终端窗口里按一次回车，下载约 550 MB 的后端镜像。之后的检查和试跑自动完成。Windows、Linux 用 [启动脚本](INSTALL.md#windows或者想用脚本安装)。
5. 在侧栏贴一个链接，点 **开始**。

</details>

**需要** 桌面版 Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> 或更新。**费用** 插件和后端不要钱；模型由服务商收费。详细步骤见 [安装教程](INSTALL.md)。

下面的功能截图是英文界面。Obsidian 设为中文时，插件界面也是中文。

## 其余内容

<details>
<summary><b>让你的 AI agent 调用</b></summary>

[`skills/video-summary/`](skills/video-summary/) 是给 agent 使用本插件的说明。
把整个文件夹复制到 Claude Code 的 `~/.claude/skills/` 或 Codex 的 `~/.codex/skills/`。
在 Obsidian 桌面版的「设置 → 常规」中启用「命令行界面」。

</details>

<details>
<summary><b>遇到问题？</b></summary>

遇到问题？先看安装教程的 [排错](INSTALL.md#排错)，或者在插件设置页最下面点 **报告问题**。

卡住了，把这一页和安装教程发给你的 AI（Claude Code、Codex 等），再贴上报错，让它在你的电脑上查。别贴 API 密钥和密码。

</details>

<details>
<summary><b>Windows 和 Linux：用启动脚本</b></summary>

1. 到 [最新 Release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) 的 **Other downloads** 下载 `video-summary-backend-<版本>.zip`，解压到笔记库以外的地方。
2. 打开 Docker，运行 `start-windows.cmd`（Windows）或 `./vs-backend.sh`（Linux）。脚本会问总结密钥和语音转写密钥（直接回车跳过），下载后端，最后给出 **连接码**，已经复制到剪贴板。
3. 在“设置 → Video Summary”里打开 **首次配置**（Windows 上在“连接”里，其他系统在“高级”里），点 **从剪贴板粘贴**，再点 **完整检查** 和 **试运行**。

详细步骤和排错见 [安装教程](INSTALL.md#windows或者想用脚本安装)。

</details>

<details>
<summary><b>需要什么、花多少钱</b></summary>

| 部分       | 是什么                                                                                                                                                                           | 费用                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 插件本身   | Obsidian 桌面版插件                                                                                                                                                              | 免费，不用注册账号                                                                                                                    |
| 后端运行   | 在你自己电脑的 Docker 里跑 n8n、yt-dlp 和 ffmpeg，由启动脚本装好                                                                                                                 | 免费：Docker Desktop 或 OrbStack 个人使用免费，不用租服务器                                                                           |
| 语音转文字 | 硅基流动 `SenseVoiceSmall`，只在视频没有字幕、或处理本地音视频时用                                                                                                               | 模型免费，但硅基流动账户余额为 0 时连免费模型也会拒绝，充值一两元即可                                                                 |
| 总结模型   | 自己选：OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、通义千问、Kimi、智谱、硅基流动、Ollama、LM Studio 或任何兼容 OpenAI 格式的服务；轻量档还能用本机的 Claude Code 或 Codex | 服务商按词元收费。2026-10-29 实测：用 DeepSeek 跑 8 次总结（含一段 47 分钟的视频），非高峰时段共约 0.4 元人民币。以服务商价格页为准。 |

B 站登录可选、免费：在“设置 → Video Summary → 连接”的“哔哩哔哩登录”里用哔哩哔哩手机客户端扫码，后端就能读取 B 站字幕和 AI 字幕。

</details>

<details>
<summary><b>特点和界面</b></summary>

- 处理服务由你自己掌控，插件本身没有账号、不收集数据。
- B 站优先用 UP 主字幕，其次 B 站 AI 字幕，最后才转写音频；不会把弹幕当文稿。
- 可选“读画面”：教程、课程或每个视频，先让本机的 agy（Antigravity）或 Codex 看一遍画面，再把讲的话和画面一起写成笔记；代码、界面、幻灯片上的字连同截图放在对应的那段旁边。每张画面默认收成一行小缩略图，点开再看。“用什么看画面”里可以选 agy、Codex，或者 agy 失败时改用 Codex。用你自己的 Gemini 或 Codex 额度，默认关闭。
- 也能处理 X 帖子里的视频和微信公众号文章：文章里有上传的视频就转写，没有就写成文章笔记。
- 在侧栏对已经写完的视频点“重跑”（当前笔记或笔记库那一行都行），新结果写进旁边的副本，原笔记保留，方便对比。
- 笔记里的时间点一下，就在旁边的陪读里从那一秒播放；按住 Cmd/Ctrl 点击仍在浏览器打开。
- 笔记改名、移动、换设备同步后，仍然认得自己的视频记录，复制出来的笔记另起一份记录；万一断开，用“重新连接这篇笔记的视频记录”接回去。
- 重新处理时只替换插件自己的区块，你写在笔记里的内容不会被覆盖，处理期间写的也会保留。处理期间换了链接或改了文稿，结果会先留在侧栏，不写进笔记。再收藏一次同一视频，笔记里已有的文稿保持原样。
- 侧栏可以看任务进度、取消任务、预览后再写入，跟着时间戳阅读文稿。打开预览后，批量处理和命令的结果也先等你确认。
- 闪卡和自测题的答案折叠着，点开才看到；证据是跳到那一刻的时间链接。
- 设置页一打开就是一篇示例笔记，点属性、画面、时间或引语，直接跳到管它的那一项。在视频笔记里右键某一块（比如引语、画面），也能直接改它的设置。
- 改过的写作风格和引语格式不会被新版预设盖掉：预设更新后点 **对比**，看完双方的改动，再选保留我的、编辑合并稿或换成新预设。

完整功能、命令、设置和隐私细节见 [英文说明](README.md)，更新记录见 [CHANGELOG.md](CHANGELOG.md)。

<table>
<tr>
<td width="50%"><img src="docs/screenshots/first-open.png" alt="还没连后端时的侧栏"><br>还没配置时，侧栏给出配置入口和“看示例笔记”。</td>
<td width="50%"><img src="docs/screenshots/setup.png" alt="设置页：连接状态和一篇示例笔记"><br>设置页从示例笔记开始，点哪一块就跳到哪项设置。</td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/setup-check.jpg" alt="后端体检"><br>后端体检：Docker、容器、服务、工作流，逐项看状态。</td>
<td width="50%"><img src="docs/screenshots/batch.jpg" alt="批量处理"><br>批量处理：勾选库里的视频笔记，或把播放列表导入成课程。</td>
</tr>
</table>

</details>

<details>
<summary><b>数据发到哪里、存在哪里</b></summary>

| 内容                                               | 发给谁                                                                                                                         | 存在哪里                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 链接、粘贴的文稿或本地文件、笔记名、处理方式和语言 | 只发给你电脑上的后端（`127.0.0.1`）                                                                                            | 库里的笔记；证据和学习数据在插件文件夹                                                                                                                                                                                                                                                                                           |
| 视频字幕或音频                                     | 后端从视频平台获取                                                                                                             | 后端的工作卷，超过一天的下载会自动删除                                                                                                                                                                                                                                                                                           |
| 没有字幕时的音频                                   | 后端发给硅基流动转文字                                                                                                         | 插件不保存                                                                                                                                                                                                                                                                                                                       |
| 文稿文字                                           | 后端发给你选的总结模型                                                                                                         | 会保存：笔记里的文稿部分；插件 `data/` 文件夹里的副本（`knowledge-artifacts/`、`reproducibility/`、`cache/`，写进笔记前还有 `pending-results/`），用于证据、搜索和不重新下载的重跑；旁边的 `history.json` 里最近 50 次结果。删笔记或清缓存不会删掉这些副本。它们都在库的 `.obsidian` 里，会随库备份或同步                        |
| 模型和语音转写的密钥                               | 经你的后端只发给对应服务商                                                                                                     | 设置页里选的：Obsidian 的钥匙串；插件用 `docker exec` 把它从标准输入交给本机后端，后端存进自己的数据卷（n8n 的加密凭据，另有一份只有容器用户可读的文件）。不进笔记库、`data.json`、`.env`、命令行参数和 n8n 的执行记录。用启动脚本装的后端，密钥仍在它的 `.env` 里                                                               |
| 连接码（后端地址和密码）                           | 只发给你的后端                                                                                                                 | 地址在插件的 `data.json` 里，会随库同步。密码在 Obsidian 的钥匙串里，不随库同步，每台设备各填一次。旧版留在 `data.json` 里的密码，要等 Obsidian 下次启动、确认钥匙串里有了才清掉；另一台设备的钥匙串不可用，或还在用旧版并把它写回来时，会继续留着。后端只监听 `127.0.0.1`，换一台电脑要在那台电脑上另装后端、用它自己的连接码。 |
| B 站登录                                           | 只发给你的后端                                                                                                                 | 存在后端；插件不保存                                                                                                                                                                                                                                                                                                             |
| 轻量档：文稿文字、标题和你的总结密钥               | 插件直接发给你选的总结模型                                                                                                     | 和文稿文字一样：笔记、插件 `data/` 文件夹和 `history.json`；密钥留在钥匙串                                                                                                                                                                                                                                                       |
| 读画面（默认关闭）：视频画面                       | 后端下载 720p；按你的选择，本机 agy 用你自己的 Antigravity 账号发给 Google Gemini，或 Codex 用你自己的 ChatGPT 账号发给 OpenAI | 选中的画面作为图片放在笔记旁边；下载的视频会删掉                                                                                                                                                                                                                                                                                 |

**同一个视频再收一次，不会多出一篇笔记。** 哪个视频收在哪篇笔记里，记在插件的 `data/` 文件夹，不写进笔记属性。这份记录丢了或换了设备，再收一次时按笔记里的 `link` 找回原来那篇。

**给浏览器扩展的本机端口。** 默认关闭，在设置里打开“后台接收，不切到 Obsidian”后，电脑版插件才在 `127.0.0.1` 上监听一个端口（默认 27183，可改），浏览器扩展把视频直接递过来，Obsidian 不会被调到前台。只接受带配对码的请求（在 **设置 → Video Summary → 高级** 里），拒绝网页发来的请求，能做的事和 `obsidian://video-summary` 链接一样。可以在那里关掉。

插件没有遥测、没有统计，不向作者发送任何数据。设置页底部的“报告问题”“功能建议”只在浏览器里打开 GitHub 的问题表单，预先填好插件版本、Obsidian 版本和操作系统，不带库里的任何内容。

</details>

MIT 许可。
