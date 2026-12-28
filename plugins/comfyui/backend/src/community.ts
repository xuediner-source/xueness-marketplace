/**
 * What the community has at this moment: the base models each LoRA site knows, and ComfyUI's official template library
 * as it is online, which is newer than the one an installed ComfyUI brought along. Asked for when somebody looks, kept
 * for some hours, and still there from the last time when a site is away.
 */
import { Kept, type Answer, type Told } from "./kept.ts";
import type { Base, SourceId } from "./lora-types.ts";
import type { Store } from "./store.ts";
import { readTemplates, type Template } from "./templates.ts";
import { isShared, readShared, SHARED, type SharedFlows } from "./shared-flows.ts";
import { ownIdeas, readIdeas, type Ideas } from "./suggest.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

type Language = "zh" | "en";
const HOURS = 6;
const rows = (value: unknown): Dict[] => Array.isArray(value) ? value.filter(isDict) : [];
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((row): row is string => typeof row === "string") : [];

async function json(fetcher: typeof fetch, url: string, signal: AbortSignal, tag = ""): Promise<{ body: unknown; tag: string } | null> {
  const response = await fetcher(url, { signal, headers: { accept: "application/json", ...(tag ? { "if-none-match": tag } : {}) } });
  if (response.status === 304) { await response.body?.cancel(); return null; }
  if (!response.ok) { await response.body?.cancel(); throw new Error(`HTTP ${response.status}`); }
  return { body: await response.json(), tag: response.headers.get("etag") ?? "" };
}
const busiestFirst = (counts: ReadonlyMap<string, number>): Base[] => [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "en"));
const isBases = (value: unknown): value is Base[] => Array.isArray(value) && value.length > 0 && value.every((row) => isDict(row) && typeof row.name === "string" && typeof row.count === "number");

/** The names Civitai files LoRAs under, and which of them people make LoRAs for right now. */
async function civitaiBases(fetcher: typeof fetch, signal: AbortSignal): Promise<Answer<Base[]>> {
  const [names, latest] = await Promise.all([json(fetcher, "https://civitai.com/api/v1/enums", signal), json(fetcher, "https://civitai.com/api/v1/models?types=LORA&sort=Newest&limit=100", signal).catch(() => null)]);
  const listed = isDict(names?.body) ? names.body : {}, active = strings(listed.ActiveBaseModel), counts = new Map((active.length ? active : strings(listed.BaseModel)).map((name) => [name, 0]));
  if (!counts.size) throw new Error("no names");
  // Every version of a LoRA may be for another model.
  for (const model of isDict(latest?.body) ? rows(latest.body.items) : []) for (const name of new Set(rows(model.modelVersions).map((version) => version.baseModel))) if (typeof name === "string" && name) counts.set(name, (counts.get(name) ?? 0) + 1);
  counts.delete("Other");
  return { value: busiestFirst(counts) };
}
/** Hugging Face has no such list; the LoRAs people look at and upload now name their base models. */
async function hubBases(fetcher: typeof fetch, signal: AbortSignal): Promise<Answer<Base[]>> {
  const asks = [["text-to-image", "trendingScore"], ["text-to-image", "createdAt"], ["image-to-image", "trendingScore"], ["text-to-video", "trendingScore"], ["image-to-video", "trendingScore"]] as const;
  const pages = await Promise.all(asks.map(([kind, sort]) => json(fetcher, `https://huggingface.co/api/models?filter=lora&pipeline_tag=${kind}&sort=${sort}&direction=-1&limit=100`, signal).catch(() => null)));
  if (pages.every((page) => page === null)) throw new Error("no answer");
  const found = new Map<string, Set<string>>();
  for (const page of pages) for (const model of rows(page?.body)) for (const tag of strings(model.tags)) { const base = /^base_model:adapter:([\w.-]+\/[\w.-]+)$/u.exec(tag)?.[1]; if (base) found.set(base, (found.get(base) ?? new Set()).add(String(model.id))); }
  if (!found.size) throw new Error("no names");
  return { value: busiestFirst(new Map([...found].map(([name, users]) => [name, users.size]))) };
}

