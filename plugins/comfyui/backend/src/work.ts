/** Making things: plan, submit, repeat, change, repair, and moving pictures in and out of ComfyUI. */
import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { findRecipe, needRecipe, recommend } from "./catalog.ts";
import { Rejected } from "./client.ts";
import { convertWorkflow, type ModelHint } from "./convert.ts";
import { edit, plan, repair } from "./director.ts";
import { applyOps, diffGraph, readGraph, readOps, type Graph } from "./graph.ts";
import { searchNodes, type NodeSpec, type NodeTable } from "./nodes.ts";
import { complete, isNumberSpec, missingInput, randomSeed, resolveParts, withTriggers, type RecordOf, type Recipe } from "./recipes.ts";
import type { Job } from "./store.ts";
import type { Studio } from "./studio.ts";
import { fieldsOf } from "./templates.ts";
import { ComfyError, FINISHED, isDict, isTask, type Dict, type OutputFile, type Params, type Problem, type Task } from "./types.ts";
import { validateGraph } from "./validate.ts";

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
}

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
    const { table, installed } = await this.context(), around = await this.studio.around(installed), { lists } = await this.studio.library.installed();
    const result = await plan({
      request, task: isTask(input.task) && input.task !== "custom" ? input.task : null, recipe: typeof input.recipe === "string" && findRecipe(input.recipe) ? input.recipe : null,
      params: isDict(input.params) ? input.params : {}, language: input.language === "en" ? "en" : "zh",
    }, { ...around, table, recordOf: this.recordOf, loraFiles: lists.get("loras") ?? [], ask: (messages, tokens) => this.studio.ask(messages, tokens) });
    const { recipe, ...rest } = result;
    return { ...rest, recipe: recipe.id, task: recipe.task, missing: resolveParts(recipe, result.params, installed).missing.map((row) => row.file) };
  }

  /** The workflow a request would run, without running it. */
  async preview(input: SubmitInput): Promise<Dict> {
    const { table } = await this.context(), { graph, recipe, params } = await this.build(input);
    const problems = validateGraph(graph, table, { allowPaid: recipe === null });
    return { graph, problems, fields: fieldsOf(graph, table), recipe: recipe?.id ?? null, params };
  }

  private async build(input: SubmitInput): Promise<{ graph: Graph; recipe: Recipe | null; params: Params | null }> {
    const recipe = input.recipe ? needRecipe(input.recipe) : null;
    if (input.graph !== undefined && input.graph !== null) return { graph: readGraph(input.graph), recipe, params: recipe && input.params ? complete(recipe, input.params) : null };
    if (!recipe) throw new ComfyError(400, "bad_request", "要给出工作流或任务", "Give a workflow or a task");
    const { installed } = await this.context(), given = complete(recipe, input.params), missing = missingInput(recipe, given);
    if (missing) throw missing;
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
    const runs = Math.min(MAX_RUNS, Math.max(1, Math.round(Number(input.runs) || 1))), jobs: Job[] = [];
    for (let run = 0; run < runs; run += 1) {
      const graph = run === 0 ? built.graph : reseed(built.graph), params = built.params && run > 0 ? { ...built.params, seed: seedOf(graph) ?? built.params.seed } : built.params;
      const job: Job = {
        id: randomUUID(), createdAt: Date.now(), startedAt: null, finishedAt: null, state: "waiting", task: built.recipe?.task ?? (isTask(input.task) ? input.task : "custom"), recipe: built.recipe?.id ?? null,
        title: (input.title ?? "").trim().slice(0, 80) || (params?.prompt || input.request || "ComfyUI").trim().slice(0, 40), request: (input.request ?? "").slice(0, 6000), params, graph, outputs: [], problem: null,
        from: input.from ?? null, source: input.source ?? "panel", favourite: false, engine: this.studio.engine.stats?.version ?? null, ...(input.training ? { training: input.training } : {}),
      };
      // On record before it is sent: an event can arrive before the answer does.
      this.studio.store.add(job);
      this.studio.jobs.follow(job);
      try { await client.submit(graph, job.id, this.studio.jobs.clientId); }
      catch (error) {
        this.studio.store.remove(job.id);
        this.studio.changed();
        if (error instanceof Rejected) throw refusal(error.problems);
        throw error;
      }
      if (job.state === "waiting") job.state = "queued";
      jobs.push(job);
    }
    this.studio.store.flush();
    this.studio.changed();
    return jobs;
  }

  job(id: string): Job {
    const job = this.studio.store.job(id);
    if (!job) throw new ComfyError(404, "unknown_job", "找不到这个作品", "This piece could not be found");
    return job;
  }

  /** Once more: exactly the same, with a new seed, or in a smaller version that needs less memory. */
  async again(id: string, how: { newSeed?: boolean; lighter?: boolean }): Promise<Job[]> {
    const job = this.job(id), recipe = job.recipe ? findRecipe(job.recipe) : null, common = { title: job.title, request: job.request, from: job.id, task: job.task };
    if (how.lighter) {
      if (!recipe || !job.params) throw new ComfyError(409, "cannot_shrink", "这个工作流请在参数里自己调小尺寸", "Make the size of this workflow smaller yourself in its settings");
      return this.submit({ ...common, recipe: recipe.id, params: lighter(recipe, job.params) as unknown as Dict });
    }
    const graph = how.newSeed ? reseed(job.graph) : job.graph;
    return this.submit({ ...common, ...(recipe ? { recipe: recipe.id } : {}), graph, ...(job.params ? { params: { ...job.params, seed: seedOf(graph) ?? job.params.seed } } : {}) });
  }

  async cancel(id: string): Promise<void> {
    const job = this.job(id);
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
    if (Array.isArray(input.ops)) { const next = applyOps(graph, readOps(input.ops)); return { graph: next, problems: validateGraph(next, table, { allowPaid: true }), diff: diffGraph(graph, next), fields: fieldsOf(next, table), summary: "" }; }
    if (!instruction) throw new ComfyError(422, "need_instruction", "写一句要怎么改", "Say what to change");
    const result = await edit(graph, instruction, language, { table, ask: (messages, tokens) => this.studio.ask(messages, tokens) });
    return { ...result, diff: diffGraph(graph, result.graph), fields: fieldsOf(result.graph, table) };
  }

  /** Let the text model fix a failed job, or a workflow that was not accepted, from the exact errors. */
  async repair(input: Dict): Promise<Dict> {
    const job = typeof input.job === "string" ? this.job(input.job) : null, graph = job ? job.graph : readGraph(input.graph), { table } = await this.context(true);
    const problems = job?.problem ? [job.problem] : validateGraph(structuredClone(graph), table);
    if (!problems.length) throw new ComfyError(409, "nothing_wrong", "这个工作流没有发现问题", "No problem was found in this workflow");
    const result = await repair(graph, problems, input.language === "en" ? "en" : "zh", { table, ask: (messages, tokens) => this.studio.ask(messages, tokens) });
    return { ...result, diff: diffGraph(graph, result.graph), fields: fieldsOf(result.graph, table), recipe: job?.recipe ?? null, title: job?.title ?? "" };
  }

  async open(value: unknown, title = ""): Promise<Dict> {
    const { table } = await this.context(), converted = convertWorkflow(value, table);
    return this.opened(converted, table, title);
  }
  async openTemplate(name: string): Promise<Dict> { const { table } = await this.context(), found = await this.studio.library.openTemplate(name); return this.opened(found, table, found.title); }
  private opened(converted: { graph: Graph; models: ModelHint[]; notes: string[] }, table: NodeTable, title: string): Dict {
    const problems: Problem[] = validateGraph(converted.graph, table, { allowPaid: true });
    const wanted = new Set(problems.filter((problem) => problem.code === "missing_model").map((problem) => String(problem.value).split(/[\\/]/u).at(-1)));
    return { ...converted, title, problems, fields: fieldsOf(converted.graph, table), download: converted.models.filter((model) => wanted.has(model.name)) };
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
