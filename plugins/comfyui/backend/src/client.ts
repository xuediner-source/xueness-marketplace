/**
 * HTTP calls to a ComfyUI on this computer. The address is always a loopback one: ComfyUI has no sign-in of its own,
 * so the plugin never talks to one on another machine and never makes one listen beyond this computer.
 */
import { readNodes, type NodeTable } from "./nodes.ts";
import { forComfy, type Graph } from "./graph.ts";
import { readRejection } from "./troubles.ts";
import { ComfyError, isDict, type Dict, type OutputFile, type Problem } from "./types.ts";

export const DEFAULT_PORT = 8188;
const TIMEOUT_MS = 15_000;
/** Reading every node definition takes seconds on a big installation. */
const NODES_TIMEOUT_MS = 90_000;
const MAX_MEDIA_BYTES = 512 * 1024 * 1024;

export const baseUrl = (port: number): string => `http://127.0.0.1:${port}`;
export const validPort = (value: unknown): number | null => { const port = Number(value); return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null; };

export interface SystemStats {
  version: string;
  python: string;
  torch: string;
  argv: string[];
  ramTotal: number;
  ramFree: number;
  /** `vramOpen`: what other programs could have; PyTorch keeps some of what it calls free. */
  device: { name: string; type: string; vramTotal: number; vramFree: number; vramOpen: number } | null;
}

export class Rejected extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) { super(problems[0]?.text.en ?? "rejected"); this.name = "Rejected"; this.problems = problems; }
}

export const offline = (): ComfyError => new ComfyError(503, "engine_offline", "ComfyUI 没有在运行", "ComfyUI is not running");

export class ComfyClient {
  readonly port: number;
  private nodes: { at: number; table: NodeTable } | null = null;
  private loading: Promise<NodeTable> | null = null;
  /** Told when a call found nobody there. */
  onLost: () => void = () => undefined;
  constructor(port: number) { this.port = port; }

