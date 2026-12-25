/**
 * The models LoRAs can be looked for: the studio's own families, and every base model a community site knows right
 * now, whether the studio has heard of it or not. Which of them a file really belongs to is measured (lora-fit.ts).
 */
import { RECIPES } from "./catalog.ts";
import { FAMILIES } from "./families.ts";
import { fitOf, goodFit, Shapes, type Fit, type Shape } from "./lora-fit.ts";
import type { Layer } from "./lora-file.ts";
import { loraFamilies, namedAfter, namesOf } from "./lora-bases.ts";
import { mtimeOf, sizeOf } from "./lora-notes.ts";
import { BASE, SOURCES, type Base, type Measured, type SiteNews, type SourceId, type Target } from "./lora-types.ts";
import { MODEL_FILES } from "./model-files.ts";
import { defaults, resolveParts, type Installed } from "./recipes.ts";
import type { Studio } from "./studio.ts";
import { ComfyError } from "./types.ts";
import { publicAddress } from "./web.ts";

const DRAWING = ["diffusion_models", "checkpoints"] as const, OWN = 6, BEST: readonly Fit[] = ["fits", "likely", "unclear", "other"];
const isRepo = (name: string): boolean => /^[\w-][\w.-]*\/[\w-][\w.-]*$/u.test(name);
const tail = (name: string): string => name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
/** A model file to measure against: on this computer, or where it is published. */
interface Model { name: string; path: string | null; url: string | null }

export class LoraTargets {
  private readonly studio: Studio;
  private readonly shapes: Shapes;
  constructor(studio: Studio, fetcher: typeof fetch) { this.studio = studio; this.shapes = new Shapes(fetcher); }

  private async live(source: SourceId): Promise<readonly Base[] | null> { return (await this.studio.community.bases(source))?.value ?? null; }
  private async here(): Promise<{ installed: Installed; own: { folder: string; name: string }[] } | null> {
    try {
      const { installed, lists } = await this.studio.library.installed(), known = new Set(Object.values(MODEL_FILES).map((file) => file.name));
      return { installed, own: DRAWING.flatMap((folder) => (lists.get(folder) ?? []).filter((name) => !known.has(tail(name))).map((name) => ({ folder, name }))) };
    } catch { return null; }
  }
  /** Stands for the models that are here now; empty when there are none. */
  async modelsHere(): Promise<string> {
    const here = await this.here();
    if (!here) return "";
    const known = loraFamilies().filter((id) => this.ready(id, here.installed));
    return [...known, ...here.own.map((row) => row.name)].join("|");
  }
  private ready(family: string, installed: Installed | undefined): boolean {
    return installed !== undefined && RECIPES.some((recipe) => { if (recipe.family !== family || !recipe.takesLora) return false; try { return resolveParts(recipe, defaults(recipe), installed).missing.length === 0; } catch { return false; } });
  }

  /** Models on this computer first: a LoRA is of no use without its model. `again`: ask the sites now. */
  async list(again = false): Promise<{ targets: Target[]; news: Record<SourceId, SiteNews> }> {
    const [civitai, hub, here] = await Promise.all([this.studio.community.bases("civitai", again), this.studio.community.bases("huggingface", again), this.here()]);
    const told = { civitai, huggingface: hub, modelscope: hub }, taken = new Set<string>(), targets: Target[] = [];
    for (const id of loraFamilies()) {
      const sources = SOURCES.filter((source) => { const names = namesOf(id, source, told[source]?.value ?? null); for (const name of names) taken.add(name.toLowerCase()); return names.length > 0; });
      if (sources.length) targets.push({ id, name: FAMILIES[id]!.name, group: this.ready(id, here?.installed) ? "here" : "studio", sources, file: null, busy: 0 });
    }
    const site = (rows: readonly Base[], sources: SourceId[]): Target[] => rows.filter((row) => !taken.has(row.name.toLowerCase())).map((row) => {
      const file = here?.own.find((item) => namedAfter(item.name, row.name))?.name ?? null;
      return { id: BASE + row.name, name: isRepo(row.name) ? `${tail(row.name)} · ${row.name.split("/")[0]}` : row.name, group: file ? "here" : "community", sources, file, busy: row.count };
    });
    targets.push(...site(civitai?.value ?? [], ["civitai"]), ...site(hub?.value ?? [], ["huggingface", "modelscope"]));
    const rank = { here: 0, studio: 1, community: 2 }, news = (source: SourceId): SiteNews => ({ at: told[source]?.at ?? null, live: told[source]?.live ?? false });
    return { targets: targets.sort((a, b) => rank[a.group] - rank[b.group]), news: { civitai: news("civitai"), huggingface: news("huggingface"), modelscope: news("modelscope") } };
  }

