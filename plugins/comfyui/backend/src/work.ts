/** Making things: plan, submit, repeat, change, repair, and moving pictures in and out of ComfyUI. */
import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { keepInside } from "./bounds.ts";
import { findRecipe, needRecipe, recommend } from "./catalog.ts";
import { Rejected } from "./client.ts";
import { convertWorkflow, type ModelHint } from "./convert.ts";
import { edit, plan, repair, type Ask } from "./director.ts";
import { compare, describeFlow, type Difference, type FlowView } from "./flow.ts";
import { applyOps, diffGraph, readGraph, readOps, type Graph } from "./graph.ts";
import { withLooks } from "./looks.ts";
import { searchNodes, type NodeSpec, type NodeTable } from "./nodes.ts";
import { join, split } from "./parts.ts";
import { prepare, redo } from "./prepare.ts";
import { complete, isNumberSpec, missingInput, randomSeed, resolveParts, withTriggers, type RecordOf, type Recipe } from "./recipes.ts";
import type { Job } from "./store.ts";
import type { Studio } from "./studio.ts";
import { ComfyError, FINISHED, isDict, isTask, type Dict, type OutputFile, type Params, type Problem, type Task } from "./types.ts";
import { readStages } from "./passes.ts";
import { buildIdea, findIdea, kitchenFor, suggestFlows } from "./suggest.ts";
import type { FlowWords } from "./prompts.ts";
import { validateGraph } from "./validate.ts";
import { fillIn } from "./workflows.ts";

const MAX_RUNS = 8, CHUNK = 900_000, MAX_PICTURE = 40 * 1024 * 1024, MAX_VIDEO = 300 * 1024 * 1024, UPLOAD_IDLE_MS = 5 * 60_000;
const SEED_INPUTS = new Set(["seed", "noise_seed"]);

/** What a file really is, from its first bytes. */
export function sniff(bytes: Buffer): { extension: string; mime: string; video: boolean } | null {
  const head = bytes.subarray(0, 16), ascii = head.toString("latin1");
  if (head.length < 12) return null;
  if (head.readUInt32BE(0) === 0x89504e47) return { extension: "png", mime: "image/png", video: false };
  if (head[0] === 0xff && head[1] === 0xd8) return { extension: "jpg", mime: "image/jpeg", video: false };
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return { extension: "webp", mime: "image/webp", video: false };
  if (ascii.slice(4, 8) === "ftyp") return { extension: ascii.slice(8, 10) === "qt" ? "mov" : "mp4", mime: "video/mp4", video: true };
  if (head.readUInt32BE(0) === 0x1a45dfa3) return { extension: "webm", mime: "video/webm", video: true };
  return null;
}

export interface SubmitInput {
  recipe?: string | null;
  params?: Dict;
  graph?: unknown;
  task?: Task;
  title?: string;
  request?: string;
  from?: string | null;
  source?: "panel" | "chat";
  runs?: number;
  training?: string;
  /** Only to look at: pictures and words that are still missing do not matter. */
  draft?: boolean;
  /** What the form says, for a workflow that is given as a graph: words, pictures, and whether a new seed is wanted. */
  words?: Dict;
  /** The plan it comes from, or who wrote the words of the job it repeats. */
  thought?: string; wrote?: Job["wrote"];
  chain?: Job["chain"]; later?: Job["later"]; set?: string;
  /** Clears the memory between two samplings; the workflow is drawn in parts then. */
  clear?: boolean;
  /** It goes over a picture that did not please. */
  round?: Job["round"];
}
/** Tasks the text model may choose a workflow of several stages for. */
const FLOW_TASKS: ReadonlySet<Task> = new Set<Task>(["t2i", "edit", "upscale"]);
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [], word = (value: unknown): string => typeof value === "string" ? value : "";

export class Work {
  private readonly studio: Studio;
  private readonly uploads = new Map<string, { parts: Buffer[]; next: number; total: number; size: number; at: number }>();
  constructor(studio: Studio) { this.studio = studio; }

  private async context(fresh = false): Promise<{ table: NodeTable; installed: Awaited<ReturnType<Studio["library"]["installed"]>>["installed"] }> {
    const table = await this.studio.engine.need().table(fresh), { installed } = await this.studio.library.installed();
    return { table, installed };
  }

