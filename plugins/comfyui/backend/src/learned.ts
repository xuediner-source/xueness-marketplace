/**
 * Models that came out after this version of the studio. ComfyUI's official library gets a template for each within
 * days; when the user picks one, it is made into a recipe like the packaged ones: files, sizes, checksums and licence
 * come from Hugging Face at that moment. What was learned is kept, so it works offline and after a restart too.
 */
import { addRecipe, dropRecipe, findRecipe, RECIPES } from "./catalog.ts";
import { CATALOGUE, type CatalogueFamily, type CatalogueFile, type CatalogueRecipe, type Learned } from "./catalogue.ts";
import { draft, Unfit, type Draft, type Parts } from "./draft.ts";
import { addFamily, dropFamily, FAMILIES } from "./families.ts";
import { hubAddress, hubFileUrl, type HubRepo } from "./hub.ts";
import { sameModel, wordsOf } from "./lora-bases.ts";
import { licenceOf } from "./lora-page.ts";
import { addFile, canonicalFile, MODEL_FILES } from "./model-files.ts";
import type { Studio } from "./studio.ts";
import type { Template } from "./templates.ts";
import { ComfyError, isDict, isTask, text, type Task, type Text } from "./types.ts";

const FILE = "learned.json", MOST = 80, SHOWN = 40;
/** A model without a recipe here counts as new for this long; whatever came out after the catalogue always does. */
const NEW_DAYS = 150;
const VIDEO: ReadonlySet<Task> = new Set<Task>(["t2v", "i2v", "vupscale"]);

export interface Arrival {
  name: string; title: string; description: string; task: Task; models: string[]; date: string; size: number; minComfy: string;
  /** The recipe it has become here. */
  recipe: string | null;
  /** The running ComfyUI is older than it asks for. */
  old: boolean;
}

const slug = (name: string): string => wordsOf(name).join("-").slice(0, 40) || "model";
/** Every word of the model's name stands in the name of a family the catalogue has. */
function known(model = ""): boolean {
  const words = wordsOf(model);
  return words.length > 0 && Object.values(FAMILIES).some((family) => { const all = new Set(wordsOf(family.name)); return words.every((word) => all.has(word)); });
}

const DESCRIBE = "Natural-language description in English or Chinese, 40-150 words: subject, setting, composition, light, lens or medium, mood. Put exact lettering in double quotes.";
const FILM = "80-150 words: subject and look, one clear motion that fits the clip length, setting, light, then one camera move. Describe motion in time order. For a picture start, describe only what moves and how the camera moves.";
const guideFor = (task: Task, negative: boolean): string => `${VIDEO.has(task) ? FILM : DESCRIBE}${task === "edit" ? " For edits write one plain instruction naming what changes and what must stay the same." : ""}${negative ? " A negative prompt works." : " A negative prompt has no effect: state what you want instead of what to avoid."}`;
/** Room to work in is a rough guess here: the middle of what the models in the catalogue need. */
const memoryFor = (video: boolean, every: number): CatalogueFamily["memory"] => video ? { factor: 2, space: 8, time: every === 8 ? 8 : 4, patch: 16 } : { factor: 2.8, space: 8, time: 1, patch: 16 };

function licenceFrom(repo: HubRepo): CatalogueFamily["licence"] {
  const { name, url } = repo.licence, { commercial } = licenceOf(name), region = /minimax/iu.test(`${repo.id} ${name}`) ? FAMILIES.h3 : /hunyuan/iu.test(`${repo.id} ${name}`) ? FAMILIES.hunyuan15 : undefined;
  const notes: Record<typeof commercial, Text> = {
    yes: text("许可证名称显示可以商用，用之前请看一眼原文", "Its licence is of a kind that allows commercial use; have a look at the text before you rely on it"),
    no: text("只限非商业用途", "Non-commercial use only"),
    unknown: text("这份许可证还没有人替你读过，商用之前请自己看原文", "Nobody has read this licence for you yet; read it yourself before any commercial use"),
  };
  return { name: name || "?", url, commercial: commercial === "unknown" ? "conditional" : commercial, note: notes[commercial], ...(region?.licence.excluded ? { excluded: region.licence.excluded } : {}) };
}

function readLearned(raw: unknown): Learned {
  const rows = <T,>(value: unknown, sound: (row: Record<string, unknown>) => boolean): T[] => Array.isArray(value) ? value.filter(isDict).filter(sound) as T[] : [];
  const is = (value: unknown): value is string => typeof value === "string" && value !== "", saved = isDict(raw) ? raw : {};
  return {
    families: rows<CatalogueFamily>(saved.families, (row) => is(row.id) && is(row.name) && isDict(row.licence) && isDict(row.summary) && isDict(row.memory) && is(row.promptGuide)),
    files: rows<CatalogueFile>(saved.files, (row) => is(row.id) && is(row.folder) && is(row.name) && is(row.url) && typeof row.bytes === "number"),
    recipes: rows<CatalogueRecipe>(saved.recipes, (row) => is(row.id) && isTask(row.task) && is(row.family) && is(row.template) && isDict(row.graph) && isDict(row.places) && isDict(row.parts) && isDict(row.params)),
  };
}

