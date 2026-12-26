/** Models, templates and extensions: what is there, what is missing, and getting it once the user agrees. */
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { hubAddress, hubFileUrl } from "./hub.ts";
import { describeModels, limitedAddress, limitedBy } from "./catalog.ts";
import { eyesHere, EYES_FILE } from "./eyes.ts";
import { convertWorkflow, type Converted, type ModelHint } from "./convert.ts";
import { allowedSource, Downloads, inside, roomOn, joinInside, type Download, type DownloadItem } from "./downloads.ts";
import { MODEL_FILES, isFileId, refreshFile } from "./model-files.ts";
import type { Installation } from "./locate.ts";
import type { NodeTable } from "./nodes.ts";
import { findPack, installPack, type Pack } from "./packs.ts";
import type { Installed } from "./recipes.ts";
import { archiveItem, canInstall, isVendor, offer, unpack, unpackFailure, type Offer, type UnpackState } from "./setup.ts";
import type { Studio } from "./studio.ts";
import { olderThan, readTemplates, searchTemplates, type Template } from "./templates.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

/** Which loader lists which folder. The same lists decide whether a workflow is accepted. */
const LISTS: readonly (readonly [string, string, string])[] = [
  ["diffusion_models", "UNETLoader", "unet_name"], ["text_encoders", "CLIPLoader", "clip_name"], ["vae", "VAELoader", "vae_name"], ["loras", "LoraLoaderModelOnly", "lora_name"], ["checkpoints", "CheckpointLoaderSimple", "ckpt_name"],
  ["latent_upscale_models", "LatentUpscaleModelLoader", "model_name"], ["upscale_models", "UpscaleModelLoader", "model_name"], ["clip_vision", "CLIPVisionLoader", "clip_name"], ["controlnet", "ControlNetLoader", "control_net_name"], ["style_models", "StyleModelLoader", "style_model_name"], ["audio_encoders", "AudioEncoderLoader", "audio_encoder_name"], ["model_patches", "ModelPatchLoader", "name"],
];
/** Older names of the same folders. */
const ALIASES: Readonly<Record<string, string>> = { unet: "diffusion_models", clip: "text_encoders" };
const DISK_MS = 5000;
const FOLDER = /^[a-z][a-z0-9_]{1,40}$/u, FILE = /^[\w][\w .()+@-]{0,180}\.(?:safetensors|sft|ckpt|pt|pth|bin)$/iu;
const tail = (name: string): string => name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);

export function installedFromTable(table: NodeTable): { installed: Installed; lists: Map<string, string[]> } {
  const lists = new Map(LISTS.map(([folder, node, input]) => [folder, (table.get(node)?.inputs.find((row) => row.name === input)?.options ?? []).map(String)]));
  // Files may sit in subfolders; ComfyUI then wants the name with its folder.
  return { lists, installed: { find: (folder, name) => lists.get(folder)?.find((item) => tail(item) === name) ?? null } };
}

export interface LookedUp { name: string; folder: string; url: string; bytes: number; sha256: string; licence: string; repo: string; gated: boolean; there: boolean; /** The repository does not have it any more. */ gone: boolean; /** The family whose licence has to be read first. */ limited: string | null }

export class Library {
  private readonly studio: Studio;
  private readonly fetcher: typeof fetch;
  readonly downloads: Downloads;
  /** The templates the running ComfyUI brought along. */
  private shipped: { port: number; zh: Template[]; en: Template[] } | null = null;
  /** LoRAs named by ComfyUI's own templates. Every other one goes through the LoRA market and its review. */
  private readonly vouched = new Set<string>();
  private unpacking: UnpackState = { state: "idle", problem: null };
  private pack: { id: string; state: "installing" | "done" | "failed"; log: string[]; error: Dict | null } | null = null;

  constructor(studio: Studio, fetcher: typeof fetch) {
    this.studio = studio; this.fetcher = fetcher;
    this.downloads = new Downloads(() => { studio.changed(); }, fetcher, studio.accounts.headers);
    this.downloads.onDone = (item) => { void this.arrived(item); };
  }
  private disk: { at: number; lists: Promise<Map<string, string[]>> } | null = null;
  forget(): void { this.shipped = null; this.disk = null; }
  close(): void { this.downloads.close(); }
  view(): Dict { return { downloads: this.downloads.view(), unpacking: this.unpacking, pack: this.pack ? { ...this.pack, log: this.pack.log.slice(-30) } : null }; }