  private readonly recordOf: RecordOf = (file) => this.studio.loras?.recordOf(file);

  async plan(input: Dict): Promise<Dict> {
    const request = typeof input.request === "string" ? input.request.trim() : "";
    if (!request) throw new ComfyError(422, "need_prompt", "先写一句你想要什么", "Say what you want first");
    keepInside([request]);
    if (isDict(input.graph)) return prepare(this.studio, readGraph(input.graph), request, input);
    const { table, installed } = await this.context(), around = await this.studio.around(installed), { lists } = await this.studio.library.installed(), ideas = this.studio.community.ideas();
    const task = isTask(input.task) && input.task !== "custom" ? input.task : null, chosen = typeof input.recipe === "string" ? findRecipe(input.recipe) : null, params = isDict(input.params) ? input.params : {};
    // Only what can run at once is offered to the text model; anything to download is the person's to decide.
    const near: Task = task ?? (list(params.images).length ? "edit" : "t2i"), open = !chosen && FLOW_TASKS.has(near) && !params.mask && !params.video, flows = (open ? suggestFlows(ideas, { task: near, request, goal: null, recipe: null }, around) : []).filter((row) => row.kind === "flow" && row.ready && !row.lacks.length && row.steps.length > 1 && row.total?.fit !== "tight").slice(0, 5)
      .flatMap((row): FlowWords[] => { const [first] = findIdea(ideas, row.id).steps; return first && "recipe" in first ? [{ id: row.id, recipe: kitchenFor(row.task, around, null, {}).recipe(first.recipe).id, about: row.good.en }] : []; });
    const result = await plan({ request, task, recipe: chosen?.id ?? null, params, language: input.language === "en" ? "en" : "zh" }, { ...around, table, recordOf: this.recordOf, loraFiles: lists.get("loras") ?? [], flows, ask: this.ask });
    const { recipe, workflow, ...rest } = result, idea = workflow ? findIdea(ideas, workflow) : null;
    const graph = idea ? buildIdea(idea.steps, idea.task, kitchenFor(idea.task, around, recipe, { ...result.params })) : result.graph, problems = idea ? validateGraph(graph, table) : result.problems;
    return {
      ...rest, graph, problems, decided: this.decided(graph, table, chosen ?? recommend(near, around), params, request, installed), recipe: recipe.id, task: recipe.task, missing: resolveParts(recipe, result.params, installed).missing.map((row) => row.file), workflow: idea && { id: idea.id, title: idea.title },
      flow: describeFlow(graph, table, around.machine, idea || result.changes ? null : { recipe, params: result.params }),
    };
  }
  private readonly ask: Ask = (messages, tokens, about) => this.studio.ask(messages, tokens, null, about);
  /** What the text model chose otherwise than the form would have drawn it without it. */
  private decided(graph: Graph, table: NodeTable, recipe: Recipe | null, params: Dict, request: string, installed: Parameters<typeof resolveParts>[2]): Difference[] {
    try { if (!recipe) return []; const plain = complete(recipe, { ...params, prompt: request }); while (plain.images.length < (recipe.pictures?.min ?? 0)) plain.images.push("picture.png"); return compare(recipe.build(plain, resolveParts(recipe, plain, installed).file), graph, table); } catch { return []; }
  }

  /** Plans, and draws at once where the user does not want to look at plans first. */
  async planned(input: Dict): Promise<Dict> {
    if (input.redo) return redo(this.studio, input);
    const made = await this.plan(input), clear = !(made.problems as Problem[]).length && !(made.missing as string[]).length;
    if (this.studio.store.settings().reviewPlan || !clear || typeof input.runs !== "number") return { plan: made, jobs: [] };
    const jobs = await this.submit({ graph: made.graph, recipe: made.recipe as string | null, params: made.params as Dict, task: made.task as Task, title: made.title as string, request: String(input.request), runs: input.runs, clear: input.clear === true, wrote: this.credited(made.decided) });
    return { plan: made, jobs: jobs.map((job) => job.id) };
  }

  /** Who prepares what is being prepared right now, and what was decided about it. */
  credited(did: unknown): Job["wrote"] { const wrote = this.studio.thoughts.credit(""); return wrote ? { ...wrote, ...(Array.isArray(did) && did.length ? { did: did.slice(0, 12) as Difference[] } : {}) } : undefined; }

