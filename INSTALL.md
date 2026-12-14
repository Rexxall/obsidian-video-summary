# 安装教程

[English](docs/INSTALL.en.md) · [日本語](docs/INSTALL.ja.md)

视频总结由两部分组成：Obsidian 插件，和在你自己电脑上运行的后端。后端跑在 Docker 里，负责取字幕或音频、转文字、调用模型写总结。在 macOS 上，除了装 Docker，其余都在插件设置页里完成。

只处理有字幕的 YouTube、B 站视频和粘贴的文稿，不用装后端：一个总结模型加浏览器扩展就够，见 [README 的 A](README.zh-CN.md#a-不装后端)。

**要多久：** Docker 已在运行、手里有密钥，约 10 分钟，其中后端镜像约 550 MB，通常 1–5 分钟下载完。从零开始（装 Docker、注册并充值模型服务商）按 30–60 分钟算；镜像下载不了、改为本机构建时再加约 10 分钟。

## 四步装好（macOS）

Windows 和 Linux 用[启动脚本](#windows或者想用脚本安装)。下面的流程只在 macOS 上实测过。

### 1. 装插件和 Docker

- **插件：** Obsidian 里打开 **设置 → 第三方插件 → 浏览**，搜 **Video Summary**，安装并启用。商店里暂时搜不到时，从 [最新 Release](https://github.com/Rexxall/obsidian-video-summary/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css` 三个文件，放进 `<你的库>/.obsidian/plugins/video-summary/`。
- **Docker：** 装 [OrbStack](https://orbstack.dev)（较轻）或 [Docker Desktop](https://www.docker.com/products/docker-desktop/)，打开它，等它显示正在运行。没装或没打开时，设置页会直接告诉你，并给下载链接。

### 2. 在设置页选模型、填密钥

打开 **设置 → Video Summary → 连接**（收起时点“管理”），在 **模型** 里：

- **服务商：** 新装时预选 Anthropic；钥匙串里已经有 Anthropic、OpenAI、Gemini 或 DeepSeek 的密钥时，预选其中第一家有密钥的。想省钱可以选 DeepSeek，费用见下文。后端跑在 Docker 里，用不了 **本机** 一组里的 Claude Code 和 Codex，要选服务商。
- **API 密钥：** 在 Obsidian 的钥匙串里新建一把，粘贴这家服务商的密钥，例如 [DeepSeek 的密钥](https://platform.deepseek.com/api_keys)。
- **语音转写密钥：** 同样新建一把，粘贴 [硅基流动的密钥](https://cloud.siliconflow.cn/account/ak)。只在没有字幕的视频（包括没登录时、没有 UP 主字幕的 B 站视频）和本地音视频时用，有字幕的视频用不到，可以先空着。余额为 0 时连免费模型也会被拒绝，充值一两元即可。

密钥存在 Obsidian 的钥匙串里（需要 Obsidian 1.11.4 或更新），不写进笔记库，也不写进 `data.json`。费用见 [准备什么、花多少钱](#准备什么花多少钱)。

### 3. 点“安装并启动”，在终端里按一次回车

点 **安装并启动**。插件会：

1. 在 `~/video-summary-backend` 写好后端文件夹（`compose.yaml`、带随机口令的 `.env`、`uploads` 和 `cookies`），并自己记下地址和口令，不用你复制连接码；
2. 打开一个终端窗口。窗口里先写明要运行的命令 `docker compose pull && docker compose up -d`，**等你按回车**才开始下载后端镜像（约 550 MB，通常 1–5 分钟）。

下载这一步由你在终端里确认，是因为 Obsidian 不允许插件自己下载或更新它依赖的程序。插件不会自己下载或更新任何东西。

下载完成后回到 Obsidian，不用再点什么：设置页会自己把模型和密钥交给后端、做一次完整检查、用一段短文稿试跑一次，进度在同一条线上走完。哪一步不对，会写出怎么改。

**哔哩哔哩登录**是可选的：点“扫码登录”，用 B 站手机客户端扫码后，B 站视频会直接用字幕（包括 AI 字幕），不用转写。

### 4. 总结第一个视频

在右侧栏的输入框里粘贴视频链接，点“开始”。几十秒后笔记就写好了：开头是摘要和要点，后面是分节整理和带时间的文稿。

<img src="docs/screenshots/install-5-note.jpg" width="860" alt="第一篇视频笔记：摘要、要点和分节">

也可以在笔记属性里写 `link: 链接`，再运行命令“快速总结当前笔记”。不同输入怎么处理：

| 输入                        | 后端怎么做                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 有字幕的 B 站、YouTube 视频 | 直接用字幕，最快                                                                                                               |
| 没有字幕的视频              | 下载音频，用语音转写，长音频自动按 10 分钟切段                                                                                 |
| 本地音视频                  | 先把文件放进后端文件夹（默认 `~/video-summary-backend`）的 `uploads` 里，再在笔记里写 `local_file: '文件名.mp4'`（只写文件名） |
| 本地图片、PDF               | 同上放进 `uploads`；PDF 直接提取文字，图片用识图模型读                                                                         |
| 已经有文稿                  | 粘贴到侧栏的“粘贴文稿”，不经过下载和转写                                                                                       |

## 准备什么、花多少钱

| 要什么                                               | 做什么用                                 | 去哪里拿                                                                                            |
| ---------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Obsidian 桌面版                                      | 写笔记                                   | [obsidian.md](https://obsidian.md)                                                                  |
| Docker Desktop（Windows、macOS）或 OrbStack（macOS） | 运行后端                                 | [Docker Desktop](https://www.docker.com/products/docker-desktop/)、[OrbStack](https://orbstack.dev) |
| 总结模型的密钥，例如 DeepSeek                        | 写总结                                   | [DeepSeek 开放平台](https://platform.deepseek.com/api_keys)，充值几元就够用很久                     |
| 硅基流动密钥                                         | 没有字幕的视频、本地音视频转文字；读图片 | [硅基流动](https://cloud.siliconflow.cn/account/ak)，语音转写模型免费                               |
| 哔哩哔哩账号（可选）                                 | 拿 B 站字幕和 AI 字幕                    | 手机客户端扫码即可                                                                                  |

**费用：** 以下价格按 2026-10-29 的官方价格页核对，以对方页面为准。

- **DeepSeek：** `deepseek-flash`（启动脚本的默认模型） 每百万词元输入 1–2 元、输出 4–8 元，工作日白天是高峰价，其余时间半价（[价格页](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)）。总结一个半小时以内的视频通常只要几分钱。
- **硅基流动：** 语音转写模型 `FunAudioLLM/SenseVoiceSmall` 免费（[价格页](https://siliconflow.cn/pricing)），但账户里要有余额：实测余额为 0 时，连免费模型也会被拒绝（402），充值一两元即可。读图片默认用 `Qwen/Qwen3-VL-8B-Instruct`，按量计费，读一张图通常不到一分钱。
- **实测：** 2026-10-29 验收时跑了 8 次总结（包括一段 47 分钟的视频），DeepSeek 一共花了约 0.4 元（非高峰时段）。

只想用一家？可以全部用硅基流动：把总结模型也换成硅基流动上的 DeepSeek，见 [换模型](#换模型)。

## 平台说明

- **B 站：** 优先使用。顺序是“UP 主上传的字幕 → B 站 AI 字幕 → 语音转写”。AI 字幕需要先完成第 3 步的扫码登录。
- **YouTube：** 在中国大陆需要代理。在后端的 `.env` 里填 `VS_HTTP_PROXY`（例如 `http://host.docker.internal:7890`），再运行一次启动脚本。
- **字幕一律用原文：** 取视频音频本身语言的字幕，不用翻译字幕；没有原文字幕时下载音频按原语言转写。笔记仍按你设的语言写，证据引用保留原话。TikTok 自带字幕时也直接用。
- **抖音、小红书、TikTok：** 尽力而为。平台经常改接口，失败时多半要换新版后端（新版带新的下载器，见下面的“升级到新版本”）或导入登录 cookie；实在不行，就把文案复制出来走“粘贴文稿”。

## 日常使用

装好以后，这些都在 **设置 → Video Summary → 连接 → 后端** 里：

| 想做什么       | 怎么做                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------- |
| 看后端在不在   | 看状态栏的“视频 在线／离线”，点它是体检面板                                                        |
| 后端没起来     | 点“启动后端”（侧栏、提示和体检面板里都有）。等着的任务会自己接着跑                                 |
| 换模型、换密钥 | 在设置页改，后端约半分钟后换好，不用碰 `.env`                                                      |
| 检查           | 点“检查”，逐项看后端、模型、语音转写、B 站登录                                                     |
| 停止后端       | 点“停止”，数据保留                                                                                 |
| 更新后端       | 插件升级后，设置页提示“后端有新版”时点“更新后端”：同样打开终端，由你按回车下载新镜像，之后自动检查 |
| 开机自动启动   | 打开“开机后自动启动”。Docker 自己也要设成登录时打开                                                |

别的后端、端口、后端文件夹、后端镜像（下载不动时换镜像站）在设置页最下面的“高级”里。

## Windows，或者想用脚本安装

Windows 上还没有实测过插件里的“安装并启动”，请用启动脚本。macOS 和 Linux 也可以用它，用脚本装好的后端，插件会直接接管，原来的连接码继续有效。

打开 [最新 Release](https://github.com/Rexxall/obsidian-video-summary/releases/latest)，在说明底部的 **Other downloads** 里下载 `video-summary-backend-<版本>.zip`（它在自己的 `backend-v<版本>` 发布里），解压到一个不会被删掉的位置（**不要放进 Obsidian 库里**），然后：

- **macOS：** 双击 `start-mac.command`。第一次会提示“Apple 无法验证”，点“完成”，再打开“系统设置 → 隐私与安全”，一小时内在“安全性”里点“打开”，再点“仍要打开”，输入开机密码（[Apple 的说明](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)）。以后双击就能直接打开。
- **Windows：** 双击 `start-windows.cmd`；出现“Windows 已保护你的电脑”时点“更多信息 → 仍要运行”。

第一次会问两把密钥。粘贴后按回车，屏幕上不显示内容；暂时没有的直接回车跳过。

<img src="docs/screenshots/install-1-keys.png" width="720" alt="启动脚本在问模型密钥和语音转写密钥">

接着脚本下载后端镜像并启动。看到“好了”和一行**连接码**就成功了，连接码已经复制到剪贴板。

<img src="docs/screenshots/install-2-code.png" width="720" alt="启动脚本显示“好了”和连接码（截图里已遮住）">

连接码相当于后端的口令，不要发给别人。然后在 Obsidian 的 **设置 → Video Summary → 高级 → 首次配置** 里（Windows 上它在“连接”里）：点“从剪贴板粘贴”，点“完整检查”，再点“试运行”。

<img src="docs/screenshots/install-3-check.png" width="720" alt="首次配置：粘贴连接码后完整检查全部通过">

在后端文件夹里可以运行这些命令（Windows 把 `./vs-backend.sh` 换成 `.\vs-backend.ps1`）：

| 命令                     | 作用                                             |
| ------------------------ | ------------------------------------------------ |
| `./vs-backend.sh`        | 启动；改过 `.env` 后也用它让设置生效             |
| `./vs-backend.sh check`  | 检查模型、语音转写和 B 站登录是否可用            |
| `./vs-backend.sh code`   | 再显示一次连接码                                 |
| `./vs-backend.sh keys`   | 重新输入密钥                                     |
| `./vs-backend.sh logs`   | 看后端日志                                       |
| `./vs-backend.sh stop`   | 停止后端（数据保留）                             |
| `./vs-backend.sh update` | 重新下载这个版本的后端镜像（下载不了时重新构建） |

升级到新版本：下载新的后端压缩包，解压覆盖旧文件夹（`.env`、`uploads`、`cookies` 会保留），再运行 `./vs-backend.sh update`。

## 换模型

所有总结步骤共用一个模型，任何兼容 OpenAI 接口的服务都可以。在 **设置 → Video Summary → 连接 → 模型** 里选；用脚本装、想继续用 `.env` 的，改后端文件夹里的 `.env`，再运行一次启动脚本。设置页里选的优先于 `.env`。

| 服务                 | `VS_CHAT_BASE_URL`                                        | `VS_CHAT_MODEL`                   |
| -------------------- | --------------------------------------------------------- | --------------------------------- |
| DeepSeek（脚本默认） | `https://api.deepseek.com`                                | `deepseek-flash`                  |
| 硅基流动             | `https://api.siliconflow.cn/v1`                           | `deepseek-ai/DeepSeek-V4.1-Flash` |
| 通义千问             | `https://dashscope.aliyuncs.com/compatible-mode/v1`       | `qwen-plus`                       |
| Kimi                 | `https://api.moonshot.cn/v1`                              | 以 Kimi 控制台的模型列表为准      |
| Gemini（可选）       | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-flash-latest`             |

`VS_CHAT_API_KEY` 填对应服务的密钥。语音转写（`VS_SPEECH_*`）和识图（`VS_VISION_*`）同理，可以换成任何兼容 `/audio/transcriptions` 和 `/chat/completions` 的服务；设置页里填了语音转写密钥时，它优先于 `.env`，所以换语音转写服务时把设置页那一栏清空。

## 排错

先做一次完整检查：打开 **设置 → Video Summary → 连接**（收起时点“管理”），在“后端”里点“检查”。它会调用一次模型和语音转写，并写明该改哪里。“首次配置”里的“完整检查”是同一项检查（它在“高级”里，Windows 上在“连接”里）。常见情况：

| 现象                                                                                    | 原因                                            | 怎么办                                                                                                                   |
| --------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 启动脚本说“没有找到 Docker”或“Docker 没有在运行”                                        | Docker 没装或没打开                             | 打开 Docker Desktop／OrbStack，等它显示运行中，再运行启动脚本                                                            |
| macOS 提示“Apple 无法验证”或“来自身份不明的开发者”                                      | 系统对下载文件的保护                            | 系统设置 → 隐私与安全 → “仍要打开”，见第 2 步                                                                            |
| 下载后端镜像很慢或失败                                                                  | 连不上 GitHub 的镜像仓库                        | 脚本会自动改为本机构建（约 10 分钟）；在国内可在 `.env` 设 `VS_MIRROR=cn`，直接用国内镜像构建                            |
| “端口 5678 已被占用，改用 5679”                                                         | 电脑上已有别的 n8n                              | 不用管，连接码里已经是新端口                                                                                             |
| 检查显示“连不上后端”                                                                    | 后端没在运行                                    | 点“启动后端”；用脚本装的也可以打开 Docker 后再运行启动脚本                                                               |
| 终端里提示“下载失败”                                                                    | 连不上 GitHub 的镜像仓库                        | 在 设置 → Video Summary → 高级 → 后端镜像 填镜像站上的同一个镜像，再点一次“安装并启动”                                   |
| 提示“这个后端是旧版，还不能从设置里接收模型和密钥”                                      | 后端比插件旧                                    | 点“更新后端”；或继续在后端的 `.env` 里填密钥                                                                             |
| 检查显示“后端还没准备好”                                                                | 刚启动，n8n 还在加载                            | 等一分钟再检查                                                                                                           |
| 检查显示“连接码不对”                                                                    | 重新生成过 `.env`，或复制不完整                 | 运行 `./vs-backend.sh code`，重新粘贴                                                                                    |
| 总结模型或语音转写“服务商不认这个密钥”                                                  | 密钥填错或已删除                                | 在“模型”的 **API 密钥**（语音转写是 **语音转写密钥**）里重新填；用启动脚本装的后端，运行 `./vs-backend.sh keys` 重新输入 |
| 总结模型或语音转写“余额不足”“Payment required”                                          | 账户没钱了；硅基流动余额为 0 时免费模型也不能用 | 到服务商控制台充值一两元                                                                                                 |
| “服务商的模型列表里没有这个名字”                                                        | `VS_CHAT_MODEL` 写错                            | 按上面的换模型表核对                                                                                                     |
| “后端连不上 api.xxx.com”                                                                | 网络或代理问题                                  | 检查网络；需要代理时填 `VS_HTTP_PROXY`                                                                                   |
| B 站视频下载报 412                                                                      | B 站拦截了旧版下载器                            | 换新版后端；仍不行就在首次配置里扫码登录                                                                                 |
| B 站视频没用字幕、走了语音转写                                                          | 没登录，或视频本身没有字幕                      | 扫码登录；没有字幕的视频只能转写                                                                                         |
| 本地文件报“must be a supported file name placed directly in the backend uploads folder” | 文件不在 `uploads` 里，或写了路径               | 把文件放进后端的 `uploads`，笔记里只写文件名                                                                             |
| 笔记里出现“Error: 模型调用失败”                                                         | 模型密钥、余额或模型名有问题                    | 按错误后面的提示改 `.env`                                                                                                |

### 在 n8n 里看是哪一步出的错

浏览器打开连接码里的地址（默认 <http://127.0.0.1:5678>）。第一次打开要建一个 n8n 账号，只存在你这台电脑的后端里。进去后打开 **Video Summary** 工作流：左上角的黄色便签说明整体流程，灰色便签标出每种请求走哪条线。

<img src="docs/screenshots/n8n-workflow.jpg" width="860" alt="n8n 里的 Video Summary 工作流，按请求类型分成几条线">

点顶部的 **Executions**，打开最近一次运行。模型或密钥出错时这次运行仍显示 Success，因为错误要交回插件显示；打开 **AI: Write Note** 节点，右边的输出写着原因。

<img src="docs/screenshots/n8n-error.png" width="760" alt="AI: Write Note 的输出：Authorization failed">

还解决不了：运行 `./vs-backend.sh logs`，把最后几十行（先删掉看起来像密钥的内容）附在 [Issue](https://github.com/Rexxall/obsidian-video-summary/issues) 里。

## 安全说明

- 后端只在本机 `127.0.0.1` 上开放，局域网和外网访问不到。
- **密钥在哪里：** 你在设置页选的密钥存在 Obsidian 的钥匙串里；在设置页里选了密钥时，插件用 `docker exec` 把它从标准输入交给本机后端，后端存进自己的数据卷（n8n 的加密凭据，另有一份只有容器用户可读的文件）。不进笔记库、`data.json`、`.env`、命令行参数和 n8n 的执行记录。用启动脚本装的后端，密钥仍在它的 `.env` 里。
- **插件会运行哪些程序：** 只有 `docker`（查看、启动、停止后端容器，把模型和密钥交给它）和打开终端。下载和更新后端镜像由你在终端里按回车确认，插件不会自己下载或更新任何东西。
- **插件在库外写的文件：** 只有后端文件夹（默认 `~/video-summary-backend`）里的 `compose.yaml`、`.env`、`install-backend.command` 和两个空文件夹。
- B 站登录信息只交给你自己的后端，用于下载字幕，插件不保存。
- 不要把后端端口改成对外开放；确实需要远程访问时，见 [backend/SECURITY.md](backend/SECURITY.md)。

## 进阶

- **改用自己的 n8n：** 安装包里的工作流在 `workflows/` 文件夹，凭据由 `init/configure.mjs` 生成，可以参考。手动导入时要自己装 yt-dlp 和 ffmpeg，并设置 `NODES_EXCLUDE` 放行 Execute Command 节点。
- **换语音转写方案：** 见 [语音转写子流程约定](docs/ASR_SUBWORKFLOW_CONTRACT.md)。
- **从源码构建插件：** `npm install && npm run build`。