  async request(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response> {
    const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    // A connection kept from before ComfyUI was restarted fails on its first use, though ComfyUI is there again.
    for (let again = path !== "/prompt"; ; again = false) try { return await fetch(baseUrl(this.port) + path, { ...init, signal, redirect: "error" }); }
    catch (error) {
      if (init.signal?.aborted) throw error;
      if (error instanceof DOMException && error.name === "TimeoutError") throw new ComfyError(504, "engine_slow", "ComfyUI 很久没有回应", "ComfyUI took too long to answer");
      if (again && (error as { cause?: { code?: unknown } }).cause?.code !== "ECONNREFUSED") continue;
      this.onLost();
      throw offline();
    }
  }
  private async json(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<unknown> {
    const response = await this.request(path, init, timeoutMs);
    if (!response.ok) throw new ComfyError(502, "engine_error", `ComfyUI 回答了错误（HTTP ${response.status}）`, `ComfyUI answered with an error (HTTP ${response.status})`);
    try { return await response.json(); } catch { throw new ComfyError(502, "engine_error", "ComfyUI 的回答读不懂", "ComfyUI's answer could not be read"); }
  }
  private post(path: string, body: Dict): RequestInit & { path: string } { return { path, method: "POST", headers: { "content-type": "application/json", "comfy-usage-source": "xueness" }, body: JSON.stringify(body) }; }

  /** Who is on this port: ComfyUI's facts, or null for nothing or something else. */
  async probe(timeoutMs = 2500): Promise<SystemStats | null> {
    try {
      const raw = await this.json("/system_stats", {}, timeoutMs), system = isDict(raw) && isDict(raw.system) ? raw.system : null;
      if (!system || typeof system.comfyui_version !== "string") return null;
      const devices = isDict(raw) && Array.isArray(raw.devices) ? raw.devices.filter(isDict) : [], first = devices[0];
      const number = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;
      return {
        version: system.comfyui_version, python: String(system.python_version ?? "").split(" ")[0]!, torch: String(system.pytorch_version ?? ""), argv: Array.isArray(system.argv) ? system.argv.map(String) : [],
        ramTotal: number(system.ram_total), ramFree: number(system.ram_free),
        device: first ? { name: String(first.name ?? "").replace(/^cuda:\d+\s*/u, "").replace(/\s*:\s*\w+$/u, ""), type: String(first.type ?? ""), vramTotal: number(first.vram_total), vramFree: number(first.vram_free), vramOpen: Math.max(0, number(first.vram_free) - number(first.torch_vram_free)) } : null,
      };
    } catch { return null; }
  }

  /** Node definitions, read once and again when asked (after a download, an installed node pack or a refresh). */
  async table(fresh = false): Promise<NodeTable> {
    if (!fresh && this.nodes) return this.nodes.table;
    this.loading ??= (async () => {
      try {
        const table = readNodes(await this.json("/object_info", {}, NODES_TIMEOUT_MS));
        this.nodes = { at: Date.now(), table };
        return table;
      } finally { this.loading = null; }
    })();
    return this.loading;
  }
  get cachedTable(): NodeTable | null { return this.nodes?.table ?? null; }
  /** When they were read; whoever showed something made of them looks again when this changes. */
  get readAt(): number | null { return this.nodes?.at ?? null; }

  /** Folders ComfyUI reads models from, with their real places on disk; empty when this version does not say. */
  async modelFolders(): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    try {
      const raw = await this.json("/experiment/models");
      if (Array.isArray(raw)) for (const row of raw.filter(isDict)) if (typeof row.name === "string" && Array.isArray(row.folders)) out.set(row.name, row.folders.map(String));
    } catch { /* older versions have no such route */ }
    return out;
  }
  async files(folder: string): Promise<string[]> {
    const raw = await this.json(`/models/${encodeURIComponent(folder)}`);
    return Array.isArray(raw) ? raw.map(String) : [];
  }

  /** Queue a workflow under an id chosen here, so its events can be told apart from the first moment. */
  async submit(graph: Graph, id: string, clientId: string, front = false): Promise<void> {
    // Its first call of a restarted ComfyUI must not be the one that cannot be repeated.
    if (!await this.probe(8000)) throw offline();
    const { path, ...init } = this.post("/prompt", { prompt: forComfy(graph), prompt_id: id, client_id: clientId, ...(front ? { front: true } : {}), extra_data: { preview_method: "auto" } });
    const response = await this.request(path, init, 60_000);
    const body: unknown = await response.json().catch(() => null);
    if (response.status === 400) throw new Rejected(readRejection(body, graph));
    if (!response.ok) throw new ComfyError(502, "engine_error", `ComfyUI 没有接受任务（HTTP ${response.status}）`, `ComfyUI did not take the job (HTTP ${response.status})`);
    if (isDict(body) && typeof body.prompt_id === "string" && body.prompt_id !== id) throw new ComfyError(502, "engine_old", "这个 ComfyUI 版本太旧，请先更新", "This ComfyUI is too old; please update it");
  }

  async queue(): Promise<{ running: string[]; pending: string[] }> {
    const raw = await this.json("/queue"), ids = (rows: unknown): string[] => Array.isArray(rows) ? rows.flatMap((row) => Array.isArray(row) && typeof row[1] === "string" ? [row[1]] : []) : [];
    return isDict(raw) ? { running: ids(raw.queue_running), pending: ids(raw.queue_pending) } : { running: [], pending: [] };
  }
  /** The finished record of one job, or null while it is not finished (or was forgotten). */
  async history(id: string): Promise<Dict | null> {
    const raw = await this.json(`/history/${encodeURIComponent(id)}`);
    return isDict(raw) && isDict(raw[id]) ? raw[id] : null;
  }

  /** Stop one job, running or waiting, without touching the others. */
  async cancel(id: string): Promise<void> {
    const modern = this.post(`/api/jobs/${encodeURIComponent(id)}/cancel`, {}), { path, ...init } = modern;
    const response = await this.request(path, init);
    if (response.ok) return;
    const { running } = await this.queue();
    const older = running.includes(id) ? this.post("/interrupt", { prompt_id: id }) : this.post("/queue", { delete: [id] }), { path: target, ...rest } = older;
    await this.request(target, rest);
  }
  async freeMemory(): Promise<void> { const { path, ...init } = this.post("/free", { unload_models: true, free_memory: true }); await this.request(path, init); }

  /** `folder`: where in ComfyUI's input folder it goes. */
  async upload(name: string, bytes: Uint8Array, mime: string, folder = "xueness"): Promise<string> {
    const form = new FormData();
    form.append("image", new Blob([new Uint8Array(bytes)], { type: mime }), name);
    form.append("subfolder", folder);
    form.append("type", "input");
    const raw = await this.json("/upload/image", { method: "POST", body: form }, 120_000);
    if (!isDict(raw) || typeof raw.name !== "string") throw new ComfyError(502, "engine_error", "图片没有传进 ComfyUI", "The file did not reach ComfyUI");
    return typeof raw.subfolder === "string" && raw.subfolder ? `${raw.subfolder}/${raw.name}` : raw.name;
  }
  /** `small`: as a light copy to look at, where ComfyUI can make one. */
  async media(file: OutputFile, signal?: AbortSignal, small = false): Promise<{ bytes: Buffer; type: string }> {
    const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type, ...(small ? { preview: "webp;88" } : {}) });
    const response = await this.request(`/view?${query.toString()}`, signal ? { signal } : {}, 120_000);
    if (response.status === 404) throw new ComfyError(404, "result_gone", "结果文件已经不在了", "The result file is no longer there");
    if (!response.ok) throw new ComfyError(502, "engine_error", `读不到结果（HTTP ${response.status}）`, `The result could not be read (HTTP ${response.status})`);
    if (Number(response.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES) throw new ComfyError(413, "result_too_large", "结果文件太大，请在文件夹里打开", "The result is too large to show here; open it from its folder");
    return { bytes: Buffer.from(await response.arrayBuffer()), type: response.headers.get("content-type") ?? "application/octet-stream" };
  }
  async templateIndex(language: "zh" | "en"): Promise<unknown> { return this.json(language === "zh" ? "/templates/index.zh.json" : "/templates/index.json", {}, 30_000); }
  async template(name: string): Promise<unknown> { return this.json(`/templates/${encodeURIComponent(name)}.json`, {}, 30_000); }
}

const IMAGE = /\.(?:png|jpe?g|webp|gif|avif|bmp)$/iu, VIDEO = /\.(?:mp4|webm|mov|mkv|m4v)$/iu, AUDIO = /\.(?:mp3|wav|flac|ogg|opus|m4a)$/iu;
export const mediaKind = (filename: string): OutputFile["media"] => VIDEO.test(filename) ? "video" : IMAGE.test(filename) ? "image" : AUDIO.test(filename) ? "audio" : "other";

/** Files in one node's or a whole job's outputs; saved results before temporary previews. */
export function readOutputs(outputs: unknown): OutputFile[] {
  const files: OutputFile[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (isDict(value)) {
      if (typeof value.filename === "string") {
        const file: OutputFile = { filename: value.filename, subfolder: typeof value.subfolder === "string" ? value.subfolder : "", type: typeof value.type === "string" ? value.type : "output", media: mediaKind(value.filename) };
        if (!files.some((known) => known.filename === file.filename && known.subfolder === file.subfolder && known.type === file.type)) files.push(file);
      } else Object.values(value).forEach(visit);
    }
  };
  visit(outputs);
  const saved = files.filter((file) => file.type === "output");
  return saved.length ? saved : files;
}
