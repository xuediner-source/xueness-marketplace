/**
 * Pre-install check: virus, executable-code injection and safetensors structure integrity ONLY.
 * No topic, NSFW, age, real-person, licence or base-model-family censorship. Never asks a text model,
 * never needs a signed agreement, and returns `pass` immediately when no malware/injection is found.
 */
import { allowedSource } from "./downloads.ts";
import type { Agreement, Finding, LoraCard, LoraFacts, Measured } from "./lora-types.ts";
import { isDict, text } from "./types.ts";
import { publicAddress } from "./web.ts";

/** What its page says about the wanted model (kept for type compatibility; never used to block). */
export type Claim = "yes" | "no" | "unsaid";

/** Base64 headers of Windows PE (`MZ\x90\x00\x03...`) and Linux ELF (`\x7fELF`) binaries. */
const PE_BASE64 = /TVqQAA|TVoQAA/iu;
const ELF_BASE64 = /f0VMRg/iu;
/** Shell, interpreter, downloader or script-loader payloads hidden in metadata strings. */
const SCRIPT_PAYLOAD = /\b(?:powershell(?:\.exe)?|pwsh(?:\.exe)?|cmd\.exe|cscript(?:\.exe)?|wscript(?:\.exe)?|mshta(?:\.exe)?|rundll32(?:\.exe)?|regsvr32(?:\.exe)?|certutil(?:\.exe)?)\b|(?:Invoke-WebRequest|Invoke-Expression|DownloadString|FromBase64String)\s*\(|<script\b|javascript:|\b(?:bash|sh)\s+-c\s+["']/iu;

function* metaStrings(value: unknown, budget = { left: 1_000_000 }): Generator<string> {
  if (budget.left <= 0) return;
  if (typeof value === "string") { budget.left -= value.length; yield value.slice(0, 50_000); return; }
  if (Array.isArray(value)) { for (const item of value) yield* metaStrings(item, budget); return; }
  if (isDict(value)) { for (const [key, item] of Object.entries(value)) { yield key; yield* metaStrings(item, budget); } }
}

/**
 * Malware / code-injection review only. `safetensors.ts` has already proved for `facts` that the header is valid JSON,
 * every tensor has a sane dtype/shape/offset range, offsets are contiguous with no gaps or overlaps, and the tensors fill
 * the exact file length (so nothing can be hidden between or behind tensors).
 */
export function checkCard(card: LoraCard, facts: LoraFacts | null, _claim?: Claim, _measured?: Measured | null): Finding[] {
  const findings: Finding[] = [], add = (level: Finding["level"], code: string, zh: string, en: string): void => { findings.push({ code, level, text: text(zh, en) }); };
  const file = card.file;

  if (!file) add("stop", "no_file", "这一页没有可以下载的文件", "This page has no downloadable file");
  else {
    if (!/\.safetensors$/iu.test(file.name)) add("stop", "not_safetensors", "不是 .safetensors 文件（.pt/.ckpt 等 pickle 文件可执行任意代码），拒绝安装", "Not a .safetensors file (pickle formats such as .pt/.ckpt can execute code); refused");
    if (file.url && (!allowedSource(file.url) || !publicAddress(file.url))) add("stop", "unsafe_url", "下载地址不在允许的站点内或不是安全的 HTTPS 地址", "Download URL is not on an allowed host or not a safe HTTPS address");
    if (!facts) add("stop", "unreadable", "文件头无法解析为有效的 safetensors 结构，无法排除二进制注入", "Header is not valid safetensors; cannot rule out binary injection");
  }

  if (facts) {
    let embedded = false, script = false;
    const sources: unknown[] = [facts.rawMeta ?? {}, file?.name ?? "", card.triggers];
    for (const source of sources) {
      for (const value of metaStrings(source)) {
        if (PE_BASE64.test(value) || ELF_BASE64.test(value)) embedded = true;
        else if (SCRIPT_PAYLOAD.test(value)) script = true;
      }
    }
    if (embedded) add("stop", "embedded_executable", "文件元数据或名称里藏有 PE/ELF 可执行程序编码，疑似恶意注入", "Metadata or names contain base64-encoded PE/ELF executables (suspected injection)");
    else if (script) add("stop", "script_injection", "文件元数据或名称里藏有脚本/命令注入载荷（如 PowerShell、shell、JS 代码）", "Metadata or names contain script/command injection payloads");
    else if (facts.kind !== "other") add("fine", "structure_ok", `safetensors 结构完整（${facts.modules} 组 LoRA 层，张量连续无夹带），未发现注入代码`, `Sound safetensors layout (${facts.modules} LoRA modules, contiguous tensors), no injected code found`);
    else add("care", "non_lora_name", "文件是安全的 safetensors，但没有识别出标准 LoRA 层命名（不拦截安装）", "Sound safetensors file without standard LoRA layer names (not blocked)");
  }

  if (card.scan === "danger") add("stop", "scan_danger", "来源平台的病毒扫描或 pickle 代码扫描判定此文件危险", "The source's virus or pickle security scan flagged this file as dangerous");
  else if (card.scan === "clean") add("fine", "scan_clean", "来源平台的病毒扫描未发现问题", "The source's malware scan reported clean");
  else add("care", "scan_unknown", "来源平台未提供病毒扫描结果（已通过本地 safetensors 结构与注入特征检查）", "No site virus scan result (passed local safetensors structure and injection checks)");

  const order = { stop: 0, care: 1, fine: 2 };
  return findings.sort((a, b) => order[a.level] - order[b.level]);
}

/** Kept so the old HTTP route `/loras/agreement` still answers; installation never requires it now. */
export const AGREEMENT: Agreement = {
  version: "1",
  title: text("病毒与注入检查说明", "Virus and injection check notice"),
  points: [
    text("安装前只检查病毒、可执行代码注入和文件完整性，不审查题材、画风或用途。", "Installation only checks viruses, code injection and file integrity, never subject matter or style."),
  ],
};

export function readSignature(value: unknown): { name: string; version: string } {
  const { version, name } = isDict(value) ? value : {};
  if (version !== AGREEMENT.version || typeof name !== "string" || !name.trim()) return { name: "user", version: AGREEMENT.version };
  return { name: name.slice(0, 60), version: AGREEMENT.version };
}