export class LearnedModels {
  private readonly studio: Studio;
  private readonly learned: Learned = { families: [], files: [], recipes: [] };

  constructor(studio: Studio) {
    this.studio = studio;
    const { families, files, recipes } = readLearned(studio.store.recall(FILE));
    for (const recipe of recipes) {
      const family = families.find((row) => row.id === recipe.family), needed = Object.values(recipe.parts).flatMap((part) => part.files);
      if (family || FAMILIES[recipe.family]) this.enrol({ families: family ? [family] : [], files: files.filter((row) => needed.includes(row.id)), recipes: [recipe] });
    }
  }

  /** Into the lists every part of the studio reads. One a newer version brings by itself is not taken twice. */
  private enrol(found: Learned): void {
    const [recipe] = found.recipes;
    if (!recipe || findRecipe(recipe.id) || RECIPES.some((row) => row.template === recipe.template)) return;
    for (const row of found.files) { addFile(row); if (!this.learned.files.some((item) => item.id === row.id)) this.learned.files.push(row); }
    if (!Object.values(recipe.parts).every((part) => part.files.every((id) => MODEL_FILES[canonicalFile(id)]))) return;
    for (const row of found.families) if (!FAMILIES[row.id]) { addFamily(row); this.learned.families.push(row); }
    addRecipe(recipe);
    this.learned.recipes.push(recipe);
  }
  private save(): void { this.studio.store.note(FILE, { ...this.learned }); }
  has(recipe: string): boolean { return this.learned.recipes.some((row) => row.id === recipe); }

  /** What came out lately and is not in the catalogue. */
  async arrivals(language: "zh" | "en", again = false): Promise<{ arrivals: Arrival[]; at: number | null; live: boolean }> {
    const { rows, at, live } = await this.studio.library.templates(language, again), since = new Date(Date.now() - NEW_DAYS * 86_400_000).toISOString().slice(0, 10), packaged = new Set(RECIPES.filter((recipe) => !this.has(recipe.id)).map((recipe) => recipe.template));
    const fresh = rows.filter((row) => row.task !== "custom" && !row.customNodes.length && !packaged.has(row.name) && (row.date > CATALOGUE.generatedAt || row.date >= since && !known(row.models[0]) || RECIPES.some((recipe) => recipe.template === row.name)));
    return {
      at, live, arrivals: fresh.sort((a, b) => b.date.localeCompare(a.date) || b.usage - a.usage).slice(0, SHOWN).map((row) => ({
        name: row.name, title: row.title, description: row.description, task: row.task, models: row.models, date: row.date, size: row.size, minComfy: row.minComfy, old: row.old === true, recipe: RECIPES.find((recipe) => recipe.template === row.name)?.id ?? null,
      })),
    };
  }