  /** The workflow a request would run, without running it. */
  async preview(input: SubmitInput): Promise<Dict> {
    const { installed } = await this.studio.library.installed(), { graph, recipe, params } = await this.build(input), table = await this.studio.engine.client?.table() ?? null;
    const seen = await this.studio.flows.describe(graph, recipe && params ? { recipe, params } : null, table);
    return { ...seen, ...(input.draft ? { problems: seen.problems.filter((row) => row.code !== "need_file") } : {}), recipe: recipe?.id ?? null, params, missing: recipe && params ? resolveParts(recipe, params, installed).missing.map((row) => row.file) : [] };
  }

  private async build(input: SubmitInput): Promise<{ graph: Graph; recipe: Recipe | null; params: Params | null }> {
    const recipe = input.recipe ? needRecipe(input.recipe) : null;
    if (input.graph !== undefined && input.graph !== null) {
      const graph = readGraph(input.graph), { words } = input;
      return { graph: isDict(words) ? fillIn(graph, { prompt: word(words.prompt), negative: word(words.negative), images: list(words.images), video: word(words.video), fresh: words.fresh === true }, this.studio.engine.client?.cachedTable ?? null) : graph, recipe, params: recipe && input.params ? complete(recipe, input.params) : null };
    }
    if (!recipe) throw new ComfyError(400, "bad_request", "要给出工作流或任务", "Give a workflow or a task");
    const { installed } = await this.studio.library.installed(), given = complete(recipe, input.params), missing = input.draft ? null : missingInput(recipe, given);
    if (missing) throw missing;
    if (input.draft) { while (given.images.length < (recipe.pictures?.min ?? 0)) given.images.push("picture.png"); given.mask ||= "mask.png"; given.video ||= "video.mp4"; }
    // ComfyUI takes a name only in the spelling of its own list, and on Windows that has backslashes.
    const listed = given.loras.length ? (await this.studio.library.installed()).lists.get("loras") ?? [] : [], spelled = given.loras.map((use) => ({ ...use, name: asListed(use.name, listed) }));
    const params = withTriggers({ ...given, loras: spelled, lora: spelled[0]?.name ?? "" }, this.recordOf);
    return { graph: recipe.build(params, resolveParts(recipe, params, installed).file), recipe, params };
  }

