/** Workflows from files: JSON, or the copy ComfyUI hides in the pictures it saves. */
import type { Graph } from "./api";

const latin = new TextDecoder("latin1"), utf8 = new TextDecoder();

/** Text blocks of a PNG (tEXt, and iTXt without compression). */
export function pngTexts(bytes: Uint8Array): Map<string, string> {
  const found = new Map<string, string>(), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || view.getUint32(0) !== 0x89504e47) return found;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at), kind = latin.decode(bytes.subarray(at + 4, at + 8)), data = bytes.subarray(at + 8, at + 8 + length);
    if (at + 12 + length > bytes.length) break;
    const end = data.indexOf(0);
    if (kind === "tEXt" && end > 0) found.set(latin.decode(data.subarray(0, end)), utf8.decode(data.subarray(end + 1)));
    if (kind === "iTXt" && end > 0 && data[end + 1] === 0) { const language = data.indexOf(0, end + 3), translated = data.indexOf(0, language + 1); if (translated > 0) found.set(latin.decode(data.subarray(0, end)), utf8.decode(data.subarray(translated + 1))); }
    if (kind === "IEND") break;
    at += 12 + length;
  }
  return found;
}
/** WebP keeps it in EXIF as `prompt:{…}` and `workflow:{…}`. */
function webpTexts(bytes: Uint8Array): Map<string, string> {
  const text = utf8.decode(bytes.subarray(Math.max(0, bytes.length - 4_000_000))), found = new Map<string, string>();
  for (const name of ["workflow", "prompt"]) {
    const start = text.lastIndexOf(`${name}:{`);
    if (start < 0) continue;
    const from = start + name.length + 1, end = text.indexOf("\0", from);
    found.set(name, text.slice(from, end < 0 ? undefined : end));
  }
  return found;
}

export class NoWorkflow extends Error {
  payload = { error: "这个文件里没有工作流。ComfyUI 保存的原图才带着它，聊天软件转发过的通常已经去掉了", errorEn: "This file carries no workflow. Only ComfyUI's original pictures do; copies sent through chat apps have usually lost it" };
  constructor() { super("这个文件里没有工作流。ComfyUI 保存的原图才带着它，聊天软件转发过的通常已经去掉了"); }
}

/** Stands in for a prompt that has not been written yet, so a recipe's workflow can be shown. */
export const NO_WORDS = " ·";
export const withoutStandIn = (graph: Graph): Graph => Object.fromEntries(Object.entries(graph).map(([id, node]) => [id, { ...node, inputs: Object.fromEntries(Object.entries(node.inputs).map(([key, value]) => [key, value === NO_WORDS ? "" : value])) }]));

export async function readWorkflowFile(file: File): Promise<unknown> {
  const parse = (text: string): unknown => { try { return JSON.parse(text.replace(/^\uFEFF/u, "")); } catch { throw new NoWorkflow(); } };
  if (!file.type.startsWith("image/")) return parse(await file.text());
  const bytes = new Uint8Array(await file.arrayBuffer()), texts = file.type === "image/webp" ? webpTexts(bytes) : pngTexts(bytes);
  // The API form runs exactly as the picture was made; the editor form is the fallback.
  const text = texts.get("prompt") ?? texts.get("workflow");
  if (!text) throw new NoWorkflow();
  return parse(text);
}

export function saveText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" })), link = document.createElement("a");
  link.href = url; link.download = name.replace(/[\\/:*?"<>|]/gu, "_"); link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
