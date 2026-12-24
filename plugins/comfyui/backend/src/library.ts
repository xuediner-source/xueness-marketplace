/** Models, templates and extensions: what is there, what is missing, and getting it once the user agrees. */
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { describeModels, limitedAddress, limitedBy } from "./catalog.ts";
import { convertWorkflow, type Converted, type ModelHint } from "./convert.ts";
import { allowedSource, Downloads, freeSpace, joinInside, type Download, type DownloadItem } from "./downloads.ts";
import { MODEL_FILES, isFileId } from "./model-files.ts";
import type { NodeTable } from "./nodes.ts";
import { findPack, installPack, type Pack } from "./packs.ts";
import type { Installed } from "./recipes.ts";
import { archiveItem, canInstall, isVendor, offer, unpack, unpackFailure, type Offer, type UnpackState } from "./setup.ts";
import type { Studio } from "./studio.ts";
import { readTemplates, searchTemplates, type Template } from "./templates.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

/** Which loader lists which folder. The same lists decide whether a workflow is accepted. */
const LISTS: readonly (readonly [string, string, string])[] = [
  ["diffusion_models", "UNETLoader", "unet_name"], ["text_encoders", "CLIPLoader", "clip_name"], ["vae", "VAELoader", "vae_name"], ["loras", "LoraLoaderModelOnly", "lora_name"], ["checkpoints", "CheckpointLoaderSimple", "ckpt_name"],
  ["latent_upscale_models", "LatentUpscaleModelLoader", "model_name"], ["upscale_models", "UpscaleModelLoader", "model_name"], ["clip_vision", "CLIPVisionLoader", "clip_name"], ["controlnet", "ControlNetLoader", "control_net_name"], ["style_models", "StyleModelLoader", "style_model_name"], ["audio_encoders", "AudioEncoderLoader", "audio_encoder_name"], ["model_patches", "ModelPatchLoader", "name"],
];
/** Older names of the same folders. */
const ALIASES: Readonly<Record<string, string>> = { unet: "diffusion_models", clip: "text_encoders" };
const FOLDER = /^[a-z][a-z0-9_]{1,40}$/u, FILE = /^[\w][\w .()+@-]{0,180}\.(?:safetensors|sft|ckpt|pt|pth|bin)$/iu;
const tail = (name: string): string => name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);

export function installedFromTable(table: NodeTable): { installed: Installed; lists: Map<string, string[]> } {
  const lists = new Map(LISTS.map(([folder, node, input]) => [folder, (table.get(node)?.inputs.find((row) => row.name === input)?.options ?? []).map(String)]));
  // Files may sit in subfolders; ComfyUI then wants the name with its folder.
  return { lists, installed: { find: (folder, name) => lists.get(folder)?.find((item) => tail(item) === name) ?? null } };
}

export interface LookedUp { name: string; folder: string; url: string; bytes: number; sha256: string; licence: string; repo: string; gated: boolean; there: boolean; /** The family whose licence has to be read first. */ limited: string | null }

export class Library {
  private readonly studio: Studio;
  private readonly fetcher: typeof fetch;
  readonly downloads: Downloads;
  private templates: { port: number; zh: Template[]; en: Template[] } | null = null;
  private unpacking: UnpackState = { state: "idle", problem: null };
  private pack: { id: string; state: "installing" | "done" | "failed"; log: string[]; error: Dict | null } | null = null;

  constructor(studio: Studio, fetcher: typeof fetch) {
    this.studio = studio; this.fetcher = fetcher;
    this.downloads = new Downloads(() => { studio.changed(); }, fetcher);
    this.downloads.onDone = (item) => { void this.arrived(item); };
  }
  forget(): void { this.templates = null; }
  close(): void { this.downloads.close(); }
  view(): Dict { return { downloads: this.downloads.view(), unpacking: this.unpacking, pack: this.pack ? { ...this.pack, log: this.pack.log.slice(-30) } : null }; }

  private async arrived(item: Download): Promise<void> {
    if (item.folder !== "engine") { try { await this.studio.engine.client?.table(true); } catch { /* read again on next use */ } this.studio.changed(); return; }
    this.unpacking = { state: "unpacking", problem: null };
    this.studio.changed();
    try {
      const root = await unpack(item.target, join(item.target, ".."));
      this.unpacking = { state: "done", problem: null };
      this.studio.choose(root);
      await this.studio.launch(this.studio.installation()!).catch(() => undefined);
    } catch (error) { this.unpacking = { state: "failed", problem: unpackFailure(error) }; }
    this.studio.changed();
  }

  /** From the running ComfyUI, or from the folders of the installation while it is stopped. */
  async installed(fresh = false): Promise<{ installed: Installed; lists: Map<string, string[]> }> {
    const client = this.studio.engine.client;
    if (client) return installedFromTable(await client.table(fresh));
    const installation = this.studio.installation(), roots = installation ? [join(installation.data, "models"), ...installation.modelRoots] : [];
    const lists = new Map<string, string[]>();
    for (const [folder] of LISTS) {
      const names = [folder, ...Object.keys(ALIASES).filter((old) => ALIASES[old] === folder)];
      lists.set(folder, roots.flatMap((root) => names.flatMap((name) => { try { return readdirSync(join(root, name)).filter((file) => FILE.test(file)); } catch { return []; } })));
    }
    return { lists, installed: { find: (folder, name) => lists.get(folder)?.find((item) => item === name) ?? null } };
  }