  /** Check, then queue. A workflow with problems is not queued; the answer lists all of them. */
  async submit(input: SubmitInput): Promise<Job[]> {
    const client = this.studio.engine.need(), built = await this.build(input);
    let table = await client.table(), problems = validateGraph(built.graph, table, { allowPaid: !built.recipe });
    // The list of files may be older than a download or a new extension: read it again before saying no.
    if (problems.length) { table = await client.table(true); problems = validateGraph(built.graph, table, { allowPaid: !built.recipe }); }
    if (problems.length) throw refusal(problems);
    const said = saidIn(built.graph, table);
    keepInside([...said.words, input.request, input.title], said.names);
    const runs = Math.min(MAX_RUNS, Math.max(1, Math.round(Number(input.runs) || 1))), jobs: Job[] = [], flow = describeFlow(built.graph, table, await this.studio.machine()), passes = flow.stages.filter((stage) => stage.kind === "sample").map((stage) => ({ node: stage.id, share: stage.cost?.share ?? 0, name: stage.name })), wrote = input.wrote ?? (word(input.thought) ? this.studio.thoughts.credit(word(input.thought)) : null), parts = input.clear && !input.chain && !input.training ? split(built.graph, table) : [];
    if (parts.length > 1) {
      const { clear: _clear, runs: _runs, graph: _graph, params: _params, words: _words, thought: _thought, ...more } = input, set = runs > 1 ? randomUUID() : null;
      for (let run = 0; run < runs; run += 1) jobs.push(await this.studio.relays.start(run ? split(reseed(built.graph), table) : parts, { ...more, recipe: null, title: (input.title ?? "").trim() || (input.request ?? "").trim().slice(0, 40), ...(set ? { set } : {}), ...(wrote ? { wrote } : {}) }));
      return jobs;
    }
    await this.studio.room.forPictures(flow.total?.whole ?? null);
    for (let run = 0; run < runs; run += 1) {
      const graph = run === 0 ? built.graph : reseed(built.graph), params = built.params && run > 0 ? { ...built.params, seed: seedOf(graph) ?? built.params.seed } : built.params;
      // A LoRA in training draws nothing to look at.
      const seen = input.training ? null : withLooks(graph, table), sent = seen?.graph ?? graph, course = seen && passes.length ? passes.map((pass, at) => ({ ...pass, frames: [], steps: 0, ...(seen.results.has(at + 1) ? { look: "result" as const } : {}) })) : null;
      const job: Job = {
        id: randomUUID(), createdAt: Date.now(), startedAt: null, finishedAt: null, state: "waiting", task: built.recipe?.task ?? (isTask(input.task) ? input.task : "custom"), recipe: built.recipe?.id ?? null,
        title: (input.title ?? "").trim().slice(0, 80) || (params?.prompt || input.request || "ComfyUI").trim().slice(0, 40), request: (input.request ?? "").slice(0, 6000), params, graph, outputs: [], problem: null,
        from: input.from ?? null, source: input.source ?? "panel", favourite: false, engine: this.studio.engine.stats?.version ?? null, ...(input.training ? { training: input.training } : {}), ...(passes.length > 1 ? { passes } : {}),
        ...(course ? { course } : {}), ...(seen && Object.keys(seen.looks).length ? { looks: seen.looks } : {}), ...(input.set ? { set: input.set } : runs > 1 ? { set: jobs[0]?.id ?? "" } : {}), ...(input.chain ? { chain: input.chain } : {}), ...(input.later?.length ? { later: input.later } : {}), ...(input.round ? { round: input.round } : {}), ...(wrote ? { wrote } : {}),
      };
      if (job.set === "") job.set = job.id;
      // On record before it is sent: an event can arrive before the answer does.
      this.studio.store.add(job);
      this.studio.jobs.follow(job);
      try { await client.submit(sent, job.id, this.studio.jobs.clientId); }
      catch (error) {
        this.studio.store.remove(job.id);
        this.studio.changed();
        if (error instanceof Rejected) throw refusal(error.problems);
        throw error;
      }
      if (job.state === "waiting") job.state = "queued";
      jobs.push(job);
    }
    this.studio.tidyLooks();
    this.studio.store.flush();
    this.studio.changed();
    return jobs;
  }

  /** The stages of what a job drew, as they were; null for a graph that can not be read any more. */
  async flowOf(job: Job): Promise<FlowView | null> { try { return describeFlow(job.graph, this.studio.engine.client?.cachedTable ?? null, await this.studio.machine()); } catch { return null; } }

  /** The jobs that are one run to a person: mostly one, several where the memory was cleared in between. */
  runOf(job: Job): Job[] { const { chain } = job; return chain ? this.studio.store.list().filter((row) => row.chain?.id === chain.id).sort((a, b) => a.chain!.at - b.chain!.at) : [job]; }
  /** What a run drew as one workflow, also where it was drawn in parts. */
  whole(job: Job): Graph { const [first] = this.runOf(job); return job.chain && first?.later ? join([first.graph, ...first.later]) : job.graph; }
  async remove(id: string): Promise<void> { for (const job of this.runOf(this.job(id))) { await this.cancel(job.id).catch(() => undefined); this.studio.store.remove(job.id); } this.studio.changed(); }

  job(id: string): Job {
    const job = this.studio.store.job(id);
    if (!job) throw new ComfyError(404, "unknown_job", "找不到这个作品", "This piece could not be found");
    return job;
  }