  private async arrived(item: Download): Promise<void> {
    if (item.folder === "loras") { try { this.studio.loras.arrived(item); } catch { /* the file is there; it only shows as unchecked */ } }
    if (item.folder !== "engine") { try { await this.studio.engine.client?.table(true); } catch { /* read again on next use */ } this.studio.changed(); return; }
    this.unpacking = { state: "unpacking", problem: null };
    this.studio.changed();
    try {
      const root = await unpack(item.target, join(item.target, ".."));
      this.unpacking = { state: "done", problem: null };
      await this.studio.launch(await this.studio.choose(root)).catch(() => undefined);
    } catch (error) { this.unpacking = { state: "failed", problem: unpackFailure(error) }; }
    this.studio.changed();
  }

  /** From the running ComfyUI, or from the folders of the installation while it is stopped. */
  async installed(fresh = false): Promise<{ installed: Installed; lists: Map<string, string[]> }> {
    const client = this.studio.engine.client;
    if (client) return installedFromTable(await client.table(fresh));
    const lists = await this.onDisk(fresh);
    return { lists, installed: { find: (folder, name) => lists.get(folder)?.find((item) => tail(item) === name) ?? null } };
  }

  /** The model folders of a stopped ComfyUI. Asked for by several views at once, so one reading serves them all for a moment. */
  private onDisk(fresh: boolean): Promise<Map<string, string[]>> {
    if (this.disk && !fresh && Date.now() - this.disk.at < DISK_MS) return this.disk.lists;
    const read = async (): Promise<Map<string, string[]>> => {
      const installation = await this.studio.installation(), roots = installation ? [join(installation.data, "models"), ...installation.modelRoots] : [], lists = new Map<string, string[]>();
      for (const [folder] of LISTS) {
        const files: string[] = [];
        for (const root of roots) for (const name of [folder, ...Object.keys(ALIASES).filter((old) => ALIASES[old] === folder)]) files.push(...(await readdir(join(root, name), { recursive: true }).catch(() => [])).filter((file) => FILE.test(tail(file))));
        lists.set(folder, files);
      }
      return lists;
    };
    const lists = read();
    this.disk = { at: Date.now(), lists };
    return lists;
  }

  async models(fresh: boolean): Promise<Dict> {
    const { installed, lists } = await this.installed(fresh), around = await this.studio.around(installed), folder = await this.folderFor("diffusion_models").catch(() => null);
    return {
      machine: around.machine, ...describeModels(around), free: folder ? await roomOn(folder) : null, place: folder,
      files: Object.fromEntries(Object.values(MODEL_FILES).map((file) => [file.id, { ...file, gated: file.gated === true && !around.unlocked, there: installed.find(file.folder, file.name) !== null, limited: limitedBy(file.id)?.id ?? null }])),
      checkpoints: lists.get("checkpoints") ?? [], loras: (lists.get("loras") ?? []).filter((name) => !/^xueness[\\/]trial[\\/]/u.test(name)), eyes: { here: await eyesHere(this.studio), get: EYES_FILE },
    };
  }

  /** Every folder ComfyUI reads this kind of model from, the one new files belong into first. */
  async rootsFor(kind: string): Promise<string[]> {
    const folder = ALIASES[kind] ?? kind;
    if (!FOLDER.test(folder)) throw new ComfyError(400, "bad_folder", "模型文件夹的名称不对", "The model folder name is not valid");
    const told = (await this.studio.engine.client?.modelFolders())?.get(folder);
    if (told?.length) { const main = told.find((path) => basename(path) === folder) ?? told[0]!; return [main, ...told.filter((path) => path !== main)]; }
    const installation = await this.studio.installation(), names = [folder, ...Object.keys(ALIASES).filter((old) => ALIASES[old] === folder)];
    return installation ? [join(installation.data, "models"), ...installation.modelRoots].flatMap((root) => names.map((name) => join(root, name))) : [];
  }
  /** Where a new file of this kind belongs. */
  async folderFor(kind: string): Promise<string> {
    const [first] = await this.rootsFor(kind);
    if (!first) throw new ComfyError(409, "no_place", "还不知道 ComfyUI 装在哪里，先在「引擎」里选它的文件夹", "It is not known where ComfyUI is; choose its folder under Engine first");
    return first;
  }
  /** Where a file ComfyUI lists really lies. */
  async pathOf(kind: string, name: string): Promise<string | null> {
    const roots = await this.rootsFor(kind).catch(() => []), root = roots.find((path) => inside(path, join(path, name)) && existsSync(join(path, name)));
    return root ? join(root, name) : null;
  }

