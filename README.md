<h1 align="center">Xueness Marketplace</h1>

<p align="center"><b>官方可选插件：源码、界面与下载包。</b><br/>Official optional plugins for <a href="https://github.com/xuediner-source/xueness">Xueness</a>: source, interfaces and the packages the app downloads.</p>

---

Xueness 不预装这里的插件。用户在扩展市场里选择一个插件后，Xueness 才从本仓库的 `packages/` 下载它，校验整个包和每个文件的摘要，再安装到用户数据目录；之后在插件管理中启用。没有下载的插件不会出现在功能插件目录和模型列表里。

Xueness does not ship these plugins. When a user chooses one in the marketplace, Xueness downloads its package from `packages/` here, verifies the whole package and every file against the digests pinned in its own build, and installs it in the user's data folder; the user then enables it in plugin management.

## 插件 · Plugins

| 插件 | 作用 |
| :-- | :-- |
| [Magpie 模型网关](plugins/magpie) `magpie` | magpie 原版本机网关：API 密钥、订阅登录账号、路由组、额度与用量，模型进入会话。面板把网关画成棱镜，按供应商看模型和今天的用量 |
| [Google Colab 模型部署](plugins/colab) `colab` | 直接连接 Google Colab（不需要 Colab CLI，Windows / macOS / Linux 通用）：Agent 工具可创建 GPU/TPU 运行时、运行 Python/Shell、上传下载文件；按 GPU 档位排序推荐模型（由 `scripts/gen-colab-picks.ts` 生成），一键部署 Ollama / vLLM / llama-server / Strata 并经本机回环 SSH 隧道直连会话模型。登录用 gcloud ADC 或自有 OAuth 客户端（回环 + PKCE）。使用 Colab 内部接口，Google 可能随时更改 |
| [返回模型监测](plugins/model_monitor) `model_monitor` | 被动比较请求的型号与响应中报告的型号，不额外发送探测请求；两个型号画成上下两条光谱，不同的部分亮出来 |
| [酒馆](plugins/tavern) `tavern` | SillyTavern 兼容的角色卡、世界书、预设与人设；专用面板，对话以角色扮演模式运行 |
| [ComfyUI 画室](plugins/comfyui) `comfyui` | 在自己的电脑上画图、做视频：文本模型写提示词、选工作流、连节点，本机的 ComfyUI 生成。按显卡为每种任务推荐模型，带节点图、队列、作品、官方模板和教程。LoRA 市场实时连着 Civitai、Hugging Face 和魔搭，不限题材（含成人/NSFW），安装前只查病毒与代码注入，模型也能自主搜索安装；可以用自己的图片练 LoRA（交给本机的 ai-toolkit 或 ComfyUI），也能把一张图反推成提示词。提示词按本地图像模型转写处理、不自行淡化或加审查负面词；可选「MOSS 一采 → 释放显存 → Krea 2 二采」两段接力。随包的模型目录只是起点，由 `plugins/comfyui/scripts/build-catalog.ts` 生成。ComfyUI 是独立程序，不含其代码 |
| [测地线](plugins/geodesic) `geodesic` | 说一句话，它就在你的屏幕上点、按、输入，浏览器里也行，或者在画面上教你点哪里。看整个屏幕和屏幕下方的说话条要 0.2.14 之后的 Xueness，旧版里它只看眼前的窗口。付款、发送、删除、登录之前一定先问，从不输入密码。可以直接说话吩咐，中途改口。以 freefall（MIT）为基础移植，由 Xueness 自己维护 |
| [系综](plugins/ensemble) `ensemble` | 自己的一组机器人，每个管一件事，各有说明、记忆、技能、定时任务和权限，在普通的 Xueness 对话里工作，要你同意的事会停下来等；打开开关以后可以请测地线替你操作屏幕。以 OpenBot（MIT）公开的部分为基础移植，由 Xueness 自己维护 |

## 目录 · Layout

