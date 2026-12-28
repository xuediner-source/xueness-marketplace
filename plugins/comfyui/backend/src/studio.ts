/**
 * One studio per state directory: the engine, the jobs, the library and what the host lends. The panel's routes and
 * the agent tools share it, so a picture asked for in a chat shows in the panel and the other way round.
 */
import { join, resolve } from "node:path";
import { Accounts } from "./accounts.ts";
import type { Machine, Surroundings } from "./catalog.ts";
import { validPort, type ComfyClient } from "./client.ts";
import { Community } from "./community.ts";
import { Engine } from "./engine.ts";
import { Finder } from "./find.ts";
import { Hub } from "./hub.ts";
import { JobTracker } from "./jobs.ts";
import { LearnedModels } from "./learned.ts";
import { Library } from "./library.ts";
import { describeInstall, inspect, type Installation } from "./locate.ts";
import { LookBook } from "./looks.ts";
import { LoraMarket } from "./loras.ts";
import { Relays } from "./relay.ts";
import { Room, type LocalPort } from "./room.ts";
import type { Message } from "./prompts.ts";
import type { Installed } from "./recipes.ts";
import { OFFICIAL, canInstall, vendorOf } from "./setup.ts";
import { cleanArgs, readTextModel, Store, type Job, type Settings, type TextModel } from "./store.ts";
import { ASKING, isStopped, Thoughts, type Watch } from "./thoughts.ts";
import { Trainer } from "./train.ts";
import { ComfyError, FINISHED, GB, isDict, text, type Dict, type Text } from "./types.ts";
import { Shelf } from "./shelf.ts";
import { Work } from "./work.ts";
import { Workflows } from "./workflows.ts";

/** What Xueness lends: its text models and its look at the hardware. All optional, so older hosts still work. */
export interface HostPorts {
  /** `watch`: told what the model thinks and writes meanwhile, and able to stop it. Hosts before 0.2.13 leave it out. */
  text?(model: TextModel | null, messages: Message[], maxOutputTokens: number, watch?: Watch): Promise<string | null>;
  /** The host passes the model's words on while they come. */
  streams?: boolean;
  textModels?(): { providerId: string; model: string | null; name: string; source?: string }[];
  /** Text models on this computer, which want the same graphics card. Hosts before 0.2.14 do not lend it. */
  local?: LocalPort;
  hardware?(): Promise<{ gpus: { name: string; vramBytes: number | null; integrated: boolean }[]; ramBytes: number | null; unifiedMemory: boolean }>;
}
export interface StudioOptions extends HostPorts {
  stateDir: string;
  enabled(): boolean;
  installed?(): boolean;
  env?: NodeJS.ProcessEnv;
  /** Tests only: stands in for the network. */
  fetcher?: typeof fetch;
}

/** Some services refuse a long answer limit outright instead of using what they have; GLM-4V-Flash takes at most 1024. The host may only say that the request failed. */
const SHORT_ANSWER = 1000, TOO_LONG = /max_?\s?(?:output_?|completion_?|new_?)?tokens|request (?:failed|rejected)|request_rejected|rejected|refused|bad request|\b4(?:00|22)\b/iu;
const COALESCE_MS = 120, MAX_WAIT_MS = 25_000, RECENT = 12, PROBE_PATIENCE_MS = 200, SEARCH_PATIENCE_MS = 6000;
const LOOKING: Machine = { gpu: null, vram: null, ram: null, shared: false, source: "looking", cpuOnly: false };