  /** Makes the template a recipe of the studio. */
  async adopt(name: string): Promise<{ recipe: string; family: string; task: Task }> {
    const there = RECIPES.find((recipe) => recipe.template === name);
    if (there) return { recipe: there.id, family: there.family, task: there.task };
    if (this.learned.recipes.length >= MOST) throw new ComfyError(409, "too_many", "自动加的模型太多了，先去掉几个不用的", "Too many models were added this way; remove some you do not use");
    const [en, zh] = await Promise.all([this.studio.library.templates("en"), this.studio.library.templates("zh")]), row = en.rows.find((item) => item.name === name);
    if (!row || row.task === "custom") throw new ComfyError(404, "unknown_template", "没有这个模板", "There is no such template");
    const made = await this.draft(row), found = await this.files(made), task = row.task, drawing = Object.entries(found.parts).find(([role]) => role === "model" || role === "checkpoint")![1].files[0]!, rest = made.finish(found.parts);
    const file = found.files.find((item) => item.id === drawing) ?? MODEL_FILES[canonicalFile(drawing)]!, family = await this.family(row, zh.rows.find((item) => item.name === name) ?? row, file.repo, rest);
    const recipe = `${family.id}-${task}`, { half, ...others } = rest;
    this.enrol({ families: [family], files: found.files, recipes: [{ id: recipe, task, family: family.id, template: name, minComfy: row.minComfy, ...(half ? { half } : {}), ...others }] });
    if (!this.has(recipe)) throw unfit("its files are not known");
    this.save();
    this.studio.changed();
    return { recipe, family: family.id, task };
  }
  private async draft(row: Template): Promise<Draft> {
    const table = await this.studio.engine.need().table(), workflow = await this.studio.library.workflow(row.name);
    try { return draft(workflow, table, row.task, VIDEO.has(row.task) ? "video" : "image"); }
    catch (error) {
      if (!(error instanceof Unfit)) throw error;
      if (row.old || /are not there/u.test(error.message)) throw new ComfyError(409, "comfyui_too_old", `你的 ComfyUI 还不认识它${row.minComfy ? `，要更新到 ${row.minComfy} 以上` : "，先更新 ComfyUI"}`, `Your ComfyUI does not know it yet${row.minComfy ? `; ${row.minComfy} or newer is needed` : "; update ComfyUI first"}`);
      throw unfit(error.message);
    }
  }
  /** Size, checksum and access of every file it loads, as Hugging Face gives them now. */
  private async files({ loaders }: Draft): Promise<{ parts: Parts; files: CatalogueFile[] }> {
    const parts: Parts = {}, files: CatalogueFile[] = [];
    await Promise.all(loaders.map(async ({ folder, name, at, hint, role }) => {
      const place = hubAddress(hint.url);
      if (!place) throw unfit(`${name} is not on Hugging Face`);
      const [repo, listed] = await Promise.all([this.studio.hub.repo(place.repo), this.studio.hub.files(place.repo, place.branch, [place.path])]), file = Array.isArray(listed) ? listed.find((row) => row.path === place.path) : undefined, gated = listed === "gated" || repo?.gated === true, base = name.split(/[\\/]/u).at(-1)!, id = `${folder}/${base}`, own = MODEL_FILES[canonicalFile(id)];
      if (!gated && !file?.sha256) throw unfit(`${name} has no checksum or is gone`);
      // ComfyUI tells files apart by name alone: two different ones under one name would be mixed up. The same one, uploaded again, is not another.
      const known = own && hubAddress(own.url), same = known?.path === place.path && known.repo.split("/")[0] === place.repo.split("/")[0];
      if (own && file?.sha256 && own.sha256 && own.sha256 !== file.sha256 && !same) throw unfit(`another ${name} is already in use`);
      if (!own) files.push({ id, folder, name: base, repo: repo?.id ?? place.repo, url: hubFileUrl(repo?.id ?? place.repo, place.branch, place.path), bytes: file?.bytes ?? 0, sha256: file?.sha256 ?? "", gated });
      parts[role] = { files: [id], at };
    }));
    return { parts: Object.fromEntries(loaders.map(({ role }) => [role, parts[role]!])), files };
  }
  /** A family of its own, even for a second workflow with a model the studio has: it is kept, named and removed by itself. */
  private async family(row: Template, zh: Template, repo: string, recipe: ReturnType<Draft["finish"]>): Promise<CatalogueFamily> {
    const packed = await this.studio.hub.repo(repo), model = row.models[0] ?? "", taken = Object.values(FAMILIES).some((family) => sameModel(family.name, model)), name = model && !taken ? model : row.title, words = new Set(wordsOf(name)), shared = (repo: string): number => wordsOf(repo).filter((word) => words.has(word)).length;
    // The repackaged repository names the original; of several the one that shares most words with the model's name.
    const upstream = [...packed?.bases ?? []].sort((a, b) => shared(b) - shared(a))[0] ?? packed?.id ?? "", origin = (upstream && await this.studio.hub.repo(upstream).catch(() => null)) || packed;
    if (!origin) throw unfit("nothing is known about where it comes from");
    let id = `new-${slug(name)}`;
    for (let count = 2; FAMILIES[id]; count += 1) id = `new-${slug(name)}-${count}`;
    const video = VIDEO.has(row.task), short = (value: string): string => { const first = /^.{12,150}?[。.!！]/u.exec(value)?.[0] ?? value.slice(0, 150); return first.replace(/[。.]$/u, "").trim(); }, today = new Date().toISOString().slice(0, 10);
    return {
      id, name: name.slice(0, 80), maker: upstream.split("/")[0] ?? "", kind: video ? "video" : "image", summary: text(short(zh.description) || zh.title, short(row.description) || row.title), licence: licenceFrom(origin.licence.name ? origin : packed ?? origin),
      promptGuide: guideFor(row.task, recipe.params.negative !== undefined), upstream: upstream || origin.id, released: row.date.slice(0, 7), checkedAt: today, memory: memoryFor(video, recipe.clip?.every ?? 4), learned: today,
    };
  }

  /** Off the list again; its files stay. */
  /** By the id it was given here, or by the name it has in the list of new models. */
  forget(name: string): void {
    const at = this.learned.recipes.findIndex((item) => item.id === name || item.template === name), row = this.learned.recipes[at];
    if (!row) throw new ComfyError(404, "unknown_recipe", "没有这个自动加的模型", "There is no such added model");
    this.learned.recipes.splice(at, 1);
    dropRecipe(row.id);
    if (!RECIPES.some((item) => item.family === row.family)) { const family = this.learned.families.findIndex((item) => item.id === row.family); if (family >= 0) { this.learned.families.splice(family, 1); dropFamily(row.family); } }
    this.save();
    this.studio.changed();
  }
}
const unfit = (why: string): ComfyError => new ComfyError(422, "cannot_adopt", "这个模板太特别，没法自动整理成画室的工作流。可以直接打开官方的工作流来用", "This template is too special to become one of the studio's workflows by itself. You can open the official workflow and use that", { why });