/** The library's own repository, and a mirror of it for places where GitHub is slow or blocked. */
const LIBRARIES = ["https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/", "https://cdn.jsdelivr.net/gh/Comfy-Org/workflow_templates@main/templates/"] as const;
/** The studio's own list of workflows worth trying, as it is in its repository now. */
const IDEAS = ["https://raw.githubusercontent.com/xuediner-source/xueness-marketplace/main/plugins/comfyui/backend/assets/workflows.json", "https://cdn.jsdelivr.net/gh/xuediner-source/xueness-marketplace@main/plugins/comfyui/backend/assets/workflows.json"] as const;
const isTemplates = (value: unknown): value is Template[] => Array.isArray(value) && value.length > 0 && value.every((row) => isDict(row) && typeof row.name === "string" && typeof row.task === "string" && Array.isArray(row.models));

export class Community {
  private readonly fetcher: typeof fetch;
  private readonly civitai: Kept<Base[]>;
  private readonly hub: Kept<Base[]>;
  private readonly lists: Readonly<Record<Language, Kept<Template[]>>>;
  private readonly shared: Kept<SharedFlows>;
  private readonly worth: Kept<Dict>;

  constructor(store: Store, fetcher: typeof fetch) {
    this.fetcher = fetcher;
    this.civitai = new Kept(store, "civitai", HOURS, (signal) => civitaiBases(fetcher, signal), isBases);
    this.hub = new Kept(store, "huggingface", HOURS, (signal) => hubBases(fetcher, signal), isBases);
    const list = (language: Language): Kept<Template[]> => new Kept(store, `templates-${language}`, HOURS, async (signal, tag) => {
      const found = await this.page(language === "zh" ? "index.zh.json" : "index.json", signal, tag);
      if (!found) return "same";
      const value = readTemplates(found.body);
      if (!value.length) throw new Error("no templates");
      return { value, tag: found.tag };
    }, isTemplates);
    this.lists = { zh: list("zh"), en: list("en") };
    this.shared = new Kept(store, "workflows", HOURS, async (signal) => ({ value: readShared((await json(fetcher, SHARED, signal))!.body) }), isShared);
    this.worth = new Kept(store, "ideas", HOURS, async (signal) => {
      let failure: unknown;
      for (const url of IDEAS) try { const { body } = (await json(this.fetcher, url, AbortSignal.any([signal, AbortSignal.timeout(8000)])))!; if (isDict(body) && readIdeas(body)) return { value: body }; } catch (error) { failure = error; }
      throw failure ?? new Error("nothing usable");
    }, (value): value is Dict => readIdeas(value) !== null);
  }
  /** One after the other, so that the mirror is only used when it is needed. */
  private async page(file: string, signal: AbortSignal, tag = ""): Promise<{ body: unknown; tag: string } | null> {
    let failure: unknown;
    for (const [at, root] of LIBRARIES.entries()) try { return await json(this.fetcher, root + file, AbortSignal.any([signal, AbortSignal.timeout(12_000)]), at === 0 ? tag : ""); } catch (error) { failure = error; }
    throw failure;
  }

  /** ModelScope mirrors the repositories of Hugging Face under the same names and gives no list of its own. */
  bases(source: SourceId, again = false): Promise<Told<Base[]> | null> { return (source === "civitai" ? this.civitai : this.hub).get(again); }
  /** The library's list as it is online; only pictures and video, and only what runs without a paid service. */
  templates(language: Language, again = false): Promise<Told<Template[]> | null> { return this.lists[language].get(again); }

  /** Workflows shared on Civitai this month. */
  workflows(again = false): Promise<Told<SharedFlows> | null> { return this.shared.get(again); }
  /** The newer of the list that came along and the one online. Nobody waits for the site: what it says counts from the next look on. */
  ideas(): Ideas {
    const own = ownIdeas(), last = this.worth.known(), newer = last && readIdeas(last);
    void this.worth.get().catch(() => null);
    return newer && newer.revision > own.revision ? newer : own;
  }

  /** One workflow of the library as it is online. */
  async template(name: string): Promise<unknown> {
    if (!/^[\w.\- ]{1,120}$/u.test(name)) throw new ComfyError(404, "unknown_template", "没有这个模板", "There is no such template");
    try { return (await this.page(`${encodeURIComponent(name)}.json`, AbortSignal.timeout(25_000)))!.body; }
    catch { throw new ComfyError(502, "library_offline", "连不上官方模板库，稍后再试", "The official template library cannot be reached; try again later"); }
  }
}