export class Studio {
  readonly store: Store;
  readonly engine: Engine;
  readonly jobs: JobTracker;
  /** What every sampling left to look at. */
  readonly looks: LookBook;
  readonly library: Library;
  readonly work: Work;
  /** Workflows drawn in parts, with the memory cleared in between. */
  readonly relays: Relays;
  /** Whose turn it is on the graphics card. */
  readonly room: Room;
  /** Suggestions, stages and the user's own workflows. */
  readonly flows: Workflows;
  readonly loras: LoraMarket;
  /** What the sites say now: lists, files, and the user's keys for them. */
  readonly community: Community;
  readonly hub: Hub;
  readonly accounts: Accounts;
  /** Models that came out after this version. */
  readonly learned: LearnedModels;
  /** LoRAs of the user's own. */
  readonly trainer: Trainer;
  readonly env: NodeJS.ProcessEnv;
  readonly managedRoot: string;
  readonly finder: Finder;
  /** What the text model is asked and says; it belongs to the service, whoever looks. */
  readonly thoughts: Thoughts;
  private host: HostPorts = {};
  private enabled: () => boolean;
  private rev = 1;
  private readonly waiters = new Set<() => void>();
  private pending: NodeJS.Timeout | null = null;
  private probe: Promise<Machine> | null = null;
  closed = false;

  constructor(options: StudioOptions) {
    this.enabled = options.enabled;
    this.env = options.env ?? process.env;
    this.store = new Store(options.stateDir);
    this.thoughts = new Thoughts(this.store, () => { this.changed(); });
    this.managedRoot = join(this.store.root, "engine");
    this.finder = new Finder({ env: this.env, managedRoot: this.managedRoot, wanted: () => this.store.settings().installation, changed: () => { this.changed(); } });
    this.looks = new LookBook(this.store.root);
    this.store.onGone = (id) => { this.looks.drop(id); };
    this.room = new Room(this, () => this.host.local);
    this.jobs = new JobTracker(this.store, this.looks, () => { this.changed(); this.room.rest(false); });
    this.engine = new Engine({
      store: this.store, env: this.env, changed: () => { this.changed(); },
      onUp: (client) => { this.jobs.attach(client); void this.warm(client); },
      onDown: () => { this.library.forget(); this.jobs.engineGone(); },
      onBack: (client) => { this.jobs.nudge(); this.library.forget(); void client.table(true).then(() => { this.changed(); }, () => undefined); },
    });
    this.jobs.onReturn = (client) => { if (this.engine.client === client) void client.table(true).then(() => { this.changed(); }, () => undefined); };
    const fetcher = options.fetcher ?? fetch;
    this.accounts = new Accounts(this.store, fetcher);
    this.community = new Community(this.store, fetcher);
    this.hub = new Hub(fetcher);
    this.library = new Library(this, fetcher);
    this.work = new Work(this);
    this.relays = new Relays(this);
    this.flows = new Workflows(this, new Shelf(this.store));
    this.loras = new LoraMarket(this, fetcher);
    this.learned = new LearnedModels(this);
    this.trainer = new Trainer(this);
    this.lend(options);
  }

  /** The agent tools may be created before the panel's routes; whoever knows the host's ports adds them. */
  lend(options: StudioOptions): void {
    this.enabled = options.enabled;
    for (const key of ["text", "textModels", "hardware", "streams", "local"] as const) if (options[key]) (this.host as Dict)[key] = options[key];
  }
  requireEnabled(): void { if (this.closed || !this.enabled()) throw new ComfyError(403, "plugin_disabled", "ComfyUI 插件没有启用", "The ComfyUI plugin is not enabled"); }

  /** Read the node definitions early: the first plan then does not wait for them. */
  private async warm(client: ComfyClient): Promise<void> { try { await client.table(); this.changed(); } catch { /* asked again when needed */ } }

  changed(): void {
    if (this.pending || this.closed) return;
    this.pending = setTimeout(() => { this.pending = null; this.rev += 1; for (const wake of [...this.waiters]) wake(); }, COALESCE_MS);
    this.pending.unref();
  }

