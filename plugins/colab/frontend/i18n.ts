/**
 * Bilingual Chinese / English strings for the Colab plugin panel.
 * Follows the workbench locale via `useLocale()` and falls back to `@xueness/host`.
 */
import { t as hostT, tf as hostTf, useLocale, type Locale } from "@xueness/host";

const EN: Record<string, string> = {
  // Header & general
  "Google Colab 模型部署": "Google Colab model deployment",
  "一键在 Colab GPU 运行时部署开源模型，通过本机 SSH 隧道直连 Xueness 对话。":
    "Deploy open models on Google Colab GPUs in one click and connect them straight to Xueness over a local SSH tunnel.",
  "刷新": "Refresh",
  "刷新中…": "Refreshing…",
  "正在加载…": "Loading…",
  "重试": "Retry",
  "取消": "Cancel",
  "保存": "Save",
  "配置": "Configure",
  "收起": "Hide",
  "展开": "Show",
  "复制": "Copy",
  "已复制": "Copied",
  "关闭": "Dismiss",
  "无法读取 Colab 状态": "Could not load Colab status",

  // Readiness strip — CLI
  "准备状态": "Readiness",
  "Colab CLI": "Colab CLI",
  "已就绪": "Ready",
  "未安装": "Not installed",
  "版本过低": "Outdated",
  "需要 >= 0.8.1": "Requires >= 0.8.1",
  "SSH 就绪": "SSH ready",
  "缺少 SSH": "SSH missing",
  "安装指引": "Setup guide",
  "安装或升级 google-colab-cli": "Install or upgrade google-colab-cli",
  "在终端执行以下任一命令安装官方 CLI（需要 Python 3.12+ 与 >= 0.8.1），完成后点击「重新检测」。":
    "Run either command in your terminal to install the official CLI (requires Python 3.12+ and >= 0.8.1), then click Recheck.",
  "推荐": "Recommended",
  "备选": "Alternative",
  "复制 uv 安装命令": "Copy uv install command",
  "复制 pip 安装命令": "Copy pip install command",
  "自定义 CLI 路径（可选）": "Custom CLI path (optional)",
  "留空则自动从 PATH 与常见安装目录查找": "Leave blank to auto-detect from PATH and standard install dirs",
  "认证方式": "Auth mode",
  "OAuth2（推荐，免装 gcloud）": "OAuth2 (recommended, no gcloud)",
  "ADC（gcloud 应用默认凭据）": "ADC (gcloud Application Default)",
  "保存并重新检测": "Save & recheck",
  "未检测到本机 ssh 或 ssh-keygen，请先安装 OpenSSH 客户端以建立安全隧道。":
    "Local ssh or ssh-keygen was not found. Install OpenSSH client to establish secure tunnels.",

  // Readiness strip — Auth
  "Google 账号": "Google account",
  "已登录": "Signed in",
  "未登录": "Signed out",
  "授权中": "Authorizing",
  "登录 Google Colab": "Sign in to Google Colab",
  "继续授权": "Continue sign-in",
  "退出登录": "Sign out",
  "确认退出 Google Colab 登录？运行中的云端 GPU 不会受影响。":
    "Sign out of Google Colab? Running cloud GPUs will keep running.",
  "确认退出": "Confirm sign out",
  "两步完成 Google Colab 授权": "Authorize Google Colab in 2 steps",
  "第一步：在浏览器中打开 Google 授权页并同意访问": "Step 1: Open the Google authorization page in your browser and approve access",
  "打开 Google 授权页面": "Open Google authorization",
  "复制授权链接": "Copy authorization URL",
  "正在生成授权链接…": "Generating authorization URL…",
  "第二步：复制页面显示的授权码并粘贴到下方": "Step 2: Copy the authorization code from that page and paste it below",
  "粘贴 Google 授权码…": "Paste Google authorization code…",
  "提交授权码": "Submit code",
  "正在验证授权码…": "Verifying authorization code…",
  "请先安装并配置 Colab CLI 后再登录。": "Install and configure Colab CLI before signing in.",
  "当前使用 ADC 模式，请在终端执行 gcloud auth application-default login 后刷新。":
    "Using ADC mode. Run gcloud auth application-default login in your terminal, then refresh.",

  // Readiness strip — Compute & connections
  "算力与连接": "Compute & tunnels",
  "暂无在线模型": "No active models",
  "空闲": "Idle",
  "算力单元": "compute units",
  "未读取算力余额": "Balance unavailable",

  // Live deploy banner & 5-step stepper
  "正在部署模型": "Deploying model",
  "部署完成": "Deployment ready",
  "部署失败": "Deployment failed",
  "创建运行时": "Create runtime",
  "部署模型服务": "Deploy server",
  "建立 SSH 隧道": "Open SSH tunnel",
  "探测模型接口": "Probe models",
  "接入完成": "Connected",
  "立即在对话中使用": "Use in chat now",
  "重试部署": "Retry deploy",
  "部署进度": "Deployment progress",

  // Quick deploy presets & custom drawer
  "一键部署推荐模型": "One-click recommended models",
  "选择适合你 Colab 算力等级的预设，自动创建 GPU、拉取模型并建立本机安全隧道。":
    "Pick a preset for your Colab tier to create a GPU runtime, serve the model, and open a local loopback tunnel.",
  "一键部署并接入": "Deploy & connect",
  "部署中…": "Deploying…",
  "请先登录 Google Colab": "Sign in to Colab first",
  "自定义 / 高级部署": "Custom / advanced deploy",
  "按需指定 GPU/TPU、推理引擎、任意模型 ID、端口与上下文窗口。":
    "Configure GPU/TPU, inference engine, any model ID, ports and context window.",
  "目标运行时": "Target runtime",
  "新建运行时": "New runtime",
  "复用已有运行时": "Reuse runtime",
  "选择已有运行时": "Select runtime",
  "加速器": "Accelerator",
  "高内存 (High-RAM)": "High-RAM",
  "运行时名称（可选）": "Runtime name (optional)",
  "自动生成，如 colab-qwen": "Auto-generated, e.g. colab-qwen",
  "推理引擎": "Inference engine",
  "模型 ID": "Model ID",
  "显示名称（可选）": "Display name (optional)",
  "默认使用模型 ID": "Defaults to model ID",
  "远程端口": "Remote port",
  "本机端口（可选）": "Local port (optional)",
  "自动分配": "Auto-assign",
  "上下文窗口": "Context window",
  "开始部署并接入": "Start deploy & connect",
  "请输入有效的模型 ID（仅允许字母、数字及 . _ : / @ -）":
    "Enter a valid model ID (letters, digits, and . _ : / @ - only).",
  "端口号必须在 1024 到 65535 之间": "Port must be between 1024 and 65535.",
  "上下文窗口必须是 2048 到 131072 之间的整数": "Context window must be an integer between 2048 and 131072.",
  "运行时名称仅支持字母、数字及 . _ -": "Runtime name may only contain letters, digits, and . _ -.",
  "请先选择一个已有的运行时": "Select an existing runtime first.",

  // Active models & tunnels
  "已接入的模型与隧道": "Connected models & tunnels",
  "这些模型已自动同步到会话模型选择器与「模型设置」，可直接用于对话。":
    "These models sync automatically to the chat model picker and Model settings.",
  "已连接": "Connected",
  "连接中": "Connecting",
  "已断开": "Disconnected",
  "异常": "Error",
  "在对话中使用": "Use in chat",
  "检测连通": "Probe",
  "重连隧道": "Reconnect",
  "停止并移除": "Stop & remove",
  "复制本机接口地址": "Copy local endpoint URL",
  "运行时": "Runtime",
  "本机隧道": "Local tunnel",
  "确认移除该模型接入？本机 SSH 隧道将被立即关闭。":
    "Remove this model deployment? Its local SSH tunnel will close immediately.",
  "同时关闭 Colab GPU 运行时": "Also stop the Colab GPU runtime",
  "勾选后将释放云端 GPU，避免继续消耗算力": "Release the cloud GPU so it stops consuming compute units",
  "确认移除": "Confirm remove",
  "还没有已部署的 Colab 模型": "No Colab models deployed yet",
  "从下方选择一个推荐预设，或展开自定义部署即可开始。":
    "Pick a recommended preset below or expand Custom deploy to get started.",

  // Colab runtimes
  "Colab 云端运行时": "Colab cloud runtimes",
  "随时查看并关闭闲置 GPU，避免浪费算力配额。":
    "Inspect and stop idle GPUs anytime so compute units are not wasted.",
  "新建空运行时": "New runtime",
  "创建运行时并启动": "Create runtime",
  "正在创建…": "Creating…",
  "在 Colab 中打开": "Open in Colab",
  "停止运行时": "Stop runtime",
  "确认停止此云端运行时？未保存的内存状态将丢失，关联隧道也会断开。":
    "Stop this cloud runtime? Unsaved memory state will be lost and attached tunnels will disconnect.",
  "确认停止": "Confirm stop",
  "当前没有运行中的 Colab 运行时。": "No active Colab runtimes.",
  "空闲中": "Idle",
  "执行中": "Busy",
  "待部署": "Available",
};

const FORMATS: Record<string, string> = {
  "{0} 个模型在线": "{0} active models",
  "{0} 个运行时": "{0} runtimes",
  "{0} 算力单元": "{0} compute units",
  "约 {0}/时": "~{0}/hr",
  "有效期 {0}": "Expires in {0}",
  "{0} ms": "{0} ms",
  "{0} 上下文": "{0} context",
  "包含 {0} 个模型": "{0} models available",
  "同时关闭 Colab GPU 运行时（{0}）": "Also stop Colab GPU runtime ({0})",
  "已用时 {0}": "Elapsed {0}",
};

export type Tr = {
  t: (text: string) => string;
  tf: (text: string, values: unknown[]) => string;
  locale: Locale;
  pick: (zh: string, en?: string | null) => string;
};

export function useTr(): Tr {
  const locale = useLocale();
  return {
    locale,
    t: (text) => (locale === "en" ? EN[text] ?? hostT(text) : text),
    tf: (text, values) =>
      locale === "en" && FORMATS[text]
        ? FORMATS[text]!.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? ""))
        : hostTf(text, values),
    pick: (zh, en) => (locale === "en" && en ? en : zh),
  };
}
