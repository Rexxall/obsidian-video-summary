<p align="right"><a href="README.md">English</a> · <a href="README.ja.md">日本語</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-zh-dark.png">
  <img src="assets/readme/hero-zh-light.png" width="100%" alt="Video Summary：贴一个视频链接，拿到一篇写好的笔记。一条胶片，画框里印着一篇写好的总结笔记。">
</picture>

<p align="center"><a href="https://community.obsidian.md/plugins/video-summary"><b>在 Obsidian 里安装</b></a> · <a href="https://rexxall.github.io/video-summary/">看它怎么用</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-zh-dark.svg">
  <img src="assets/readme/demo-zh-light.svg" width="100%" alt="Video Summary 三步：在侧栏贴一个视频链接，旁边是开始按钮；写好的笔记最上面是总结；按说话人分开的一节。">
</picture>

<p align="center"><b>YouTube 不用开后端。</b>在有字幕的视频上按 ⌘⇧S，<a href="https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn">浏览器扩展</a>把字幕直接交给你的总结模型。</p>

## 三步上手

1. 在“设置 → 第三方插件 → 浏览”里搜索 **Video Summary**，安装并启用。侧栏里点 **看示例笔记**，不用配置就能先看到成品。
2. 装后端（macOS）：在“设置 → Video Summary → 连接”里选模型、填密钥，点“安装并启动”，在弹出的终端窗口里按一次回车下载后端。之后的检查和试跑自动完成。Windows 用[启动脚本](INSTALL.md)。
3. 在侧栏贴一个链接，点 **开始**。

**需要** 桌面版 Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> 或更新，和 Docker Desktop 或 OrbStack。**费用** 插件和后端不要钱；总结模型由服务商按用量收费（2026-10-29 实测：8 次总结，其中一段 47 分钟，DeepSeek 非高峰时段共约 0.4 元）。详细步骤见 [安装教程](INSTALL.md)。

截图是英文界面。Obsidian 设为中文时，插件界面也是中文。

## 让你的 AI agent 调用

[`skills/video-summary/`](skills/video-summary/) 是给 agent 使用本插件的说明。
把整个文件夹复制到 Claude Code 的 `~/.claude/skills/` 或 Codex 的 `~/.codex/skills/`。
在 Obsidian 桌面版的「设置 → 常规」中启用「命令行界面」。

## 其余内容

<details>
<summary><b>第一次使用的完整步骤</b></summary>

1. 安装并启用 Video Summary，在命令面板运行“打开视频总结侧栏”。
2. 点 **看示例笔记**：插件会写一篇已经完成的笔记（一期讲“论文三遍读法”的访谈），标着“演示，可删除”，不用装任何东西就能先看到成品。
3. 想处理自己的视频，先装 Docker Desktop 或 OrbStack，再打开 **设置 → Video Summary → 连接**。macOS 上：选总结模型，填总结密钥和语音转写密钥（存在 Obsidian 的钥匙串里），点 **安装并启动**。插件写好后端文件夹（`~/video-summary-backend`）并打开终端；终端先写明要运行的命令，等你按回车才下载约 550 MB 的后端镜像。插件不会自己下载或更新任何东西。
4. 回到 Obsidian，设置页会自己把模型和密钥交给后端，做完整检查和一次试跑。Windows 还没有实测这条流程，请用启动脚本和连接码，见 [安装教程](INSTALL.md)。
5. 在侧栏贴一个链接，点 **开始**。

</details>

<details>
<summary><b>全部功能</b></summary>