  /** Once more: exactly the same, with a new seed, or in a smaller version that needs less memory. */
  async again(id: string, how: { newSeed?: boolean; lighter?: boolean }): Promise<Job[]> {
    const job = this.job(id), recipe = job.recipe ? findRecipe(job.recipe) : null, source = this.whole(job), common = { ...(job.chain ? { clear: true } : {}), title: job.title, request: job.request, from: job.id, task: job.task, ...(job.wrote ? { wrote: job.wrote } : {}) };
    if (how.lighter && (job.passes || !recipe)) {
      // A workflow keeps all its stages and only becomes smaller.
      const [first] = describeFlow(source, null, await this.studio.machine()).stages.filter((stage) => stage.kind === "sample"), size = first?.size;
      if (!size) throw new ComfyError(409, "cannot_shrink", "这个工作流的大小跟着图片走，换一张小一点的图", "The size of this workflow follows its picture; use a smaller one");
      const { graph } = await this.studio.flows.change({ graph: source, change: { op: "size", width: size.width * 0.75, height: size.height * 0.75 } });
      return this.submit({ ...common, ...(recipe ? { recipe: recipe.id } : {}), graph, ...(job.params ? { params: { ...job.params, width: Math.round(size.width * 0.75 / 16) * 16, height: Math.round(size.height * 0.75 / 16) * 16 } } : {}) });
    }
    if (how.lighter) {
      if (!recipe || !job.params) throw new ComfyError(409, "cannot_shrink", "这个工作流请在参数里自己调小尺寸", "Make the size of this workflow smaller yourself in its settings");
      return this.submit({ ...common, recipe: recipe.id, params: lighter(recipe, job.params) as unknown as Dict });
    }
    const graph = how.newSeed ? reseed(source) : source;
    return this.submit({ ...common, ...(recipe ? { recipe: recipe.id } : {}), graph, ...(job.params ? { params: { ...job.params, seed: seedOf(graph) ?? job.params.seed } } : {}) });
  }

  async cancel(id: string): Promise<void> {
    const job = this.job(id);
    if (job.chain) this.studio.relays.stop(job.chain.id);
    if (FINISHED.has(job.state)) return;
    const client = this.studio.engine.client;
    if (!client) { this.studio.jobs.finish(job, "cancelled"); return; }
    const waiting = job.state !== "running";
    await client.cancel(id);
    // A waiting job leaves the queue without any event; a running one reports that it was interrupted.
    if (waiting) this.studio.jobs.finish(job, "cancelled"); else void this.studio.jobs.recheck();
  }
  /** Everything that is being made. A LoRA in training is not among it: it would be lost, and it has a button of its own. */
  async cancelAll(): Promise<number> { const active = this.studio.jobs.active().filter((job) => !job.training); for (const job of [...active].reverse()) await this.cancel(job.id).catch(() => undefined); return active.length; }

  async edit(input: Dict): Promise<Dict> {
    const instruction = typeof input.instruction === "string" ? input.instruction.trim() : "", graph = readGraph(input.graph);
    const { table } = await this.context(), language = input.language === "en" ? "en" as const : "zh" as const;
    if (Array.isArray(input.ops)) { const next = applyOps(graph, readOps(input.ops)); return { ...await this.studio.flows.describe(next, null, table), diff: diffGraph(graph, next), summary: "" }; }
    if (!instruction) throw new ComfyError(422, "need_instruction", "写一句要怎么改", "Say what to change");
    keepInside([instruction]);
    const result = await edit(graph, instruction, language, { table, ask: this.ask });
    return { ...result, ...await this.studio.flows.describe(result.graph, null, table), diff: diffGraph(graph, result.graph) };
  }

  /** Let the text model fix a failed job, or a workflow that was not accepted, from the exact errors. */
  async repair(input: Dict): Promise<Dict> {
    const job = typeof input.job === "string" ? this.job(input.job) : null, graph = job ? job.graph : readGraph(input.graph), { table } = await this.context(true);
    const problems = job?.problem ? [job.problem] : validateGraph(structuredClone(graph), table);
    if (!problems.length) throw new ComfyError(409, "nothing_wrong", "这个工作流没有发现问题", "No problem was found in this workflow");
    const result = await repair(graph, problems, input.language === "en" ? "en" : "zh", { table, ask: this.ask });
    return { ...result, ...await this.studio.flows.describe(result.graph, null, table), diff: diffGraph(graph, result.graph), recipe: job?.recipe ?? null, title: job?.title ?? "" };
  }