  /** `model`: one the user picked for this question; without it the studio's own. `about`: what the question is for, in the user's words. */
  async ask(messages: Message[], maxOutputTokens: number, model: TextModel | null = null, about: Text = ASKING): Promise<string | null> {
    if (!this.host.text) throw new ComfyError(409, "no_text_model", "还没有可用的文本模型，先在 Xueness 的模型设置里加一个，也可以自己写提示词直接画", "No text model is available. Add one in Xueness's model settings, or write the prompt yourself and draw directly");
    if (model && !this.hasTextModel(model)) throw new ComfyError(409, "unknown_text_model", "选的文本模型已经不在了，请换一个", "The chosen text model is no longer there; pick another one");
    const asked = model ?? this.textModel(), name = this.nameOf(asked), send = (limit: number, why = about): Promise<string | null> => this.thoughts.question(why, name, (watch) => this.host.text!(asked, messages, limit, watch)), done = await this.room.forWords(asked);
    try {
      try { return await send(maxOutputTokens); }
      catch (error) { if (maxOutputTokens <= SHORT_ANSWER || !(error instanceof Error) || !TOO_LONG.test(error.message) || isStopped(error)) throw error; return await send(SHORT_ANSWER, text("它不接受这么长的回答，改短一点再问", "It does not take such a long answer; asked again with a shorter one")); }
    } catch (error) {
      if (isStopped(error)) throw error;
      const why = error instanceof Error ? error.message.slice(0, 300) : "";
      throw new ComfyError(502, "text_model_failed", `文本模型没有回应：${why}`, `The text model did not answer: ${why}`);
    } finally { done(); }
  }
  textModels(): { providerId: string; model: string | null; name: string; source?: string }[] { try { return this.host.textModels?.() ?? []; } catch { return []; } }
  nameOf(model: TextModel | null): string { const row = model && this.textModels().find((item) => item.providerId === model.providerId && (model.model === null || item.model === model.model)); return row?.name || row?.model || model?.model || model?.providerId || ""; }
  private hasTextModel(model: TextModel): boolean { return this.textModels().some((row) => row.providerId === model.providerId && (model.model === null || row.model === model.model)); }
  /** The user's choice while it still exists; otherwise the first one there is. */
  textModel(): TextModel | null {
    const list = this.textModels(), chosen = this.store.settings().textModel, kept = chosen !== null && this.hasTextModel(chosen);
    return kept ? chosen : list[0] ? { providerId: list[0].providerId, model: list[0].model } : null;
  }

  async machine(): Promise<Machine> {
    const stats = this.engine.stats;
    if (stats?.device) {
      const shared = stats.device.type === "mps";
      return { gpu: stats.device.name || null, vram: stats.device.vramTotal / GB, ram: stats.ramTotal / GB, shared, source: "comfyui", cpuOnly: stats.device.type === "cpu" };
    }
    this.probe ??= (async (): Promise<Machine> => {
      const unknown: Machine = { gpu: null, vram: null, ram: null, shared: false, source: "unknown", cpuOnly: false };
      if (!this.host.hardware) return unknown;
      try {
        const facts = await this.host.hardware(), best = [...facts.gpus].sort((a, b) => Number(a.integrated) - Number(b.integrated) || (b.vramBytes ?? 0) - (a.vramBytes ?? 0))[0];
        const ram = facts.ramBytes ? facts.ramBytes / GB : null;
        if (facts.unifiedMemory) return { gpu: best?.name ?? null, vram: ram, ram, shared: true, source: "probe", cpuOnly: false };
        return { gpu: best?.name ?? null, vram: best?.vramBytes ? best.vramBytes / GB : best ? null : 0, ram, shared: false, source: "probe", cpuOnly: !best || best.integrated };
      } catch { return unknown; }
    })();
    return this.probe;
  }
  /** Reading the hardware can take seconds on Windows; the panel opens without it and hears when it is there. */
  private async machineSoon(): Promise<Machine> {
    const known = this.machine();
    let timer: NodeJS.Timeout | undefined;
    const first = await Promise.race([known, new Promise<null>((done) => { timer = setTimeout(done, PROBE_PATIENCE_MS, null); })]);
    clearTimeout(timer);
    if (first) return first;
    void known.then(() => { this.changed(); });
    return LOOKING;
  }