- **输入：** 一个链接、多个链接（一行一个）、后端 `uploads/` 文件夹里的文件、粘贴的文稿，或带 `link` 属性的笔记。`obsidian://video-summary` 链接和[浏览器扩展](browser-extension/README.md)能从 Obsidian 外面把链接送进来。
- **文稿：** 先用你粘贴的文稿，其次是视频自带的字幕（B 站先用 UP 主字幕，再用 B 站 AI 字幕，从不用弹幕；TikTok 用它的字幕），最后才语音转写。YouTube 和 B 站效果最好；抖音、TikTok、X 和小红书常常要 cookies。带上传视频的微信公众号文章会转写视频，没有视频的写成文章笔记。详见[平台能力表](docs/PLATFORM_CAPABILITY_MATRIX.md)。
- **笔记：** 总结、要点和带时间戳的文稿，按视频类型（课程、访谈、教程、新闻、会议、测评）安排结构。对已经写完的视频点 **重跑**（侧栏、当前笔记或笔记库那一行都行），新结果写进旁边的副本，原笔记保留；重新处理没写完的笔记时只替换插件自己的区块，处理期间你改了笔记就会停下。笔记改名、移动、同步后仍然认得自己的视频记录，复制出来的笔记另起一份记录；断开了用 **重新连接这篇笔记的视频记录** 接回去。
- **证据模式：** 分时间段，每条论点带出处和可信度，最后给出“值得看、快速看、可跳过”的判断和最值得看的片段。
- **陪读：** 视频和文稿并排，点一行就跳到那一秒，可以划重点。本地音视频和 YouTube 跟着播放滚动；B 站点击时跳转。笔记里的时间点一下，就在旁边的陪读里从那一秒播放；按住 Cmd/Ctrl 点击在浏览器打开。
- **学习：** 可选的抽认卡和问题，在本机排复习计划。
- **跨视频：** 一次搜索所有文稿和证据；两个以上视频的论点对照表；把播放列表整理成课程，不调用模型。
- **侧栏：** 当前笔记、输入框、任务（进度、已用时间、取消、重试），以及所有视频笔记组成的笔记库。打开 **预览**，每个结果写进笔记前先确认。
- **设置：** 一打开就是一篇示例笔记，点它的属性、画面、时间或引语，就跳到管它的那项设置。在视频笔记里右键某一块（比如引语、画面），也能直接改它的设置。你改过的写作风格或引语格式不会被新版预设盖掉：点 **对比** 看两边的改动，再选 **保留我的**、**编辑合并稿** 或换成新预设。

笔记默认根据讲的话来写。打开 **读画面（本机 agy）** 后（教程和课程，或每个视频），agy（Antigravity）还会看 720p 的画面，笔记由两者一起写成：代码、界面、幻灯片上的字连同截图，放在总结里对应的那段旁边。每张画面默认收成一行小缩略图，点开再看。需要本机装好 Antigravity 和后端，用你自己的 Gemini 额度，默认关闭。后端做什么、n8n 工作流长什么样、去哪里看报错：[后端能力表](docs/BACKEND_CAPABILITY_MATRIX.md)。

<table>
<tr>
<td width="50%"><img src="docs/screenshots/first-open.png" alt="还没连后端时的侧栏"><br>还没配置时，侧栏给出“打开首次配置”和“看示例笔记”。</td>
<td width="50%"><img src="docs/screenshots/setup.png" alt="设置页：连接状态和一篇示例笔记"><br>设置页从示例笔记开始，点哪一块就跳到哪项设置。</td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/setup-check.jpg" alt="后端体检"><br>后端体检：Docker、容器、服务、工作流，逐项看状态。</td>
<td width="50%"><img src="docs/screenshots/batch.jpg" alt="批量处理"><br>批量处理：勾选库里的视频笔记，或把播放列表导入成课程。</td>
</tr>
</table>

</details>

<details>
<summary><b>需要什么、花多少钱</b></summary>

