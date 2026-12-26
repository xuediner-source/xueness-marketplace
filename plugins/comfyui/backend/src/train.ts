/**
 * LoRAs of the user's own. Xueness looks after the pictures, their words and the numbers; the training itself is done
 * by ai-toolkit or, for a first try, by ComfyUI. What comes out is measured against the model and put on the rack.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { randomInt } from "node:crypto";
import { join, sep } from "node:path";
import { RECIPES } from "./catalog.ts";
import { validPort } from "./client.ts";
import { inside } from "./downloads.ts";
import { readEyes } from "./eyes.ts";
import { FAMILIES } from "./families.ts";
import { familiesOfBase, sameLine } from "./lora-bases.ts";
import type { LoraRecord } from "./lora-types.ts";
import { resolveParts, defaults, randomSeed, type Recipe } from "./recipes.ts";
import type { Studio } from "./studio.ts";
import type { Job } from "./store.ts";
import { captionPicture, wantsTags } from "./train-caption.ts";
import { comfyWay } from "./train-comfy.ts";
import { captionLine, commonSize, look, savesEvery, stepsOf, viewsOf } from "./train-plan.ts";
import { line, TrainSets } from "./train-sets.ts";
import { Toolkit, TOOLKIT_PAGE, TOOLKIT_PORT, type ToolkitView } from "./toolkit.ts";
import { repoOf, type Trainable } from "./toolkit-list.ts";
import { ARCH, RESTING, type Save, type TrainFinding, type TrainPicture, type TrainRun, type TrainSet, type TrainTarget, type Trial, type WayFacts } from "./train-types.ts";
import { ComfyError, FINISHED, text, type Dict, type Text } from "./types.ts";

const BEAT_MS = 4000, MOST_TRIALS = 6, TRIAL = "trial", INPUTS = "xueness-train", NAMES_MS = 1500;
/** What is confirmed once for every collection. A new wording asks again. */
export const CONSENT = {
  version: "2026-12-25", points: [
    text("这些图片我可以用：自己画的、自己拍的，或者得到了允许", "I may use these pictures: I made them, or I was given leave"),
    text("里面有真人的话，本人同意我这样做；练出来的东西不用来冒充别人", "If they show real people, those people agree to this, and the result is not used to pass for anybody"),
    text("没有未成年人的不雅内容，也没有拿真人做的不雅内容", "Nothing in them sexualises minors or real people"),
    text("底模的许可证也管着练出来的 LoRA；有些模型不许拿它生成的图去练别的模型", "The base model's licence also covers the LoRA; some models do not allow training others on what they made"),
  ],
} as const;

