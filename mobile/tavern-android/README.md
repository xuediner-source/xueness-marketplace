# Xueness 酒馆安卓独立版（直连电脑 Magpie 网关）

本目录为 **Xueness Tavern Android 独立端 + PC Magpie 中继服务** 源码（位于 `xueness-marketplace` 仓库的 `mobile/tavern-android/`；它是可选组件，不打包进 Xueness 桌面端）：

- **手机本地独立数据（IndexedDB）**：角色卡（`.png` / `.json`）、世界书（含 `at_depth`、`scanDepth`、`ignoreBudget`）、预设（含 Xueness 完整预设与 SillyTavern 预设）、对话记录与自动故事记忆全部独立保存在安卓手机本地，与桌面端存档互不干扰。
- **推理模型直连电脑 Magpie 网关**：通过桌面轻量中继 `pc-relay/magpie-relay.mjs`，把手机端请求经访问密钥校验后流式（zero-buffer SSE）转发到本机运行的 Magpie（自动读取 `~/.config/magpie/gateway.json` 与 Xueness 数据目录下的 `state/magpie/runtime.json`，并回退探测 `127.0.0.1:3425` / `43425`）。
- **单向素材导入 & 侧边栏快关**：支持在手机「设置」一键从电脑中继单向复制角色卡 / 世界书 / 预设，也支持从手机本地导入；世界书与预设列表均内置左侧 `打开 / 关闭` 开关。

---

## 目录结构

- `pc-relay/` — Node.js（原生 `node:http` + `node:crypto`，零第三方依赖）Magpie 局域网 / Tailscale 中继服务：
  - `magpie-relay.mjs` — 中继核心（`/health`、仅限本机 `/pair`、`Bearer` / `X-Relay-Key` 鉴权、`/api/seed-bundle`、`/v1/models` 与 `/v1/chat/completions` 流式代理）
  - `Start-Magpie-Mobile-Relay.ps1` / `Start-Magpie-Mobile-Relay.bat` — Windows 一键启动脚本与防火墙提示
  - `relay-config.example.json` — 配置示例（首次启动自动生成未跟踪的 `relay-config.json` 与随机 128 位 `xn-xxxxxxxx-xxxxxxxx-xxxxxxxx-xxxxxxxx` 密钥）
- `app/` — React 18 + TypeScript + Vite 5 + Capacitor 6 安卓客户端：
  - `src/engine/` — 移植自 Xueness 酒馆插件的纯前端引擎，回复规则与故事记忆逻辑与桌面端酒馆 2.5.3 同步（`cards.ts`、`worldinfo.ts`、`presets.ts`、`assemble.ts`、`memory.ts`、`storage.ts`、`hash.ts`、`types.ts`）
  - `src/api/magpieClient.ts` — 配对串解析、LAN / Tailscale 自动故障切换与 SSE 流式解析
  - `src/components/` — `ChatView`、`StatusBlockRenderer`、`CharactersTab`、`WorldbooksTab`、`PresetsTab`、`SettingsTab`
  - `android/` — Capacitor Android Gradle 工程（`com.xueness.tavern`，`minSdk 24` / `targetSdk 34`）

---

## 一、电脑端启动 Magpie 手机中继

1. 确保电脑上 **Magpie**（或含内置 Magpie 的 Xueness）已启动。
2. 如需自定义数据目录，可先设置环境变量 `XUENESS_DESKTOP_DATA` / `XUENESS_DATA_DIR`，或复制 `pc-relay/relay-config.example.json` 为 `pc-relay/relay-config.json` 后填写 `tavernDataDir`。
3. 运行启动脚本（首次运行若 `relay-config.json` 不存在会自动生成随机 `accessKey`）：
   - Windows：运行 `pc-relay/Start-Magpie-Mobile-Relay.bat`（或 PowerShell 执行 `pc-relay/Start-Magpie-Mobile-Relay.ps1`）
   - 跨平台：`node pc-relay/magpie-relay.mjs`