| 部分       | 是什么                                                                                                                                                                           | 费用                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 插件本身   | Obsidian 桌面版插件                                                                                                                                                              | 免费，不用注册账号                                                                                               |
| 后端运行   | 在你自己电脑的 Docker 里跑 n8n、yt-dlp 和 ffmpeg，由启动脚本装好                                                                                                                 | 免费：Docker Desktop 或 OrbStack 个人使用免费，不用租服务器                                                      |
| 语音转文字 | 硅基流动 `SenseVoiceSmall`，只在视频没有字幕、或处理本地音视频时用                                                                                                               | 模型免费，但硅基流动账户余额为 0 时连免费模型也会拒绝，充值一两元即可                                            |
| 总结模型   | 自己选：OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、通义千问、Kimi、智谱、硅基流动、Ollama、LM Studio 或任何兼容 OpenAI 格式的服务；轻量档还能用本机的 Claude Code 或 Codex | 服务商按词元收费。2026-10-29 实测：8 次总结（含一段 47 分钟的视频）在非高峰时段共约 0.4 元。以服务商价格页为准。 |

B 站登录可选、免费：在“设置 → Video Summary → 连接”的“哔哩哔哩登录”里用哔哩哔哩手机客户端扫码，后端就能读取 B 站字幕和 AI 字幕。

</details>

<details>
<summary><b>命令和设置</b></summary>

在命令面板里运行（名字跟着 Obsidian 的语言，下面是中文界面里的名字）：

- **快速总结当前笔记**、**将当前笔记全文作为文稿总结**、**快速提取文稿**
- **重新处理当前笔记**、**处理所有待处理视频**、**批量处理视频**、**测试当前视频处理后端**
- **收集当前笔记里的视频链接到侧栏**
- **更新视频信息（不改正文）**、**更新视频信息并重命名**
- **读画面：把视频画面要点补进当前笔记**
- **搜索跨模态视频记忆**、**生成多视频论点实验室**、**复习当前视频的学习卡**、**复习所有到期的视频学习卡**
- **重新连接这篇笔记的视频记录**、**用本地可复现工件重新处理**、**生成或安全更新视频库数据视图（.base 文件）**、**标记为非视频笔记**

2.6.0 改过命令 ID；在手动安装的 2.4.1 上设过的快捷键要重新设。

设置页最上面是一行连接状态（模型和后端收在它下面，出问题时才展开）和示例笔记，下面按你要决定的事分组：笔记写什么、放在哪和怎么看、Ithaca 主题，以及“高级”（超时、并发、缓存、浏览器扩展、其他后端和它们的 Header Auth 密钥、连接码、cookies、自定义 n8n 工作流的请求字段名、调试日志）。只有来源和每一项处理选项都相同时，缓存才会复用结果。

</details>

<details>
<summary><b>安全、隐私和插件会碰什么</b></summary>

| 内容                                               | 发给谁                                                                | 存在哪里                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 链接、粘贴的文稿或本地文件、笔记名、处理方式和语言 | 只发给你电脑上的后端（`127.0.0.1`）                                   | 库里的笔记；证据和学习数据在插件文件夹                                                                                                                                                                                                                                                                    |
| 视频字幕或音频                                     | 后端从视频平台获取                                                    | 后端的工作卷，超过一天的下载会自动删除                                                                                                                                                                                                                                                                    |
| 没有字幕时的音频                                   | 后端发给硅基流动转文字                                                | 插件不保存                                                                                                                                                                                                                                                                                                |
| 文稿文字                                           | 后端发给你选的总结模型                                                | 会保存：笔记里的文稿部分；插件 `data/` 文件夹里的副本（`knowledge-artifacts/`、`reproducibility/`、`cache/`，写进笔记前还有 `pending-results/`），用于证据、搜索和不重新下载的重跑；旁边的 `history.json` 里最近 50 次结果。删笔记或清缓存不会删掉这些副本。它们都在库的 `.obsidian` 里，会随库备份或同步 |
| 模型和语音转写的密钥                               | 经你的后端只发给对应服务商                                            | 设置页里选的：Obsidian 的钥匙串；插件用 `docker exec` 把它从标准输入交给本机后端，后端存进自己的数据卷（n8n 的加密凭据，另有一份只有容器用户可读的文件）。不进笔记库、`data.json`、`.env`、命令行参数和 n8n 的执行记录。用启动脚本装的后端，密钥仍在它的 `.env` 里                                        |
| 连接码（后端地址和密码）                           | 只发给你的后端                                                        | 插件在库里的 `data.json`，会随库同步。后端只监听 `127.0.0.1`，换一台电脑要在那台电脑上另装后端、用它自己的连接码。                                                                                                                                                                                        |
| B 站登录                                           | 只发给你的后端                                                        | 存在后端；插件不保存                                                                                                                                                                                                                                                                                      |
| 轻量档：文稿文字、标题和你的总结密钥               | 插件直接发给你选的总结模型                                            | 和文稿文字一样：笔记、插件 `data/` 文件夹和 `history.json`；密钥留在钥匙串                                                                                                                                                                                                                                |
| 读画面（默认关闭）：视频画面                       | 后端下载 720p；本机 agy 用你自己的 Antigravity 账号发给 Google Gemini | 选中的画面作为图片放在笔记旁边；下载的视频会删掉                                                                                                                                                                                                                                                          |