  /**
   * Size, digest, licence and access of these files as Hugging Face gives them now; nothing is downloaded. What the
   * catalogue says only stands in while the site is away: files are uploaded again under the same name.
   */
  async lookup(hints: readonly ModelHint[]): Promise<LookedUp[]> {
    const { installed } = await this.installed();
    return Promise.all(hints.slice(0, 20).map(async (hint): Promise<LookedUp> => {
      const own = Object.values(MODEL_FILES).find((file) => file.name === hint.name && file.url === hint.url), folder = ALIASES[hint.folder] ?? hint.folder, place = allowedSource(hint.url) ? hubAddress(hint.url) : null;
      const row: LookedUp = { name: hint.name, folder, url: hint.url, bytes: own?.bytes ?? 0, sha256: own?.sha256 ?? "", licence: "", repo: place?.repo ?? "", gated: own?.gated === true && !this.studio.accounts.has("huggingface"), there: installed.find(folder, hint.name) !== null, gone: false, limited: limitedAddress(hint.url)?.id ?? null };
      if (!place) return row;
      const { hub } = this.studio, [info, found] = await Promise.all([hub.repo(place.repo).catch(() => undefined), hub.files(place.repo, place.branch, [place.path]).catch(() => undefined)]);
      if (info) { row.repo = info.id; row.licence = info.licence.name; }
      if (info === undefined && found === undefined) return row;
      row.gated = (found === "gated" || info?.gated === true) && !this.studio.accounts.has("huggingface");
      const file = Array.isArray(found) ? found.find((item) => item.path === place.path) : undefined;
      if (file) { row.bytes = file.bytes; row.sha256 = file.sha256; if (info) row.url = hubFileUrl(info.id, place.branch, place.path); }
      else row.gone = found === "gone" || Array.isArray(found);
      return row;
    }));
  }

  async download(input: Dict): Promise<Dict> {
    const ids = Array.isArray(input.files) ? input.files.filter(isFileId) : [], hints = Array.isArray(input.hints) ? input.hints.filter(isDict).map((row): ModelHint => ({ name: String(row.name ?? ""), folder: String(row.folder ?? ""), url: String(row.url ?? "") })) : [];
    if (input.confirmed !== true) throw new ComfyError(409, "confirm_first", "下载前请先确认来源、大小和许可证", "Confirm the source, size and licence before downloading");
    // A licence that leaves out whole regions has to be read first, for these files and for the same ones from a template.
    const strict = [...ids.map(limitedBy), ...hints.map((hint) => limitedAddress(hint.url))].find((row) => row?.licence.excluded);
    if (input.accepted !== true && strict) throw new ComfyError(409, "accept_licence", strict.licence.excluded!.zh, strict.licence.excluded!.en, { family: strict.id });
    if (hints.some((hint) => !FOLDER.test(ALIASES[hint.folder] ?? hint.folder))) throw new ComfyError(400, "bad_folder", "模型文件夹的名称不对", "The model folder name is not valid");
    for (const hint of hints) if (!FILE.test(hint.name) || !allowedSource(hint.url)) throw new ComfyError(400, "bad_source", `不能下载「${hint.name.slice(0, 80)}」：文件名或来源不在允许范围`, `"${hint.name.slice(0, 80)}" cannot be downloaded: its name or source is not allowed`);
    const stray = hints.find((hint) => (ALIASES[hint.folder] ?? hint.folder) === "loras" && !this.vouched.has(`${hint.name}|${hint.url}`) && !Object.values(MODEL_FILES).some((file) => file.folder === "loras" && file.name === hint.name && file.url === hint.url));
    if (stray) throw new ComfyError(409, "review_first", `「${stray.name.slice(0, 80)}」是社区的 LoRA，要到「LoRA」页找到它，审查后再安装`, `"${stray.name.slice(0, 80)}" is a community LoRA. Find it on the LoRA page; it is installed after a review`);
    const own = ids.map((id) => MODEL_FILES[id]!), looked = await this.lookup([...own.map(({ name, folder, url }) => ({ name, folder, url })), ...hints]);
    for (const [at, id] of ids.entries()) { const { url, repo, bytes, sha256, gone } = looked[at]!; if (!gone && bytes) refreshFile(id, { url, repo, bytes, sha256 }); }
    const missing = looked.find((file) => file.gone), locked = looked.find((file) => file.gated);
    if (missing) throw new ComfyError(404, "file_gone", `「${missing.name}」已经不在原来的仓库里了，可能换了名字。到它的页面看看：${missing.repo}`, `"${missing.name}" is no longer in its repository; it may have been renamed. See its page: ${missing.repo}`);
    if (locked) throw new ComfyError(409, "needs_account", `「${locked.name}」要先登录 Hugging Face 同意许可证。填上你自己的 Access Token 就能在这里下载，也可以自己下载`, `"${locked.name}" needs a Hugging Face account that accepted its licence. Add your own access token to download it here, or download it yourself`, { site: "huggingface" });
    const items: DownloadItem[] = await Promise.all(looked.map(async (file) => {
      const root = await this.folderFor(file.folder);
      return { name: file.name, url: file.url, bytes: file.bytes, sha256: file.sha256, folder: file.folder, target: joinInside(root, file.name) };
    }));
    if (items.length === 0) throw new ComfyError(400, "nothing_to_download", "没有要下载的文件", "There is nothing to download");
    return { started: this.downloads.add(items).length };
  }