  async models(fresh: boolean): Promise<Dict> {
    const { installed, lists } = await this.installed(fresh), around = await this.studio.around(installed), folder = await this.folderFor("diffusion_models").catch(() => null);
    return {
      machine: around.machine, ...describeModels(around), free: folder ? freeSpace(folder) : null, place: folder,
      files: Object.fromEntries(Object.values(MODEL_FILES).map((file) => [file.id, { ...file, there: installed.find(file.folder, file.name) !== null, limited: limitedBy(file.id)?.id ?? null }])),
      checkpoints: lists.get("checkpoints") ?? [], loras: lists.get("loras") ?? [],
    };
  }

  /** Where a new file of this kind belongs. */
  private async folderFor(kind: string): Promise<string> {
    const folder = ALIASES[kind] ?? kind;
    if (!FOLDER.test(folder)) throw new ComfyError(400, "bad_folder", "模型文件夹的名称不对", "The model folder name is not valid");
    const places = await this.studio.engine.client?.modelFolders(), known = places?.get(folder);
    if (known?.length) return known.find((path) => basename(path) === folder) ?? known[0]!;
    const installation = this.studio.installation();
    if (!installation) throw new ComfyError(409, "no_place", "还不知道 ComfyUI 装在哪里，先在「引擎」里选它的文件夹", "It is not known where ComfyUI is; choose its folder under Engine first");
    return join(installation.data, "models", folder);
  }