  /** What advice about models depends on. */
  async around(installed: Installed): Promise<Surroundings> {
    const times = new Map<string, number[]>();
    for (const job of this.store.list()) if (job.state === "done" && job.recipe && job.startedAt && job.finishedAt) { const row = times.get(job.recipe) ?? []; if (row.length < 5) times.set(job.recipe, [...row, (job.finishedAt - job.startedAt) / 1000]); }
    return {
      machine: await this.machine(), installed, table: this.engine.client?.cachedTable ?? null, commercialOnly: this.store.settings().commercialOnly, unlocked: this.accounts.has("huggingface"),
      seconds: new Map([...times].map(([id, row]) => [id, [...row].sort((a, b) => a - b)[Math.floor(row.length / 2)]!])),
    };
  }

  /** Everything there is, looked for again. A drive that does not answer is not waited for; what is on it shows up later. */
  async installations(): Promise<Installation[]> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.finder.search(true), new Promise<void>((done) => { timer = setTimeout(done, SEARCH_PATIENCE_MS); })]);
    clearTimeout(timer);
    return this.finder.list();
  }
  /** The installation in use: the chosen one, or the only sensible find. `thorough`: wait for the search to end. */
  installation(thorough = false): Promise<Installation | null> { return this.finder.installation(thorough); }
  async choose(folder: string): Promise<Installation> {
    const found = await inspect(folder.trim(), this.managedRoot) ?? (await this.installations()).find((item) => resolve(item.root) === resolve(folder.trim()));
    if (!found) throw new ComfyError(422, "not_comfyui", "这个文件夹里没有找到 ComfyUI（应该能看到 main.py）", "No ComfyUI was found in this folder (it should contain main.py)");
    this.store.update({ installation: found.root });
    this.finder.reset();
    this.changed();
    return found;
  }

  /** Look for a running ComfyUI. Without one, jobs an earlier run left open will never end by themselves. */
  async look(): Promise<boolean> {
    const found = await this.engine.look();
    if (!found && this.engine.state === "stopped" && this.jobs.active().length) this.jobs.engineGone();
    return found;
  }

  /** Make sure something can draw: use a running ComfyUI, or start the installation that was found. */
  async ready(): Promise<ComfyClient> {
    this.requireEnabled();
    if (this.engine.state !== "running" && !await this.look()) {
      const installation = await this.installation(true);
      if (!installation) throw new ComfyError(409, "no_engine", "这台电脑还没有 ComfyUI，先到「引擎」里装一个", "This computer has no ComfyUI yet; get one under Engine");
      await this.launch(installation);
    }
    return this.engine.need();
  }
  /** Without any graphics card ComfyUI only starts when it is told to use the processor. */
  async launch(installation: Installation): Promise<void> {
    const machine = process.platform === "win32" ? await this.machine() : null;
    await this.engine.start(installation, machine?.source === "probe" && machine.gpu === null ? ["--cpu"] : []);
  }

  updateSettings(input: Dict): void {
    const patch: Partial<Settings> = {};
    if ("port" in input) { const port = validPort(input.port); if (!port) throw new ComfyError(400, "bad_port", "端口要在 1024 到 65535 之间", "The port must be between 1024 and 65535"); patch.port = port; }
    for (const key of ["stopOnExit", "reviewPlan", "welcomed", "commercialOnly"] as const) if (typeof input[key] === "boolean") patch[key] = input[key];
    if ("extraArgs" in input) patch.extraArgs = cleanArgs(input.extraArgs);
    if ("textModel" in input) patch.textModel = readTextModel(input.textModel);
    this.store.update(patch);
    this.changed();
  }

  /** Pictures of jobs that left the record go, and of older ones the moments in between. */
  tidyLooks(): void { for (const id of this.looks.tidy(this.store.list().map((job) => job.id))) for (const row of this.store.job(id)?.course ?? []) row.frames = []; }

  jobView(job: Job, position: number | null = null): Dict {
    const { graph, looks: _looks, later: _later, ...row } = job, preview = this.jobs.preview(job.id);
    return { ...row, nodes: Object.keys(graph).length, progress: this.jobs.progress(job.id), ...(job.passes ? { passed: this.jobs.passed(job) } : {}), previewAt: preview?.at ?? null, ...(preview?.node ? { previewOf: preview.node } : {}), ...(position !== null ? { position } : {}) };
  }

  async view(): Promise<Dict> {
    const machine = await this.machineSoon(), engine = this.engine, settings = this.store.settings(), all = this.store.list(), active = this.jobs.active(), waiting = active.filter((job) => job.state !== "running").reverse();
    const installation = engine.state === "running" && !engine.own ? null : await this.installation();
    return {
      rev: this.rev, enabled: true,
      engine: {
        state: engine.state, own: engine.own, url: engine.url, connected: this.jobs.connected && !engine.silent, version: engine.stats?.version ?? null, torch: engine.stats?.torch ?? null, python: engine.stats?.python ?? null,
        device: engine.stats?.device ?? null, ramFree: engine.stats?.ramFree ?? null, problem: engine.problem, log: engine.log.slice(-60), nodes: engine.client?.cachedTable?.size ?? null, read: engine.client?.readAt ?? null,
      },
      machine, installation: installation ? describeInstall(installation) : null, searching: !installation && engine.state !== "running" && this.finder.busy, vendor: vendorOf(machine.gpu), canInstall: canInstall(), official: OFFICIAL,
      settings: { ...settings, textModel: this.textModel() }, textModels: this.textModels(), canThink: this.host.text !== undefined && this.textModels().length > 0, streams: this.host.streams === true, thoughts: this.thoughts.view(),
      training: this.trainer.now(), relays: this.relays.view(), room: this.room.view(),
      jobs: [...active.filter((job) => !job.training), ...all.filter((job) => FINISHED.has(job.state) && !job.training).slice(0, RECENT)].map((job) => { const at = waiting.indexOf(job); return this.jobView(job, at < 0 ? null : at); }),
      total: all.filter((job) => !job.training).length, ...this.library.view(),
    };
  }
  /** Answers at once when something changed since `rev`, otherwise when it does, or after a while. */
  async live(rev: number, signal?: AbortSignal): Promise<Dict> {
    if (rev === this.rev && !this.closed) await new Promise<void>((done) => {
      const finish = (): void => { clearTimeout(timer); this.waiters.delete(finish); signal?.removeEventListener("abort", finish); done(); };
      const timer = setTimeout(finish, MAX_WAIT_MS);
      this.waiters.add(finish);
      signal?.addEventListener("abort", finish, { once: true });
    });
    this.requireEnabled();
    return this.view();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.pending) clearTimeout(this.pending);
    for (const wake of [...this.waiters]) wake();
    this.thoughts.close();
    this.room.close();
    this.library.close();
    this.trainer.close();
    this.jobs.detach();
    this.store.flush();
    await this.engine.close();
  }
}

const studios = new Map<string, Studio>();
export function acquireStudio(options: StudioOptions): Studio {
  const key = resolve(options.stateDir), known = studios.get(key);
  if (known && !known.closed) { known.lend(options); return known; }
  const studio = new Studio(options);
  studios.set(key, studio);
  return studio;
}
export async function releaseStudio(stateDir: string): Promise<void> {
  const key = resolve(stateDir), studio = studios.get(key);
  studios.delete(key);
  await studio?.close();
}
export const readBodyObject = (value: unknown): Dict => { if (value === null || value === undefined) return {}; if (!isDict(value)) throw new ComfyError(400, "bad_request", "请求内容必须是 JSON 对象", "The request body must be a JSON object"); return value; };
