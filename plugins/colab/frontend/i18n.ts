/**
 * Bilingual Chinese / English strings for the Colab plugin panel.
 * Follows the workbench locale via `useLocale()` and falls back to `@xueness/host`.
 */
import { t as hostT, tf as hostTf, useLocale, type Locale } from "@xueness/host";
import { fitCounts } from "../../_shared/frontend/counts";

const EN: Record<string, string> = {
  // Header & general
  "Google Colab 模型部署": "Google Colab model deployment",
  "直接连接 Colab：创建 GPU 运行时、一键部署开源模型，并通过本机 SSH 隧道接入 Xueness 对话，也供 Agent 调用。":
    "Talks to Colab directly: create GPU runtimes, deploy open models in one click and connect them to Xueness chat over a local SSH tunnel. Agents can use it too.",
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

  // Readiness strip — local tunnel tools
  "准备状态": "Readiness",
  "已就绪": "Ready",
  "本机 SSH": "Local SSH",
  "缺少 SSH": "SSH missing",
  "模型隧道需要 OpenSSH 客户端": "Model tunnels need an OpenSSH client",
  "未检测到本机 ssh 或 ssh-keygen，请先安装 OpenSSH 客户端（Windows 可在“可选功能”中启用）以建立安全隧道。":
    "Local ssh or ssh-keygen was not found. Install an OpenSSH client (on Windows enable it under Optional features) to open secure tunnels.",

  // Readiness strip — Auth
  "Google 账号": "Google account",
  "已登录": "Signed in",
  "未登录": "Signed out",
  "授权中": "Authorizing",
  "自有 OAuth 客户端": "Own OAuth client",
  "登录方式": "Sign-in methods",
  "选择下方任一登录方式": "Pick a sign-in method below",
  "退出登录": "Sign out",
  "确认退出 Google Colab 登录？运行中的云端 GPU 不会受影响。":
    "Sign out of Google Colab? Running cloud GPUs will keep running.",
  "确认退出": "Confirm sign out",
  "gcloud 应用默认凭据（ADC）": "gcloud Application Default Credentials (ADC)",
  "在终端运行下面的命令登录（需要已安装 gcloud），然后点击「重新检测」。":
    "Run the command below in a terminal (gcloud must be installed), then click Re-detect.",
  "复制 gcloud 登录命令": "Copy gcloud sign-in command",
  "重新检测": "Re-detect",
  "已找到 ADC 凭据文件": "ADC credential file found",
  "未找到可用的 ADC 凭据": "No usable ADC credentials found",
  "Xueness OAuth 客户端": "Xueness OAuth client",
  "填写你在 Google Cloud 注册的「桌面应用」OAuth 客户端。登录通过本机回环地址完成，不会借用 gcloud 的客户端。":
    "Enter a Desktop-type OAuth client you registered in Google Cloud. Sign-in completes on a loopback address; gcloud's own client is never borrowed.",
  "客户端 ID": "Client ID",
  "客户端密钥": "Client secret",
  "已保存（留空则不修改）": "Saved (leave blank to keep)",
  "登录": "Sign in",
  "打开 Google 授权页面": "Open Google authorization",
  "复制授权链接": "Copy authorization URL",
  "正在生成授权链接…": "Generating authorization URL…",
  "若授权后浏览器没有自动完成，请把地址栏里的 http://127.0.0.1 开头的完整地址粘贴到这里：":
    "If the browser did not finish by itself, paste the full address starting with http://127.0.0.1 from the address bar here:",
  "提交地址": "Submit address",
  "正在验证…": "Verifying…",
  "ADC 缺少 Colab 权限，请用上面的命令重新登录": "ADC lacks Colab permission; sign in again with the command above",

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
  "先选 Colab 的 GPU 档位，下面按质量、显存与内存的放法和上下文长度排好序；点一下就创建运行时、部署并接入。":
    "Pick a Colab GPU shape; the models below are ranked by quality, by how the weights fit in video memory and RAM, and by context length. One click creates the runtime, deploys and connects.",
  "GPU 档位": "GPU shape",
  "推荐": "Recommended",
  "高内存": "high RAM",
  "已实测": "Verified",
  "未实测": "Not tested",
  "全部在显卡": "All on the card",
  "只看前三名": "Show the top three",
  "排序 = 质量 × 放置系数 × 上下文系数。能力来自": "Ranking = quality × placement factor × context factor. Capability comes from",
  "；保留率来自量化发布者的实测、厂商数据，或按每参数位数估计。这些不是 Xueness 的实测，只有标「已实测」的在 Colab 上跑过。":
    "; the share a quantisation keeps comes from its publisher's measurements, vendor data, or an estimate from bits per weight. These are not Xueness measurements; only picks marked Verified have run on Colab.",
  "实测": "measured",
  "厂商估计": "vendor estimate",
  "按位数估计": "estimated from bits",
  "未知": "unknown",
  "Strata 还没在 Colab 上实测过；第一次启动要下载引擎和模型。": "Strata has not been tested on Colab yet; the first start downloads the engine and the model.",
  "内存够，PLE 表用 Q8（更准，多下载约 10 GB）。": "Enough RAM for the Q8 PLE table (more accurate, about 10 GB more to download).",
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
  "上下文窗口必须是 2048 到 262144 之间的整数": "Context window must be an integer between 2048 and 262144.",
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
  "质量": "Quality", "显存": "VRAM",
  "在上面的能级图里选 GPU 档位；这里按质量、显存与内存的放法和上下文长度排好序，点一下就创建运行时、部署并接入。":
    "Pick a GPU shape in the level diagram above. Models are ranked here by quality, where the weights live and context length; one click creates the runtime, deploys and connects.",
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
  "{0} GiB 显存 · {1} GiB 内存": "{0} GiB VRAM · {1} GiB RAM",
  "第 {0} 名": "Rank {0}",
  "质量 {0} = 能力 {1} × 保留 {2}%（{3}）": "Quality {0} = capability {1} × kept {2}% ({3})",
  "{0} GiB 专家放内存（会慢一些）": "{0} GiB of experts in RAM (somewhat slower)",
  "下载 {0}": "{0} download",
  "显示这一档全部 {0} 个": "Show all {0} for this shape",
  "{0} GiB": "{0} GiB", "{0} GiB 内存": "{0} GiB RAM", "{0} 上的推荐模型": "Best models on {0}",
  "能力 {0} × 保留 {1}%（{2}）": "capability {0} × kept {1}% ({2})",
  "数据日期 {0}": "Data as of {0}",
  "对话缓存用 {0} 格式，换更长的上下文。": "The conversation cache uses {0} for a longer context.",
  "Colab 没公布这一档的内存，按至少 {0} GiB 估算。": "Colab does not state this shape's RAM; at least {0} GiB is assumed.",
  "编程代理任务损失 {0}%，高于平均。": "Agentic coding loses {0}%, more than average.",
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
        ? fitCounts(FORMATS[text]!, values).replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? ""))
        : hostTf(text, values),
    pick: (zh, en) => (locale === "en" && en ? en : zh),
  };
}