  // -- official templates -----------------------------------------------------------------------------------
  private async shippedWith(language: "zh" | "en"): Promise<Template[]> {
    const client = this.studio.engine.client;
    if (!client) return [];
    if (this.shipped?.port !== client.port) {
      const [zh, en] = await Promise.all([client.templateIndex("zh").catch(() => client.templateIndex("en")), client.templateIndex("en")]);
      this.shipped = { port: client.port, zh: readTemplates(zh), en: readTemplates(en) };
    }
    return this.shipped[language];
  }
  /** The library as it is online now, together with what the ComfyUI here brought along; either one will do. */
  async templates(language: "zh" | "en", again = false): Promise<{ rows: Template[]; at: number | null; live: boolean }> {
    const [here, told] = await Promise.all([this.shippedWith(language).catch(() => []), this.studio.community.templates(language, again)]), version = this.studio.engine.stats?.version ?? "", names = new Set(here.map((row) => row.name));
    if (!here.length && !told) throw new ComfyError(502, "library_offline", "连不上官方模板库，ComfyUI 也没有在运行", "The official template library cannot be reached, and ComfyUI is not running");
    return { at: told?.at ?? null, live: told?.live ?? false, rows: [...here, ...(told?.value ?? []).filter((row) => !names.has(row.name)).map((row) => ({ ...row, online: true, ...(version && row.minComfy && olderThan(version, row.minComfy) ? { old: true } : {}) }))] };
  }
  async searchTemplates(query: string, task: string | null, language: "zh" | "en"): Promise<Dict> {
    const { rows, at, live } = await this.templates(language), found = searchTemplates(rows, query, task);
    // A search in the other language still finds things: model names are the same in both.
    return { total: rows.length, at, live, templates: found.length || !query ? found : searchTemplates((await this.templates(language === "zh" ? "en" : "zh")).rows, query, task) };
  }
  /** The workflow of a template: the one that belongs to this ComfyUI, or the one online. */
  async workflow(name: string): Promise<unknown> { return (await this.shippedWith("en").catch(() => [])).some((row) => row.name === name) ? this.studio.engine.need().template(name) : this.studio.community.template(name); }
  async openTemplate(name: string): Promise<Converted & { title: string }> {
    const client = this.studio.engine.need(), template = (await this.templates("en")).rows.find((row) => row.name === name);
    if (!template) throw new ComfyError(404, "unknown_template", "没有这个模板", "There is no such template");
    const found = convertWorkflow(await this.workflow(name), await client.table());
    for (const model of found.models) this.vouched.add(`${model.name}|${model.url}`);
    return { ...found, title: template.title };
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
    const installation = await this.studio.installation();
    return { packs: [...found.values()].map((pack) => ({ ...pack, there: installation ? existsSync(join(installation.data, "custom_nodes", pack.id)) : false })), unknown, installable: this.installable(installation) };
  }
  /** Extensions go only into an installation this plugin can also restart. */
  private installable(installation: Installation | null): boolean { const engine = this.studio.engine; return (engine.state !== "running" || engine.own) && installation?.python != null; }
  async installPack(id: string, version: string, confirmed: boolean): Promise<Dict> {
    if (!confirmed) throw new ComfyError(409, "confirm_first", "扩展会在你的电脑上运行程序，安装前要先确认", "Extensions run programs on your computer; confirm before installing");
    const installation = await this.studio.installation(true);
    if (!installation || !this.installable(installation)) throw new ComfyError(409, "not_installable", "现在用的 ComfyUI 不是 Xueness 启动的，请在 ComfyUI 自己的管理器里安装扩展", "Xueness did not start this ComfyUI; install extensions in ComfyUI's own manager");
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