  /** A base model need not be on today's list: lists change, and a LoRA that is here stays. */
  async find(value: unknown): Promise<Target> {
    const id = typeof value === "string" ? value.trim().slice(0, 160) : "", name = id.startsWith(BASE) ? id.slice(BASE.length).trim() : "";
    if (/^[\p{L}\p{N}][\p{L}\p{N} .+()/_-]{0,119}$/u.test(name)) {
      const own = (await this.here())?.own.find((item) => namedAfter(item.name, name));
      return { id: BASE + name, name: isRepo(name) ? tail(name) : name, group: own ? "here" : "community", sources: isRepo(name) ? ["huggingface", "modelscope"] : ["civitai"], file: own?.name ?? null, busy: 0 };
    }
    if (!loraFamilies().includes(id)) throw new ComfyError(400, "unknown_target", "没有这个模型，请重新选一个", "There is no such model; choose again");
    const sources: SourceId[] = [];
    for (const source of SOURCES) if (namesOf(id, source, await this.live(source)).length) sources.push(source);
    return { id, name: FAMILIES[id]!.name, group: this.ready(id, (await this.here())?.installed) ? "here" : "studio", sources, file: null, busy: 0 };
  }
  /** What to ask this site for. */
  async names(target: Target, source: SourceId): Promise<string[]> {
    return target.id.startsWith(BASE) ? target.sources.includes(source) ? [target.id.slice(BASE.length)] : [] : namesOf(target.id, source, await this.live(source));
  }
  /** What a page says about the wanted model: that it is for it, that it is for another one, or nothing. */
  async claim(card: { source: SourceId; bases: readonly string[]; families: readonly string[] }, target: Target): Promise<"yes" | "no" | "unsaid"> {
    if (!card.bases.length && !card.families.length) return "unsaid";
    const said = new Set(card.bases.map((name) => name.toLowerCase()));
    return card.families.includes(target.id) || (await this.names(target, card.source)).some((name) => said.has(name.toLowerCase())) ? "yes" : "no";
  }

  /** The files a family draws with: the ones here, else the official one. Own checkpoints count where a recipe takes them. */
  private async models(family: string, here: Awaited<ReturnType<LoraTargets["here"]>>, away: boolean): Promise<Model[]> {
    const out: Model[] = [];
    for (const recipe of RECIPES.filter((row) => row.family === family && row.takesLora)) {
      const { used } = resolveParts(recipe, defaults(recipe), here?.installed ?? { find: () => null });
      for (const file of used.map((id) => MODEL_FILES[id]!).filter((row) => (DRAWING as readonly string[]).includes(row.folder))) {
        const name = here?.installed.find(file.folder, file.name), path = name ? await this.studio.library.pathOf(file.folder, name) : null;
        if (path) return [{ name: file.name, path, url: null }];
        if (!out.length && !file.gated) out.push({ name: file.name, path: null, url: file.url });
      }
      const mine: Model[] = [];
      if (recipe.takesCheckpoint) for (const item of here?.own.filter((row) => row.folder === "checkpoints").slice(0, OWN) ?? []) { const path = await this.studio.library.pathOf(item.folder, item.name); if (path) mine.push({ name: tail(item.name), path, url: null }); }
      if (mine.length) return mine;
    }
    return away ? out : [];
  }
  private shape({ path, url }: Model): Promise<Shape | null> { return path ? this.shapes.local(path, `${sizeOf(path)}|${mtimeOf(path)}`) : url && publicAddress(url) ? this.shapes.remote(url) : Promise.resolve(null); }

  /**
   * The layers against the wanted model's own file, the best of several. Null when there is none that can be read. A
   * base model of the community that is not here is most often made from one the studio draws with; that much is told.
   */
  async measure(layers: readonly Layer[], target: Target): Promise<Measured | null> {
    const here = await this.here(), own = target.file ? here?.own.find((item) => item.name === target.file) : undefined, path = own ? await this.studio.library.pathOf(own.folder, own.name) : null;
    const against = async (models: readonly Model[], kind: string | null): Promise<Measured[]> => {
      const seen: Measured[] = [];
      for (const model of models) { const shape = await this.shape(model); if (shape) seen.push({ fit: fitOf(layers, shape), model: model.name, here: model.path !== null, kind }); }
      return seen.sort((a, b) => BEST.indexOf(a.fit) - BEST.indexOf(b.fit));
    };
    if (path) return (await against([{ name: tail(own!.name), path, url: null }], null))[0] ?? null;
    if (!target.id.startsWith(BASE)) return (await against(await this.models(target.id, here, true), null))[0] ?? null;
    for (const id of new Set(RECIPES.filter((recipe) => recipe.takesCheckpoint && recipe.takesLora).map((recipe) => recipe.family))) { const [best] = await against(await this.models(id, here, true), id); if (best && goodFit(best.fit)) return best; }
    return null;
  }
  /** Families on this computer whose model has these layers. A sure fit counts before a likely one. */
  async homes(layers: readonly Layer[]): Promise<string[]> {
    const here = await this.here(), found: { id: string; sure: boolean }[] = [];
    for (const id of loraFamilies()) for (const model of await this.models(id, here, false)) { const shape = await this.shape(model), fit = shape ? fitOf(layers, shape) : "unclear"; if (goodFit(fit)) found.push({ id, sure: fit === "fits" }); }
    return [...new Set((found.some((row) => row.sure) ? found.filter((row) => row.sure) : found).map((row) => row.id))];
  }
}
