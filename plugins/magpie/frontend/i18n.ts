/**
 * Magpie's own English strings. The workbench translates only its own text, so this plugin carries the
 * translations of what it adds; anything not listed falls back to the workbench (server error texts too).
 */
import { t as hostT, tf as hostTf, useLocale, type Locale } from "@xueness/host";
import { fitCounts } from "../../_shared/frontend/counts";

const EN: Record<string, string> = {
  "Magpie 模型网关": "Magpie model gateway",
  "原版 magpie 本机网关。在这里启动它、使用它自己的控制台，并把它的模型用在 Xueness 的会话里。": "The original magpie local gateway. Start it here, use its own console, and use its models in Xueness conversations.",
  "运行状态": "Status", "已停止": "Stopped", "启动中": "Starting", "运行中": "Running", "停止中": "Stopping", "失败": "Failed",
  "启动": "Start", "停止": "Stop", "重启": "Restart", "重试启动": "Retry start", "重试": "Retry",
  "网关地址": "Gateway URL", "复制网关地址": "Copy gateway URL",
  "账号发现": "Account discovery",
  "读取你本机已登录的命令行工具账号，订阅登录也需要它；关闭后无法登录订阅账号。它和 magpie 控制台「设置 › 隐私」里的「订阅账号」是同一个开关。": "Reads the accounts your signed-in command-line tools already use, and subscription sign-ins need it too: with it off, no subscription can be signed in. It is the same switch as Subscription accounts in magpie's Settings › Privacy.",
  "最近输出": "Recent output",
  "无法读取 magpie 状态": "Could not read magpie status", "正在加载…": "Loading…", "加载失败": "Failed to load",
  "magpie 未运行": "magpie is not running", "magpie 启动失败": "magpie failed to start",
  "magpie 正在启动…": "Starting magpie…", "magpie 正在停止…": "Stopping magpie…",
  "通常需要几秒钟。": "This usually takes a few seconds.",
  "启动后即可使用 magpie 控制台，它的模型也会出现在会话的模型选择里。": "Start it to use the magpie console; its models also show up in the conversation model picker.",
  "Magpie 控制台": "Magpie console", "在 Xueness 中使用": "Use in Xueness", "magpie 控制台": "magpie console",
  "这是 magpie 原版控制台：供应商、API 密钥、登录账号、路由组、额度与用量都在这里管理。": "This is magpie's own console: manage providers, API keys, sign-in accounts, routing groups, quotas and usage here.",
  "重新载入": "Reload", "在浏览器中打开": "Open in browser", "在系统浏览器中打开 magpie 控制台": "Open the magpie console in your system browser",
  "正在打开控制台…": "Opening the console…",
  "magpie 控制台里配置的模型和路由组会出现在这里，也会出现在会话的模型选择和「模型设置」里。": "Models and routing groups set up in the magpie console show up here, in the conversation model picker and in Model settings.",
  "搜索模型": "Search models", "刷新": "Refresh",
  "还没有模型。在「Magpie 控制台」里添加供应商或登录账号后，点「刷新」。": "No models yet. Add a provider or sign in to an account in the Magpie console, then choose Refresh.",
  "没有匹配的模型。": "No matching models.", "路由组": "Routing group", "上下文窗口": "Context window", "在会话中使用": "Use in conversation",
  "使用哪一份 magpie": "Which magpie to use",
  "本机已安装的 magpie": "The magpie installed on this computer",
  "沿用你在 magpie 里已有的账号、密钥和路由组。Xueness 不会启动、关闭或修改它，更新也由它自己负责。": "Uses the accounts, keys and routing groups you already have in magpie. Xueness never starts, stops or changes it, and it updates itself.",
  "它现在没有运行。打开它之后就能选用。": "It is not running. Open it to be able to choose it.",
  "配置独立保存在 Xueness 里，账号和路由组要另外设置一次。": "Set up separately inside Xueness: accounts and routing groups have to be added once more.",
  "现在有两份 magpie 在读取同一批订阅登录，额度会各算各的。建议改用本机那份，或关闭下面的「账号发现」。": "Two magpies are reading the same subscription sign-ins, and each counts quota on its own. Use the installed one, or turn off Account discovery.",
  "跟随官方稳定版": "Follow official stable releases",
  "每天检查一次，验证官方签名后在后台下载，下次启动 magpie 时换上。新版启动不了会自动退回上一版。": "Checks once a day, downloads in the background after verifying the official signature, and switches the next time magpie starts. If a release does not start, the previous one comes back.",
  "正在下载新版…": "Downloading the new version…", "检查更新": "Check for updates",
  "请打开你安装的 magpie，或在「程序与更新」里改用 Xueness 自带的那份。": "Open the magpie you installed, or switch to Xueness's own copy under Program and updates.",
  "程序与更新": "Program and updates", "两份 magpie 在同时计算额度": "Two magpies are counting quota",
  "其余供应商": "Other providers", "未注明供应商": "Provider not named", "还没有可用的供应商": "No providers yet",
  "按供应商筛选模型": "Filter models by provider", "显示全部供应商": "Show all providers", "使用": "Use",
  "在 magpie 自己的窗口里管理": "Managed in magpie's own window",
  "供应商、密钥、账号和路由组都在你安装的 magpie 里设置，改好后回到「在 Xueness 中使用」点「刷新」。": "Set up providers, keys, accounts and routing groups in the magpie you installed, then choose Refresh under Use in Xueness.",
  // Server error texts surfaced through the panel.
  "本机的 magpie 没有运行。请先打开它，或在 Magpie 面板改用 Xueness 自带的那份": "The magpie installed on this computer is not running. Open it, or switch to Xueness's own copy in the Magpie panel",
  "没有找到正在运行的本机 magpie，请先打开它": "No running magpie was found on this computer. Open it first",
  "正在使用本机的 magpie，请在它自己的窗口里管理": "The magpie installed on this computer is in use. Manage it in its own window",
  "本机的 magpie 由它自己管理，Xueness 不会启动或关闭它": "The installed magpie manages itself; Xueness does not start or stop it",
  "检查 magpie 更新失败": "Could not check for a magpie update",
  "另一个 Xueness 进程正在启动 magpie": "Another Xueness process is starting magpie",
  "magpie 插件已停用": "The magpie plugin is disabled",
  "内置的 magpie 程序缺失": "The bundled magpie binary is missing",
  "magpie 没有在预期时间内启动": "magpie did not start within the expected time",
  "无法连接 magpie": "Could not reach magpie",
  "magpie 拒绝了请求": "magpie rejected the request",
};
const FORMATS: Record<string, string> = {
  "magpie {0}": "magpie {0}", "本机已安装的 magpie {0}": "The installed magpie {0}", "Xueness 自带的 magpie {0}": "Xueness's own magpie {0}",
  "重启以换上 {0}": "Restart to use {0}", "更新到 {0}": "Update to {0}", "{0} 已是最新": "{0} is up to date", "{0} 个模型": "{0} models",
  "{0} 个请求在路上": "{0} requests under way",
  "今天 {0} 次": "{0} today", "今天 {0} 次请求": "{0} requests today", "{0} tokens": "{0} tokens", "上下文 {0}": "{0} context",
  "{0} 等待重启后换上": "{0} is waiting for a restart", "可以更新到 {0}": "{0} is available",
};

export type Tr = { t: (text: string) => string; tf: (text: string, values: unknown[]) => string; locale: Locale };

/** Translation for the current interface language; re-renders when it changes. */
export function useTr(): Tr {
  const locale = useLocale();
  return {
    locale,
    t: text => locale === "en" ? EN[text] ?? hostT(text) : text,
    tf: (text, values) => locale === "en" && FORMATS[text]
      ? fitCounts(FORMATS[text]!, values).replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? ""))
      : hostTf(text, values),
  };
}