插件没有客户端遥测、统计、广告或自动更新，不向插件作者发送任何数据。

### 插件会碰什么

**库里的笔记。** 插件会列出库里的 Markdown 文件来找视频笔记：给侧栏的笔记库用、给“处理所有待处理视频”用、打开任务对应的笔记，以及在写结果、接收浏览器扩展或导入课程之前先找已有的笔记，免得重复建。它从 Obsidian 的元数据缓存读 frontmatter；某篇笔记的 frontmatter 缺它要找的字段（视频链接、来源哈希、工件 ID）时，才读这篇笔记的正文找这个字段。读到的内容只留在你的电脑上。只有你选输出文件夹时它才列出文件夹；只有你处理某篇笔记时它才改这篇笔记，而且只改插件自己的区块。

**剪贴板。** 只在你点复制按钮时写剪贴板：笔记的视频链接、文稿里的一句引语、任务的报错或原始结果。只在首次配置里点 **从剪贴板粘贴** 时读剪贴板，用来取连接码。

**本地缓存。** 处理结果、证据、学习进度和 B 站封面地址以文件形式存在插件的 `data/` 文件夹里（结果和封面在 `data/cache/`），不放在 `data.json`，也不放在浏览器的本地存储。缓存设置里的 **清空所有** 会删掉缓存的结果。

**给浏览器扩展的本机端口。** 默认关闭，在设置里打开 **后台接收，不切到 Obsidian** 后，电脑版插件才在 `127.0.0.1` 上监听一个端口（默认 27183，可改），浏览器扩展把视频直接递过来，Obsidian 不会被调到前台。只接受带配对码的请求（在 **设置 → Video Summary → 高级** 里），拒绝网页发来的请求，能做的事和 `obsidian://video-summary` 链接一样。可以在那里关掉。

**联网。** 除了你的后端，插件还会联系：轻量档任务时你的总结模型地址（只在任务带文稿、且打开了轻量档时）；导入播放列表时的视频平台（`youtube.com`、`api.bilibili.com`）、B 站封面（`api.bilibili.com`）、短链接展开、B 站扫码登录（`passport.bilibili.com`，登录结果只交给你的后端），以及嵌入的 YouTube 或 B 站播放器。这些网站会看到你的 IP 地址。设置页底部的 **报告问题** 和 **功能建议** 只在浏览器里打开 GitHub 的问题表单，预先填好插件版本、Obsidian 版本和操作系统，不带库里的任何内容。封面只从已知的平台媒体域名通过 HTTPS 加载。模型写出的 Markdown 在显示或保存前，会先拆掉里面的图片、嵌入和可执行的 HTML。

**Node 和 Electron 权限**（只在电脑版）。`fs` 和 `path` 只列出 cookies 文件夹里的文件，读它们的大小和时间，不读内容。`http` 和 `https` 向短链接发一次请求，只读它的 `Location` 头；轻量档任务时用来接收总结模型的流式回复。Electron 的 `shell.openPath` 用来在访达或资源管理器里显示文件夹。