const resting = (run: TrainRun | null): boolean => run === null || RESTING.has(run.state);
/** Repositories with a shortened model and an adapter for it come after the plain one. */
const plainFirst = (a: Trainable, b: Trainable): number => Number(/adapter|turbo|distill/iu.test(a.name)) - Number(/adapter|turbo|distill/iu.test(b.name));
const ascii = (value: string): string => value.normalize("NFKD").replace(/[^A-Za-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "").toLowerCase().slice(0, 30);

export class Trainer {
  private readonly studio: Studio;
  readonly sets: TrainSets;
  readonly toolkit: Toolkit;
  private beat: NodeJS.Timeout | null = null;
  private beating = false;
  constructor(studio: Studio) { this.studio = studio; this.sets = new TrainSets(studio.store.root); this.toolkit = new Toolkit(() => this.port()); }

  private port(): number { return validPort(this.studio.store.recall("training.json")?.port) ?? TOOLKIT_PORT; }
  close(): void { if (this.beat) clearInterval(this.beat); this.beat = null; }

  // -- what can be trained, and how ----------------------------------------------------------------------------------
  /** Families of the studio this entry of ai-toolkit is for: by its repository, else by the model's name. */
  private async homes(row: Trainable): Promise<string[]> {
    // The site only adds copies under other names here; a slow one is not waited for.
    const repo = repoOf(row), live = (await Promise.race([this.studio.community.bases("huggingface").catch(() => null), new Promise<null>((done) => { setTimeout(done, NAMES_MS, null).unref(); })]))?.value ?? null, own = familiesOfBase("huggingface", repo, live);
    const near = [...new Set(RECIPES.filter((recipe) => recipe.takesLora && recipe.task === "t2i").map((recipe) => recipe.family))].filter((id) => sameLine(FAMILIES[id]!.name, repo));
    return [...new Set([...own.filter((id) => this.recipeOf(id)), ...near])];
  }
  private wayOf(row: Trainable, account: boolean): WayFacts { return { way: "toolkit", arch: row.arch, name: row.name, base: row.base, gate: row.gate && !account ? row.gate : null, needs: [], not: null, proven: true, short: false, tight: false }; }
  private recipeOf(family: string): Recipe | undefined { return RECIPES.find((recipe) => recipe.family === family && recipe.takesLora && recipe.task === "t2i"); }

  async targets(again = false): Promise<{ targets: TrainTarget[]; toolkit: Dict }> {
    const view = await this.toolkit.view(again), { installed } = await this.studio.library.installed().catch(() => ({ installed: null })), found = new Map<string, TrainTarget>();
    const add = (id: string, name: string): TrainTarget => {
      const recipe = this.recipeOf(id), ready = !!recipe && installed !== null && resolveParts(recipe, defaults(recipe), installed).missing.length === 0;
      const row = found.get(id) ?? { id, name, ready, drawn: !!recipe, checkpoint: recipe?.takesCheckpoint === true, ways: [] };
      found.set(id, row);
      return row;
    };
    for (const row of [...view.models].sort(plainFirst)) { const homes = await this.homes(row); for (const id of homes.length ? homes : [ARCH + row.arch]) add(id, homes.length ? FAMILIES[id]!.name : row.name).ways.push(this.wayOf(row, view.account)); }
    // Every picture family can at least be tried in ComfyUI; what stands in the way is looked up when one is chosen.
    for (const id of new Set(RECIPES.filter((recipe) => recipe.takesLora && recipe.task === "t2i").map((recipe) => recipe.family))) add(id, FAMILIES[id]!.name);
    return { toolkit: this.trainer(view), targets: [...found.values()].sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.drawn) - Number(a.drawn) || Number(b.ways.length > 0) - Number(a.ways.length > 0)) };
  }
  private trainer({ state, url, models, account }: ToolkitView): Dict { return { state, url, port: this.port(), page: TOOLKIT_PAGE, models: models.length, account }; }
  setPort(value: unknown): void {
    const port = validPort(value);
    if (!port) throw new ComfyError(400, "bad_port", "端口要在 1024 到 65535 之间", "The port must be between 1024 and 65535");
    this.studio.store.note("training.json", { port });
  }
  /** All ways to train the model of this collection, with what each still lacks. */
  private async ways(set: TrainSet): Promise<{ ways: WayFacts[]; toolkit: ToolkitView }> {
    const toolkit = await this.toolkit.view(), rows = toolkit.models.filter((row) => ARCH + row.arch === set.target), ways: WayFacts[] = [];
    if (!set.target.startsWith(ARCH)) for (const row of toolkit.models) if ((await this.homes(row)).includes(set.target)) rows.push(row);
    ways.push(...rows.sort(plainFirst).map((row) => this.wayOf(row, toolkit.account)));
    const comfy = Object.hasOwn(FAMILIES, set.target) ? await comfyWay(this.studio, set.target, set.checkpoint).catch(() => null) : null;
    if (comfy) ways.push(comfy.facts);
    return { ways, toolkit };
  }

  // -- collections ---------------------------------------------------------------------------------------------------
  private nameOf(target: string): string { return Object.hasOwn(FAMILIES, target) ? FAMILIES[target]!.name : target.startsWith(ARCH) ? target.slice(ARCH.length) : ""; }
  private run(set: TrainSet): Dict | null {
    if (!set.run) return null;
    const { saves, job, ...row } = set.run;
    return { ...row, saves: saves.map(({ path: _path, ...save }) => save), url: row.way === "toolkit" && job ? this.toolkit.jobUrl(job) : null, page: row.way === "toolkit" && job && row.held ? this.toolkit.reviewUrl(job) : null, trial: row.trial && { ...row.trial, jobs: row.trial.jobs.map((item) => ({ ...item, state: this.studio.store.job(item.job)?.state ?? "lost", drawn: (this.studio.store.job(item.job)?.outputs.length ?? 0) > 0 })) } };
  }
  list(): { sets: Dict[]; consent: typeof CONSENT } { return { consent: CONSENT, sets: this.sets.list().map((set) => ({ id: set.id, name: set.name, purpose: set.purpose, target: set.target, model: this.nameOf(set.target), pictures: set.pictures.length, cover: set.pictures[0]?.id ?? null, updatedAt: set.updatedAt, run: this.run(set) })) }; }
  async detail(id: string): Promise<Dict> {
    const set = this.sets.need(id), { ways, toolkit } = await this.ways(set), vram = (await this.studio.machine()).vram, plan = (way: "toolkit" | "comfyui"): Dict => { const steps = stepsOf(set, way); return { steps, views: viewsOf(steps, set.pictures.length), every: savesEvery(steps) }; };
    return {
      set: { ...set, model: this.nameOf(set.target), run: this.run(set) }, findings: [...look(set, CONSENT.version), ...this.terms(set)], ways, toolkit: this.trainer(toolkit), folder: this.sets.folder(id), consent: CONSENT, tagged: this.tagged(set),
      plan: { toolkit: plan("toolkit"), comfyui: { ...plan("comfyui"), size: commonSize(set.pictures, vram) } },
    };
  }
  /** The base model's licence goes over to the LoRA, so it is said before the hours are spent. */
  private terms(set: TrainSet): TrainFinding[] {
    if (!Object.hasOwn(FAMILIES, set.target)) return [];
    const { name, licence: { name: licence, commercial, note } } = FAMILIES[set.target]!;
    return commercial === "yes" ? [] : [{ code: "licence", level: "care", text: text(`${name} 的许可证（${licence}）：${note.zh}。练出来的 LoRA 也受它管`, `Licence of ${name} (${licence}): ${note.en}. It covers the LoRA as well`) }];
  }
  create(input: Dict): Dict { const set = this.sets.create(input); this.studio.changed(); return { id: set.id }; }
  private atRest(id: string): TrainSet { const set = this.sets.need(id); if (!resting(set.run)) throw new ComfyError(409, "training_now", "正在练，先停下再改", "It is being trained; stop it first"); return set; }
  async change(id: string, input: Dict): Promise<Dict> { this.atRest(id); this.sets.change(id, input, CONSENT.version); this.studio.changed(); return this.detail(id); }
  add(id: string, bytes: Buffer, facts: Dict): TrainPicture { this.atRest(id); const row = this.sets.add(id, bytes, facts); this.studio.changed(); return row; }
  describe(id: string, picture: string, input: Dict): TrainPicture { this.atRest(id); return this.sets.describe(id, picture, { caption: line(input.caption, 2000), by: line(input.caption, 2000) ? "user" : "none" }); }
  drop(id: string, picture: string): void { this.atRest(id); this.sets.drop(id, picture); this.studio.changed(); }
  async remove(id: string): Promise<void> {
    const set = this.atRest(id), data = (await this.studio.installation())?.data;
    // The copies ComfyUI was given for its training go as well, where they can be reached.
    if (data) { const root = join(data, "input", INPUTS); if (existsSync(root)) for (const name of readdirSync(root)) if (name.includes(`_${set.id}_`) && inside(root, join(root, name))) rmSync(join(root, name), { recursive: true, force: true }); }
    void this.clearTrial(set).catch(() => undefined);
    this.sets.remove(id);
    this.studio.changed();
  }
  private tagged(set: TrainSet): boolean { return wantsTags(FAMILIES[set.target]?.promptGuide ?? "", `${this.nameOf(set.target)} ${set.checkpoint}`); }
  /** Has a model write the words for one picture. The page goes through them one by one, so it can be stopped at any time. */
  async caption(id: string, picture: string, input: Dict): Promise<Dict> {
    const set = this.atRest(id);
    this.sets.picture(id, picture);
    const found = await captionPicture(this.studio, { picture: input.picture, purpose: set.purpose, tagged: this.tagged(set), eyes: readEyes(input) });
    // Meanwhile the user may have written something, or taken the picture out.
    if (this.sets.picture(id, picture).by === "user" && input.over !== true) return { picture: this.sets.picture(id, picture), model: found.model };
    return { picture: this.sets.describe(id, picture, { caption: found.caption, by: found.caption ? "model" : "none", marked: found.marked, refused: found.refused }), model: found.model };
  }

  // -- training ------------------------------------------------------------------------------------------------------
  private inputOf(name: string): string { return `${INPUTS}/${name}`; }
  private prompts(set: TrainSet): string[] {
    const words = set.pictures.map((row) => row.caption).filter(Boolean), first = words[0] ?? "", tail = set.purpose === "style" ? ["a quiet street after rain, evening light", "a bowl of fruit on a wooden table"] : ["standing on a beach at sunset", "in a snowy forest, wide shot"];
    return [first, ...tail].filter(Boolean).map((row) => captionLine(set.trigger, row));
  }
  async start(id: string, input: Dict): Promise<Dict> {
    const set = this.atRest(id), stop = look(set, CONSENT.version).find((row) => row.level === "stop");
    if (stop) throw new ComfyError(422, stop.code, stop.text.zh, stop.text.en, { findings: look(set, CONSENT.version) });
    const way = input.way === "comfyui" ? "comfyui" as const : "toolkit" as const, name = `${ascii(set.name) || "lora"}_${set.id}_${set.count + 1}`, steps = stepsOf(set, way);
    const run: TrainRun = { way, state: "sending", held: false, name, job: "", step: 0, steps, info: "", speed: "", base: "", silent: false, startedAt: Date.now(), finishedAt: null, problem: null, saves: [], trial: null };
    if (way === "comfyui") {
      const found = Object.hasOwn(FAMILIES, set.target) ? await comfyWay(this.studio, set.target, set.checkpoint) : null;
      if (!found || found.facts.not) throw new ComfyError(409, "cannot_train", found?.facts.not?.zh ?? "这个模型不能用 ComfyUI 练", found?.facts.not?.en ?? "This model can not be trained with ComfyUI", {});
      if (!found.graph) throw new ComfyError(409, "missing_files", "还缺训练要用的模型文件，先下载", "Files for the training are still missing; download them first", { needs: found.facts.needs });
      const { graph } = found;
      this.begin(set, { ...run, base: found.facts.base }, async (now) => { now.job = await this.sendToComfy(set, now, graph); });
    } else {
      const view = await this.toolkit.view(true), row = view.models.find((item) => item.arch === input.arch);
      if (view.state !== "ready") throw new ComfyError(409, "trainer_away", "连不上 ai-toolkit，请先打开它", "ai-toolkit does not answer; open it first", { trainer: this.trainer(view) });
      if (!row || !(set.target === ARCH + row.arch || (await this.homes(row)).includes(set.target))) throw new ComfyError(400, "bad_arch", "ai-toolkit 里没有这个模型，请重新选", "ai-toolkit has no such model; choose again");
      // One file of the user's own can only be the base where checkpoints are whole models.
      const own = set.checkpoint && /^sd(?:xl|15)\b/u.test(row.arch) ? await this.studio.library.pathOf("checkpoints", set.checkpoint) : null, vram = (await this.studio.machine()).vram;
      if (set.checkpoint && !own) throw new ComfyError(409, "no_checkpoint", "选的底模文件不在了，请重新选", "The chosen base model file is gone; choose again");
      this.begin(set, { ...run, held: input.review === true, base: own ? set.checkpoint : row.name }, async (now) => {
        const wanted = { name, row, base: own ?? "", steps, vram, prompts: this.prompts(set) };
        now.job = await this.toolkit.send(wanted, this.sets.files(set), (count) => { now.info = `${Math.floor(count / 2)} / ${set.pictures.length}`; this.studio.changed(); });
        if (now.held) return;
        // Both would want the same graphics card.
        await this.studio.engine.client?.freeMemory().catch(() => undefined);
        await this.toolkit.start(now.job);
      });
    }
    return this.detail(id);
  }
  /** On record before anything is sent, and sent without making the page wait. */
  private begin(set: TrainSet, run: TrainRun, send: (run: TrainRun) => Promise<void>): void {
    set.run = run; set.count += 1;
    this.sets.save(set);
    this.wake();
    this.studio.changed();
    void send(run).then(() => { run.state = "queued"; run.info = ""; }, (error: unknown) => { this.end(run, "failed", error instanceof ComfyError ? error.text : text("没有送出去，再试一次", "It could not be handed over; try again")); }).finally(() => { if (!this.studio.closed) { this.keep(set); this.studio.changed(); } });
  }
  private keep(set: TrainSet): void { try { if (this.sets.need(set.id) === set) this.sets.save(set, false); } catch { /* removed meanwhile */ } }
  private end(run: TrainRun, state: TrainRun["state"], problem: Text | null = null): void { Object.assign(run, { state, problem, silent: false, finishedAt: Date.now() }); }

  private async sendToComfy(set: TrainSet, run: TrainRun, graphOf: (training: { folder: string; name: string; steps: number; size: { width: number; height: number }; seed: number }) => Job["graph"]): Promise<string> {
    const client = this.studio.engine.need(), folder = this.inputOf(run.name), size = commonSize(set.pictures, (await this.studio.machine()).vram);
    for (const file of this.sets.files(set)) await client.upload(file.name, file.bytes, file.type, folder);
    const [job] = await this.studio.work.submit({ graph: graphOf({ folder, name: run.name, steps: run.steps, size, seed: randomInt(2 ** 31) }), title: set.name || run.name, training: set.id });
    return job!.id;
  }
  async stop(id: string): Promise<Dict> {
    const set = this.sets.need(id), { run } = set;
    if (!run || resting(run) || run.state === "sending") throw new ComfyError(409, "not_training", "现在没有在练", "Nothing is being trained now");
    if (run.way === "comfyui") await this.studio.work.cancel(run.job); else { await this.toolkit.stop(run.job); if (run.held) { this.end(run, "stopped"); this.keep(set); } }
    await this.follow(set);
    return this.detail(id);
  }

  // -- how far it is -------------------------------------------------------------------------------------------------
  private active(): TrainSet[] { return this.sets.list().filter((set) => !resting(set.run)); }
  /** For the page's header: what is being trained right now. Also picks up, after a restart, what still goes on. */
  now(): Dict | null {
    const [set] = this.active();
    if (!set?.run) return null;
    this.wake();
    const { state, way, step, steps, held } = set.run;
    return { id: set.id, name: set.name, state, way, step, steps, held };
  }
  private wake(): void {
    if (this.beat || this.studio.closed) return;
    this.beat = setInterval(() => { void this.tick(); }, BEAT_MS);
    this.beat.unref();
    void this.tick();
  }
  async tick(): Promise<void> {
    if (this.beating) return;
    this.beating = true;
    try {
      const sets = this.active();
      if (!sets.length) this.close();
      for (const set of sets) await this.follow(set);
    } finally { this.beating = false; }
  }
  private async follow(set: TrainSet): Promise<void> {
    const { run } = set, before = JSON.stringify(run);
    if (!run || resting(run)) return;
    // Handing it over is reported by itself; one that was cut off by a restart never arrived.
    if (run.state === "sending") { if (run.startedAt < STARTED) this.end(run, "failed", text("Xueness 关闭时还没送完，再开始一次就好", "Xueness closed before it was handed over; start it again")); }
    // Whatever goes wrong here is asked again on the next beat; the page only hears that nothing answers.
    else try { if (run.way === "comfyui") await this.followComfy(set, run); else await this.followToolkit(run); } catch { run.silent = true; }
    if (JSON.stringify(run) !== before) { this.keep(set); this.studio.changed(); }
  }
  private async followToolkit(run: TrainRun): Promise<void> {
    const job = await this.toolkit.job(run.job);
    run.silent = false; run.step = Math.min(run.steps, Math.max(run.step, job.step)); run.info = job.info; run.speed = job.speed;
    if (job.state === "gone") return this.end(run, "failed", text("ai-toolkit 里已经没有这个任务了", "ai-toolkit no longer has this job"));
    // Handed over for the user to look at first: it rests there until they start it.
    if (run.held && job.state === "stopped" && job.step === 0) { run.state = "queued"; return; }
    if (run.held && job.state !== "stopped") {
      run.held = false;
      // The user has started it over there; both would want the same graphics card.
      await this.studio.engine.client?.freeMemory().catch(() => undefined);
    }
    if (RESTING.has(job.state)) {
      let unread = false;
      try { run.saves = await this.toolkit.saves(run.job, run.name, run.steps); } catch (error) { if (error instanceof ComfyError && error.code === "trainer_away") throw error; unread = true; }
      this.end(run, job.state, job.state === "failed" ? text(`ai-toolkit 报错：${job.info || "没有说明原因"}`, `ai-toolkit reports: ${job.info || "no reason given"}`) : unread ? text("练好了，但问不到它存了哪些文件。请在 ai-toolkit 的页面里下载，再放进 LoRA 文件夹", "It is done, but which files it saved could not be read. Download them on ai-toolkit's page and put them into the LoRA folder") : null);
      if (run.state === "done") run.step = run.steps;
    } else run.state = job.state;
  }
  private async followComfy(set: TrainSet, run: TrainRun): Promise<void> {
    const job = this.studio.store.job(run.job), progress = this.studio.jobs.progress(run.job);
    if (!job) return this.end(run, "failed", text("任务记录已经被删掉了", "The record of this job was deleted"));
    if (progress?.classType === "TrainLoraNode" && progress.max > 0) run.step = Math.round(progress.value / progress.max * run.steps);
    if (!FINISHED.has(job.state)) { run.state = job.state === "running" ? "running" : "queued"; return; }
    if (job.state !== "done") return this.end(run, job.state === "cancelled" ? "stopped" : "failed", job.problem?.text ?? null);
    const output = job.outputs.find((file) => /\.safetensors$/iu.test(file.filename)), name = output && `xueness/${output.filename}`, path = name ? await this.studio.library.pathOf("loras", name.replaceAll("/", sep)) : null;
    if (!output || !name) return this.end(run, "failed", text("练完了，但没有留下文件", "It finished without leaving a file"));
    run.step = run.steps; run.saves = [{ step: run.steps, bytes: 0, path: path ?? "", file: null }];
    this.end(run, "done");
    // It lies in a folder ComfyUI reads LoRAs from, so it only has to get its name and its trigger word.
    await this.put(set, run.saves[0]!, name).catch(() => undefined);
  }

  // -- what came out ---------------------------------------------------------------------------------------------------
  private save(set: TrainSet, step: unknown) {
    const save = set.run?.saves.find((row) => row.step === step);
    if (!save) throw new ComfyError(404, "unknown_save", "没有这一份", "There is no such save");
    return save;
  }
  /** Puts one save on the rack: measured, named, with its trigger word. One that is there already is only noted again. */
  async use(id: string, input: Dict): Promise<{ record: LoraRecord }> {
    const set = this.sets.need(id), record = await this.put(set, this.save(set, input.step));
    this.keep(set);
    await this.clearTrial(set);
    this.studio.changed();
    return { record };
  }
  private async put(set: TrainSet, save: Save, listed = save.file): Promise<LoraRecord> {
    const family = Object.hasOwn(FAMILIES, set.target) ? set.target : null, record = await this.studio.loras.adopt({ path: save.path, listed, name: `${set.name || "LoRA"}${set.run!.saves.length > 1 ? ` · ${save.step}` : ""}`, file: `${set.run!.name}_${save.step}`, base: set.run!.base, family, triggers: set.trigger ? [set.trigger] : [] });
    save.file = record.file.replaceAll("\\", "/"); save.bytes ||= record.bytes;
    return record;
  }
  /** The same prompt and seed with several saves, and once without: that shows better than any number which one is right. */
  async compare(id: string, input: Dict): Promise<Dict> {
    const set = this.sets.need(id), { run } = set, prompt = captionLine(set.trigger, line(input.prompt, 1000));
    if (!run?.saves.length || !resting(run)) throw new ComfyError(409, "nothing_to_compare", "还没有练好的可以比", "There is nothing to compare yet");
    if (!line(input.prompt, 1000)) throw new ComfyError(422, "need_prompt", "先写一句你想要什么", "Say what you want first");
    const { installed } = await this.studio.library.installed(), kin = this.nameOf(set.target), fits = RECIPES.filter((recipe) => recipe.takesLora && recipe.task === "t2i" && (recipe.family === set.target || (kin && sameLine(FAMILIES[recipe.family]!.name, kin)))).sort((a, b) => Number(b.family === set.target) - Number(a.family === set.target));
    const recipe = fits.find((row) => resolveParts(row, defaults(row), installed).missing.length === 0);
    if (!recipe) throw new ComfyError(409, "no_recipe", "画室里还没有能用它画图的模型，先到「模型」里下载", "There is no model here yet that can draw with it; get one under Models");
    this.studio.engine.need();
    const wanted = Array.isArray(input.steps) ? run.saves.filter((row) => (input.steps as unknown[]).includes(row.step)) : run.saves, every = Math.ceil(wanted.length / MOST_TRIALS), rows = wanted.filter((_, at) => (wanted.length - 1 - at) % every === 0);
    await this.clearTrial(set);
    const files: [number | null, string | null][] = [[null, null]], trial: Trial = { prompt, jobs: [] }, seed = randomSeed();
    // On record from the first one on, so that whatever goes wrong half way is cleared like any other.
    run.trial = trial;
    try {
      for (const row of rows) files.push([row.step, await this.studio.loras.lend(row.path, row.file, `${TRIAL}/${run.name}_${row.step}`)]);
      await this.studio.loras.appear(files.flatMap(([, file]) => file ?? []));
      for (const [step, file] of files) {
        const [job] = await this.studio.work.submit({ recipe: recipe.id, params: { prompt, seed, ...(recipe.takesCheckpoint && set.checkpoint ? { checkpoint: set.checkpoint } : {}), ...(file ? { loras: [{ name: file, strength: 1 }] } : {}) }, title: `${set.name || "LoRA"} · ${step ?? "0"}` });
        trial.jobs.push({ step, job: job!.id });
      }
    } catch (error) { await this.clearTrial(set); this.keep(set); throw error; }
    this.keep(set);
    this.studio.changed();
    return this.detail(id);
  }
  private async clearTrial(set: TrainSet): Promise<void> {
    if (!set.run) return;
    if (set.run.trial) for (const { job } of set.run.trial.jobs) await this.studio.work.cancel(job).catch(() => undefined);
    await this.studio.loras.giveBack(`${TRIAL}/${set.run.name}_`);
    set.run.trial = null;
  }
}
/** When this process began: whatever was being handed over before that is not any more. */
const STARTED = Date.now();