  /** Size, digest and licence of a file a template asks for, from Hugging Face; nothing is downloaded. */
  async lookup(hints: readonly ModelHint[]): Promise<LookedUp[]> {
    const { installed } = await this.installed();
    return Promise.all(hints.slice(0, 20).map(async (hint): Promise<LookedUp> => {
      const own = Object.values(MODEL_FILES).find((file) => file.name === hint.name && file.url === hint.url), folder = ALIASES[hint.folder] ?? hint.folder;
      const row: LookedUp = { name: hint.name, folder, url: hint.url, bytes: own?.bytes ?? 0, sha256: own?.sha256 ?? "", licence: "", repo: "", gated: false, there: installed.find(folder, hint.name) !== null, limited: limitedAddress(hint.url)?.id ?? null };
      if (!allowedSource(hint.url)) return row;
      const repo = /^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)\/resolve\//u.exec(hint.url)?.[1];
      if (!repo) return row;
      row.repo = repo;
      try {
        const [head, info] = await Promise.all([
          this.fetcher(hint.url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(15_000) }),
          this.fetcher(`https://huggingface.co/api/models/${repo}`, { signal: AbortSignal.timeout(15_000) }).then((response) => response.ok ? response.json() as Promise<unknown> : null).catch(() => null),
        ]);
        // Such a repository only gives its files to accounts that accepted its terms.
        row.gated = [401, 403].includes(head.status);
        row.bytes ||= Number(head.headers.get("x-linked-size") ?? 0) || 0;
        row.sha256 ||= /^"?([0-9a-f]{64})"?$/u.exec(head.headers.get("x-linked-etag") ?? "")?.[1] ?? "";
        const card = isDict(info) && isDict(info.cardData) ? info.cardData : {};
        row.licence = String(card.license_name ?? card.license ?? "");
      } catch { /* shown as unknown; the user decides */ }
      return row;
    }));
  }

  async download(input: Dict): Promise<Dict> {
    const ids = Array.isArray(input.files) ? input.files.filter(isFileId) : [], hints = Array.isArray(input.hints) ? input.hints.filter(isDict).map((row): ModelHint => ({ name: String(row.name ?? ""), folder: String(row.folder ?? ""), url: String(row.url ?? "") })) : [];
    if (input.confirmed !== true) throw new ComfyError(409, "confirm_first", "下载前请先确认来源、大小和许可证", "Confirm the source, size and licence before downloading");
    // A licence that leaves out whole regions has to be read first, for these files and for the same ones from a template.
    const strict = [...ids.map(limitedBy), ...hints.map((hint) => limitedAddress(hint.url))].find((row) => row?.licence.excluded);
    if (input.accepted !== true && strict) throw new ComfyError(409, "accept_licence", strict.licence.excluded!.zh, strict.licence.excluded!.en, { family: strict.id });
    const locked = ids.find((id) => MODEL_FILES[id]!.gated);
    if (locked) throw new ComfyError(409, "needs_account", `「${MODEL_FILES[locked]!.name}」要先登录 Hugging Face 同意许可证，请自己下载`, `"${MODEL_FILES[locked]!.name}" needs a Hugging Face account that accepted its licence; download it yourself`);
    for (const hint of hints) if (!FILE.test(hint.name) || !allowedSource(hint.url)) throw new ComfyError(400, "bad_source", `不能下载「${hint.name.slice(0, 80)}」：文件名或来源不在允许范围`, `"${hint.name.slice(0, 80)}" cannot be downloaded: its name or source is not allowed`);
    const looked = hints.length ? await this.lookup(hints) : [];
    const items: DownloadItem[] = await Promise.all([...ids.map((id) => MODEL_FILES[id]!), ...looked].map(async (file) => {
      const root = await this.folderFor(file.folder);
      return { name: file.name, url: file.url, bytes: file.bytes, sha256: file.sha256, folder: file.folder, target: joinInside(root, file.name) };
    }));
    if (items.length === 0) throw new ComfyError(400, "nothing_to_download", "没有要下载的文件", "There is nothing to download");
    return { started: this.downloads.add(items).length };
  }

  // -- official templates -----------------------------------------------------------------------------------
  private async templateList(language: "zh" | "en"): Promise<Template[]> {
    const client = this.studio.engine.need();
    if (this.templates?.port !== client.port) {
      const [zh, en] = await Promise.all([client.templateIndex("zh").catch(() => client.templateIndex("en")), client.templateIndex("en")]);
      this.templates = { port: client.port, zh: readTemplates(zh), en: readTemplates(en) };
    }
    return this.templates[language];
  }
  async searchTemplates(query: string, task: string | null, language: "zh" | "en"): Promise<Dict> {
    const list = await this.templateList(language), found = searchTemplates(list, query, task);
    // A search in the other language still finds things: model names are the same in both.
    return { total: list.length, templates: found.length || !query ? found : searchTemplates(await this.templateList(language === "zh" ? "en" : "zh"), query, task) };
  }
  async openTemplate(name: string): Promise<Converted & { title: string }> {
    const client = this.studio.engine.need(), template = (await this.templateList("en")).find((row) => row.name === name);
    if (!template) throw new ComfyError(404, "unknown_template", "没有这个模板", "There is no such template");
    return { ...convertWorkflow(await client.template(name), await client.table()), title: template.title };
  }

  // -- extensions -------------------------------------------------------------------------------------------
  async packFor(classTypes: readonly string[]): Promise<Dict> {
    const found = new Map<string, Pack & { nodes: string[] }>(), unknown: string[] = [];
    await Promise.all([...new Set(classTypes)].slice(0, 20).map(async (name) => {
      const pack = await findPack(name, this.fetcher);
      if (!pack) { unknown.push(name); return; }
      const row = found.get(pack.id) ?? { ...pack, nodes: [] };
      row.nodes.push(name);
      found.set(pack.id, row);
    }));
    const installation = this.studio.installation();
    return { packs: [...found.values()].map((pack) => ({ ...pack, there: installation ? existsSync(join(installation.data, "custom_nodes", pack.id)) : false })), unknown, installable: this.installable() };
  }
  /** Extensions go only into an installation this plugin can also restart. */
  private installable(): boolean { const engine = this.studio.engine; return (engine.state !== "running" || engine.own) && this.studio.installation()?.python != null; }
  async installPack(id: string, version: string, confirmed: boolean): Promise<Dict> {
    if (!confirmed) throw new ComfyError(409, "confirm_first", "扩展会在你的电脑上运行程序，安装前要先确认", "Extensions run programs on your computer; confirm before installing");
    const installation = this.studio.installation();
    if (!installation || !this.installable()) throw new ComfyError(409, "not_installable", "现在用的 ComfyUI 不是 Xueness 启动的，请在 ComfyUI 自己的管理器里安装扩展", "Xueness did not start this ComfyUI; install extensions in ComfyUI's own manager");
    if (this.pack?.state === "installing") throw new ComfyError(409, "busy", "正在装另一个扩展", "Another extension is being installed");
    const entry = { id, state: "installing" as "installing" | "done" | "failed", log: [] as string[], error: null as Dict | null };
    this.pack = entry;
    this.studio.changed();
    void installPack(id, version, installation, (line) => { entry.log.push(line.slice(0, 300)); if (entry.log.length > 200) entry.log.shift(); this.studio.changed(); }, this.fetcher)
      .then(() => { entry.state = "done"; }, (error: unknown) => { entry.state = "failed"; entry.error = error instanceof ComfyError ? error.reply()[1] : { error: String(error), errorEn: String(error) }; })
      .finally(() => { this.studio.changed(); });
    return { started: true };
  }

  // -- the official build -----------------------------------------------------------------------------------
  async engineOffer(vendor: unknown): Promise<Offer> {
    if (!canInstall()) throw new ComfyError(409, "not_here", "这个系统请用官方的安装方式", "On this system use the official ways to install");
    if (!isVendor(vendor)) throw new ComfyError(400, "bad_vendor", "请选择显卡品牌", "Choose the maker of your graphics card");
    return offer(vendor, this.studio.managedRoot, this.fetcher);
  }
  async installEngine(vendor: unknown, confirmed: boolean): Promise<Dict> {
    if (!confirmed) throw new ComfyError(409, "confirm_first", "下载前请先确认大小和位置", "Confirm the size and place before downloading");
    this.unpacking = { state: "idle", problem: null };
    return { started: this.downloads.add([archiveItem(await this.engineOffer(vendor))]).length };
  }
}