4. **Windows 防火墙放行（仅首次需要，以管理员身份执行）：** 只放行「专用」网络，不要放行「公用」网络（咖啡店、机场等公共 Wi-Fi）。
   ```powershell
   New-NetFirewallRule -DisplayName 'Xueness Magpie Mobile Relay' -Direction Inbound -Protocol TCP -LocalPort 18425 -Action Allow -Profile Private
   ```
   如果以前按旧说明建过同名规则且包含 Public，启动脚本会提示；可先删除旧规则再执行上面的命令：
   ```powershell
   Remove-NetFirewallRule -DisplayName 'Xueness Magpie Mobile Relay'
   ```
5. 启动后控制台会打印一键配对串 `xueness-relay://v1?lan=...&key=...`；电脑本机浏览器访问 `http://127.0.0.1:18425/pair` 可一键复制。

### 安全说明

- **配对串就是密码。** 谁拿到配对串（或其中的 `key`），谁就能用你电脑上的 Magpie 模型额度，并读取中继共享的角色卡、世界书与预设。不要截图外发，也不要贴到群里。
- **密钥泄露或换手机后请更换密钥：** 运行 `node pc-relay/magpie-relay.mjs --rotate-key`，会生成新的 128 位密钥并写回 `relay-config.json`，旧密钥立即失效，手机需要重新配对。旧版生成的短密钥（少于 16 个字符）或照抄示例配置里的占位符，会在启动时自动换成新密钥。
- **只接受内网来源：** 中继只处理来自本机、局域网私有地址（`10/8`、`172.16/12`、`192.168/16`）和 Tailscale（`100.64/10`、`fd7a:` 等 IPv6 内网地址）的连接，其他来源直接拒绝。
- **外网远程访问请用 Tailscale，** 不要在路由器上做端口映射把 `18425` 暴露到公网：手机与电脑之间是明文 HTTP，只有 Tailscale（WireGuard）这一段是加密的。
- **密钥错误次数限制：** 同一来源 10 分钟内密钥错误 10 次，会被暂停 10 分钟（返回 429）。
- **`/health` 不带密钥只回服务名、版本和 Magpie 是否在线，** 不含任何地址；带正确密钥才返回 Magpie 的地址、版本与来源。`/pair` 只在电脑本机浏览器用 `127.0.0.1` / `localhost` 访问时才显示配对串。
- **只转发两个接口：** `GET /v1/models` 与 `POST /v1/chat/completions`；请求体上限 8 MB，只转发 `Content-Type` / `Accept` 请求头，上游固定为本机 `127.0.0.1`。
- **手机端数据不进云备份：** 安卓应用关闭了系统自动备份与设备迁移复制；需要备份时请用「设置」里的导出本地备份，并自行妥善保管导出文件。

---

## 二、手机端配对（局域网 Wi-Fi 与 Tailscale）

1. 打开手机端 **Xueness 酒馆** → 底部 **「设置」**。
2. 粘贴 `xueness-relay://v1?...` 一键配对码 → 点击 **「解析填入」**。
3. 点击 **「测试连接并拉取 Magpie 模型」**，选择全局默认模型即可开始角色扮演对话。
4. 若需外网 4G/5G 远程连接：电脑与手机均登录同一 **Tailscale** 账号，重启中继后会自动识别 `100.x.x.x` 地址并生成含 `ts=` 参数的配对码；手机保持默认 **「自动切换（先局域网后 Tailscale）」** 即可。

---

## 三、从源码构建 Web 资源与 Android APK

环境要求：Node.js 18+、JDK 17+ / 21、Android SDK（API 34）。

```sh
cd mobile/tavern-android/app
npm ci
npm run build
npx cap sync android

# 构建 Debug APK
cd android
./gradlew assembleDebug   # Windows 使用 gradlew.bat assembleDebug
```

> 说明：Windows 环境下若 AGP 自带的 `aapt2` 启动报错，可传入本地 Android SDK 中的 `aapt2.exe`：  
> `gradlew.bat assembleDebug -Pandroid.aapt2FromMavenOverride=<AndroidSDK>/build-tools/34.0.0/aapt2.exe`