**插件会运行的程序**（只在电脑版，而且只针对本机后端）。后端体检和后端设置会运行 `docker info`、`docker ps` 和 `docker inspect`，查看 Docker 和后端容器有没有在跑。**启动后端** 会打开 OrbStack 或 Docker Desktop，再对占着 webhook 端口的容器运行 `docker start`；还没有容器时，在后端文件夹里运行 `docker compose up -d --no-build --pull never`。**停止** 运行 `docker stop`；“开机时启动”开关运行 `docker update --restart`。你在设置里改模型或密钥时，插件运行 `docker exec -i … configure.mjs apply`，值从标准输入传进去，然后 `docker restart`。**安装并启动** 和 **更新后端** 会打开终端，运行插件写好的脚本；脚本先显示 `docker compose pull && docker compose up -d`，等你按回车才运行。每个程序都直接用固定参数运行，不经过 shell。插件从不自己下载、构建或更新后端：下载和更新都在那个终端窗口里，经你确认才进行。

**库外的文件。** **安装并启动** 会写后端文件夹（默认 `~/video-summary-backend`）：`compose.yaml`、带随机令牌和端口的 `.env`、`install-backend.command`，以及空的 `uploads` 和 `cookies` 文件夹；已有的 `.env` 里原来的每一行都保留。本地音视频作为文件名发给后端；自带的后端只读直接放在它 `uploads/` 文件夹里的文件，陪读只播放库里的文件。证据、学习进度、可复现记录和课程清单存在插件的 `data/` 文件夹，最近 50 次结果（含文稿）存在旁边的 `history.json`；想在重装后还留着就备份它们，分享库之前把两者都删掉。webhook 密钥以明文存在插件的 `data.json` 里，这个文件外泄时请换掉密钥。

</details>

<details>
<summary><b>手动安装和核验发布</b></summary>

从[最新发布](https://github.com/Rexxall/obsidian-video-summary/releases/latest)下载 `main.js`、`manifest.json` 和 `styles.css`，放进 `<你的库>/.obsidian/plugins/video-summary/`。重启 Obsidian，在 **设置 → 第三方插件** 里启用 **Video Summary**。核验下载的文件：

```bash
gh attestation verify main.js --repo Rexxall/obsidian-video-summary
```

只支持电脑版；Obsidian <!-- DOCS-SYNC:START min -->1.11.4<!-- DOCS-SYNC:END --> 或更新。生成的 `.base` 视频库视图需要 Obsidian 1.9.10 并启用 Bases 核心插件。 <!-- docs-sync: ok -->

后端有自己的发布 `backend-v<版本号>`，插件发布页的 **Other downloads** 里有链接（`video-summary-backend-<版本号>.zip`，附 `SHA256SUMS`）。它需要 Docker Desktop 或 OrbStack；Linux 上运行 `./vs-backend.sh`。它只监听 `127.0.0.1`，每个请求都核对连接码里的令牌。完整教程见 [INSTALL.md](INSTALL.md)（另有[英文](docs/INSTALL.en.md)和[日文](docs/INSTALL.ja.md)版）；安全说明见 [backend/SECURITY.md](backend/SECURITY.md)。

从源码构建见 [CONTRIBUTING.md](CONTRIBUTING.md)。

</details>

<details>
<summary><b>浏览器扩展</b></summary>

`browser-extension/` 里是 **Video Summary Capture**，一个 Chromium 扩展（[Chrome 应用商店](https://chromewebstore.google.com/detail/video-summary-capture/jomhbnehfmgblkllekjeioancoocppjn)），把你正在看的视频连同时间点发给 Obsidian 或同一个后端。它还能扫描网页里的视频链接、排队，并复制带时间戳的 Markdown 链接。见 [browser-extension/README.md](browser-extension/README.md)。

</details>

问题反馈：[github.com/Rexxall/obsidian-video-summary/issues](https://github.com/Rexxall/obsidian-video-summary/issues)。每个版本的改动：[CHANGELOG.md](CHANGELOG.md)。MIT 许可，见 [LICENSE](LICENSE)。