  async open(value: unknown, title = ""): Promise<Dict> {
    const { table } = await this.context(), converted = convertWorkflow(value, table);
    return this.opened(converted, table, title);
  }
  async openTemplate(name: string): Promise<Dict> { const { table } = await this.context(), found = await this.studio.library.openTemplate(name); return this.opened(found, table, found.title); }
  private async opened(converted: { graph: Graph; models: ModelHint[]; notes: string[] }, table: NodeTable, title: string): Promise<Dict> {
    const seen = await this.studio.flows.describe(converted.graph, null, table), wanted = new Set(seen.problems.filter((problem) => problem.code === "missing_model").map((problem) => String(problem.value).split(/[\\/]/u).at(-1))), own = converted.models.filter((model) => wanted.has(model.name));
    // Addresses the file itself names come first; the catalogue helps out with the others.
    return { ...converted, ...seen, title, download: [...own, ...seen.download.filter((hint) => !own.some((model) => model.name === hint.name))] };
  }

  async nodes(query: string): Promise<NodeSpec[]> { const { table } = await this.context(), exact = table.get(query); return exact ? [exact] : searchNodes(table, query, 40); }

  /** Files come in pieces, because a request may not be larger than one megabyte. */
  async upload(input: Dict): Promise<Dict> { const bytes = this.collect(input); return typeof bytes === "number" ? { received: bytes } : this.store(bytes); }
  /** The whole file once its last piece is here; until then how many there are. */
  collect(input: Dict): Buffer | number {
    const id = typeof input.id === "string" && /^[\w-]{8,64}$/u.test(input.id) ? input.id : null, index = Number(input.index), total = Number(input.total), data = input.data;
    if (!id || !Number.isInteger(index) || !Number.isInteger(total) || total < 1 || total > 600 || typeof data !== "string" || data.length > CHUNK) throw new ComfyError(400, "bad_upload", "上传内容不对", "The upload is not valid");
    for (const [key, row] of this.uploads) if (Date.now() - row.at > UPLOAD_IDLE_MS) this.uploads.delete(key);
    if (index === 0) this.uploads.set(id, { parts: [], next: 0, total, size: 0, at: Date.now() });
    const entry = this.uploads.get(id);
    if (!entry || entry.next !== index || entry.total !== total) { this.uploads.delete(id); throw new ComfyError(409, "bad_upload", "上传中断了，请重新放一次", "The upload was interrupted; add the file again"); }
    const bytes = Buffer.from(data, "base64");
    entry.parts.push(bytes); entry.next += 1; entry.size += bytes.length; entry.at = Date.now();
    if (entry.size > MAX_VIDEO) { this.uploads.delete(id); throw tooLarge(); }
    if (entry.next < total) return entry.next;
    this.uploads.delete(id);
    return Buffer.concat(entry.parts);
  }
  async store(bytes: Buffer): Promise<Dict> {
    const kind = sniff(bytes);
    if (!kind) throw new ComfyError(415, "bad_file", "只支持 PNG、JPG、WebP 图片和 MP4、MOV、WebM 视频", "Only PNG, JPG and WebP pictures and MP4, MOV and WebM videos are supported");
    if (!kind.video && bytes.length > MAX_PICTURE) throw tooLarge();
    const name = await this.studio.engine.need().upload(`${randomUUID()}.${kind.extension}`, bytes, kind.mime);
    return { name, media: kind.video ? "video" : "image" };
  }

  /** What a sampling left, or how it looked at one of its steps. */
  async look(id: string, pass: number, step: number | null): Promise<{ bytes: Buffer; type: string }> {
    const job = this.job(id), { client } = this.studio.engine;
    // Jobs from before 1.3.0: only the first sampling, and only until ComfyUI is started again.
    if (!job.course && job.look && pass === 1 && step === null && client) return client.media(job.look);
    return this.studio.looks.read(id, pass, step);
  }
  async useLook(id: string, pass: number): Promise<Dict> { const { bytes } = await this.look(id, pass, null); return this.store(bytes); }
  /** Bring a result back as the source of the next step. */
  async useOutput(id: string, index: number): Promise<Dict> { const { bytes } = await this.output(id, index); return this.store(bytes); }
  async output(id: string, index: number): Promise<{ bytes: Buffer; type: string; filename: string }> {
    const file = this.job(id).outputs[index];
    if (!file) throw new ComfyError(404, "result_gone", "没有这个结果", "There is no such result");
    const { client } = this.studio.engine, found = client ? await client.media(file) : await this.fromDisk(file);
    return { ...found, filename: file.filename };
  }
  /** While ComfyUI is stopped, its results are read from its own folders. */
  private async fromDisk(file: OutputFile): Promise<{ bytes: Buffer; type: string }> {
    const installation = await this.studio.installation(), folder = installation && resolve(installation.data, file.type === "temp" ? "temp" : "output"), path = folder && resolve(folder, file.subfolder, file.filename);
    const gone = (): ComfyError => new ComfyError(409, "engine_off", "ComfyUI 没有在运行，启动以后就能看到", "ComfyUI is not running; the result shows once it does");
    if (!folder || !path || !path.startsWith(folder + sep)) throw gone();
    try {
      // A link inside the folder must not lead out of it.
      if (!(await realpath(path)).startsWith(await realpath(folder) + sep)) throw gone();
      const bytes = await readFile(path);
      return { bytes, type: sniff(bytes)?.mime ?? "application/octet-stream" };
    } catch { throw gone(); }
  }
  async input(name: string): Promise<{ bytes: Buffer; type: string }> {
    const parts = name.split("/");
    if (parts.length > 3 || parts.some((part) => !/^[\w][\w .()-]{0,200}$/u.test(part))) throw new ComfyError(400, "bad_name", "文件名不对", "The file name is not valid");
    return this.studio.engine.need().media({ filename: parts.at(-1)!, subfolder: parts.slice(0, -1).join("/"), type: "input", media: "image" });
  }