| 路径 | 内容 |
| :-- | :-- |
| `plugins/<id>/backend` | 后端：`manifest.json`、`package.json`、`src/`、`assets/`。在 Xueness 进程里运行，依赖 `@xueness/*` 核心包 |
| `plugins/<id>/frontend` | 界面：`entry.ts` 导出工作台挂载的组件 |
| `plugins/_shared/frontend` | 插件界面共用的绘图零件（谱线颜色、型号谱线、深色底板）。不是插件；用到它的插件打包时各带一份 |
| `host/xueness-host.d.ts` | 工作台借给插件界面的接口（`@xueness/host` 第 1 版） |
| `packages/` | 按内容摘要命名的下载包 `<packageId>-<version>-<digest16>.json.gz` |
| `pins.json` | 最近一次构建的固定摘要，与 Xueness 的 `ts/packages/kernel/src/optional-packages.json` 相同 |
| `plugin-index-2.json` | 签名的插件索引：`packages/` 里每个已发布版本及其最低宿主版本。Xueness 据此更新插件，不必等应用更新；宿主跳过它不认识的插件 |
| `plugin-index.json` | 给 Xueness 0.2.4 和 0.2.5 的同一份索引，只列模型监测、酒馆和 Magpie：这两个版本遇到不认识的插件会拒收整份索引。之后新增的插件只进 `plugin-index-2.json`，不要加进这里 |
| `plugins/<id>/release.json` | 可选：`minHost`，这个插件当前版本需要的最低 Xueness 版本；`unlisted`，留在 `packages/` 但不列进索引的版本 |
| `scripts/build.ts` | 构建界面、打包、写出固定摘要和签名索引 |
| `mobile/tavern-android` | 酒馆安卓独立端（Capacitor）和电脑端 Magpie 手机中继；单独构建，不进插件包和签名索引，见其 README |

插件界面构建成一个脚本 `optional-<id>.js`（和 `optional-<id>.css`）。它不自带 React：React、JSX 运行时和 `@xueness/host` 都由工作台在加载插件前提供。

The interface of each plugin is built into one classic script, `optional-<id>.js` (plus `.css`). It carries no React of its own: React, its JSX runtime and `@xueness/host` are provided by the workbench before it loads the plugin.

## 开发与发布 · Develop and release

构建和类型检查使用旁边的 Xueness 检出（`../xueness`）里的工具链和核心包，不需要单独安装依赖：

```sh
git clone https://github.com/xuediner-source/xueness.git
git clone https://github.com/xuediner-source/xueness-marketplace.git
cd xueness && npm --prefix ts ci && npm --prefix webapp ci && cd ..
cd xueness-marketplace
npm run check      # 后端与界面类型检查
npm run build      # 构建下载包和 pins.json
npm run release    # 同上，签名 plugin-index-2.json 与 plugin-index.json，并把固定摘要写入 ../xueness
```

`npm run release` 用 Ed25519 发布密钥签名索引：环境变量 `XUENESS_MARKET_SIGNING_KEY` 指向的私钥，默认 `~/.xueness-release/marketplace-ed25519.pem`。私钥不进任何仓库，请另外备份；Xueness 只信任 `ts/packages/kernel/src/optional-index.ts` 里列出的公钥，脚本写出索引前会用它核对。

发布顺序：先提交并推送本仓库的 `packages/`、`pins.json`、`plugin-index-2.json` 和 `plugin-index.json`（推送后 0.2.4 及以后的 Xueness 就能在扩展市场更新插件），再提交并推送 Xueness 里更新后的 `optional-packages.json`（随下一个应用版本发布）。反过来的话，新版 Xueness 会找不到它要下载的包。

旧的下载包不会被自动删除：已发布的 Xueness 版本固定的是它们各自的摘要，签名索引也靠它们核对用户已经装好的旧版本。确认没有版本再使用后，可以用 `node scripts/build.ts --prune` 清理。

每个插件的 `backend/manifest.json` 和 `package.json` 必须与 Xueness 仓库里 `ts/plugins/<id>/` 下的描述完全一致，构建时会检查。

## 许可 · License

[Apache-2.0](LICENSE)。第三方组件见各插件目录（例如 `plugins/magpie/backend/assets/LICENSE-magpie.txt`）。