  async recommended(task: Task): Promise<Recipe | null> { return recommend(task, await this.studio.around((await this.studio.library.installed()).installed)); }
}

/** What a workflow says of its picture, without the things to avoid, and the names of the files it uses. */
function saidIn(graph: Graph, table: NodeTable): { words: string[]; names: string[] } {
  const stages = readStages(graph, table), avoided = new Set(stages.flatMap((stage) => stage.settings.filter((row) => row.key === "negative").map((row) => `${row.node}.${row.input}`))), files = new Set(stages.flatMap((stage) => stage.models.map((row) => `${row.node}.${row.input}`))), out: { words: string[]; names: string[] } = { words: [], names: [] };
  for (const [id, node] of Object.entries(graph)) for (const [input, value] of Object.entries(node.inputs)) if (typeof value === "string" && !avoided.has(`${id}.${input}`)) (files.has(`${id}.${input}`) || /\.(?:safetensors|gguf|ckpt|pth?|bin|png|jpe?g|webp|mp4|webm)$/iu.test(value) ? out.names : out.words).push(value);
  return out;
}
const flat = (name: string): string => name.replaceAll("\\", "/");
export const asListed = (name: string, listed: readonly string[]): string => listed.includes(name) ? name : listed.find((item) => flat(item) === flat(name)) ?? name;
const tooLarge = (): ComfyError => new ComfyError(413, "too_large", "文件太大：图片不超过 40 MB，视频不超过 300 MB", "The file is too large: pictures up to 40 MB, videos up to 300 MB");
const refusal = (problems: Problem[]): ComfyError => new ComfyError(422, "not_ready", problems[0]!.text.zh, problems[0]!.text.en, { problems });

function seedOf(graph: Graph): number | null {
  for (const node of Object.values(graph)) for (const name of SEED_INPUTS) { const value = node.inputs[name]; if (typeof value === "number" && node.inputs.add_noise !== "disable") return value; }
  return null;
}
/** One new seed wherever the old one stood; fixed zero seeds of second passes stay. */
export function reseed(graph: Graph): Graph {
  const next = structuredClone(graph), old = seedOf(graph), seed = randomSeed();
  for (const node of Object.values(next)) for (const name of SEED_INPUTS) if (typeof node.inputs[name] === "number" && (old === null || node.inputs[name] === old || node.inputs.add_noise !== "disable" && node.inputs[name] !== 0)) node.inputs[name] = seed;
  return next;
}
/** The same idea with less memory: three quarters of each side, one picture, a shorter clip, the text encoder on the CPU. */
export function lighter(recipe: Recipe, params: Params): Params {
  const shrink = (key: "width" | "height" | "seconds" | "scale", factor: number): number => { const spec = recipe.params[key]; return isNumberSpec(spec) ? Math.max(spec.min, params[key] * factor) : params[key]; };
  return { ...params, width: shrink("width", 0.75), height: shrink("height", 0.75), seconds: shrink("seconds", 0.6), scale: shrink("scale", 0.75), batch: 1, encoderOnCpu: true };
}
