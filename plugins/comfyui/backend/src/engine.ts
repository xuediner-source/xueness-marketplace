/**
 * The ComfyUI process. One that already runs is used as it is and never stopped; one started here ends with Xueness.
 *
 * No orphans: on Windows a child process ends with the process that started it, by the job object it is put into. Elsewhere
 * ComfyUI watches its standard input, which the system closes when Xueness goes away for any reason, a crash included.
 * On Windows nothing may wait on standard input: while one thread reads that pipe, whoever else looks at it stands still,
 * and so does the start of any helper process that inherits it. ComfyUI does this while it loads and never opened its port.
 * A start record lets the next Xueness recognise one the user chose to keep.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { baseUrl, ComfyClient, DEFAULT_PORT, type SystemStats } from "./client.ts";
import type { Installation } from "./locate.ts";
import { RunLog } from "./run-log.ts";
import type { Store } from "./store.ts";
import { recognise } from "./troubles.ts";
import { ComfyError, text, type Text } from "./types.ts";

export type EngineState = "stopped" | "starting" | "running" | "stopping" | "failed";
const READY_MS = 300_000, POLL_MS = 700, BEAT_MS = 8000, QUIET_BEAT_MS = 1500, GONE_MS = 20_000, LOG_LINES = 200, PORTS_TRIED = 20;
const windows = process.platform === "win32";
/** Ports ComfyUI and Comfy Desktop use by default. */
const USUAL_PORTS = [DEFAULT_PORT, 8000, 8189] as const;

/** Not for Windows: ends the process when standard input closes, then runs main.py exactly as `python main.py` would. */
const GUARD = "import os,runpy,sys,threading\n"
  + "threading.Thread(target=lambda:(sys.stdin.buffer.read(),os._exit(0)),daemon=True).start()\n"
  + "sys.argv=sys.argv[1:]\nsys.path.insert(0,os.path.dirname(os.path.abspath(sys.argv[0])))\nrunpy.run_path(sys.argv[0],run_name='__main__')\n";

const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
const portFree = (port: number): Promise<boolean> => new Promise((done) => {
  const server = createServer();
  server.once("error", () => { done(false); });
  server.listen({ port, host: "127.0.0.1", exclusive: true }, () => { server.close(() => { done(true); }); });
});
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; } };

export class Engine {
  private readonly store: Store;
  private readonly env: NodeJS.ProcessEnv;
  private readonly onUp: (client: ComfyClient) => void;
  private readonly onDown: () => void;
  /** It answers again after a silence: it may be another run of it, with other files. */
  private readonly onBack: (client: ComfyClient) => void;
  private readonly changed: () => void;
  private child: ChildProcess | null = null;
  private keptPid: number | null = null;
  private starting: Promise<void> | null = null;
  private beat: NodeJS.Timeout | null = null;
  /** Since when it has not answered; 0 while it does. */
  private quiet = 0;
  private file: RunLog | null = null;
  private closed = false;
  state: EngineState = "stopped";
  /** Started here, so it may be stopped here. */
  own = false;
  client: ComfyClient | null = null;
  stats: SystemStats | null = null;
  problem: { code: string; text: Text; advice: string[] } | null = null;
  readonly log: string[] = [];

  constructor(options: { store: Store; env: NodeJS.ProcessEnv; onUp(client: ComfyClient): void; onDown(): void; onBack?(client: ComfyClient): void; changed(): void }) {
    this.store = options.store; this.env = options.env; this.onUp = options.onUp; this.onDown = options.onDown; this.onBack = options.onBack ?? ((): void => undefined); this.changed = options.changed;
  }

  get port(): number { return this.client?.port ?? this.store.settings().port; }
  get url(): string { return baseUrl(this.port); }
  /** Running as far as is known, but not answering at the moment. */
  get silent(): boolean { return this.quiet > 0; }
  need(): ComfyClient {
    if (this.state !== "running" || !this.client) throw new ComfyError(503, "engine_offline", "ComfyUI 没有在运行", "ComfyUI is not running");
    return this.client;
  }

  /** Use a ComfyUI that is already running, if there is one. Starts nothing. */
  async look(): Promise<boolean> {
    if (this.closed || this.starting || this.state === "stopping") return false;
    if (this.state === "running" && this.client) return this.refresh();
    const kept = this.store.recall("engine.json"), ports = [...new Set([this.store.settings().port, ...(typeof kept?.port === "number" ? [kept.port] : []), ...USUAL_PORTS])];
    const answers = await Promise.all(ports.map(async (port) => { const client = new ComfyClient(port), stats = await client.probe(); return stats ? { client, stats } : null; }));
    const hit = answers.find((row) => row !== null);
    if (!hit || this.closed || this.starting) return false;
    // Ours from an earlier run, when its record still names a living process on that port.
    const mine = kept && kept.port === hit.client.port && typeof kept.pid === "number" && alive(kept.pid);
    this.keptPid = mine ? kept.pid as number : null;
    if (mine && typeof kept.log === "string") { this.file = new RunLog(kept.log, (line) => { this.note(line); }); this.file.follow(true); }
    this.up(hit.client, hit.stats, this.keptPid !== null);
    return true;
  }

  private up(client: ComfyClient, stats: SystemStats, own: boolean): void {
    this.client = client; this.stats = stats; this.own = own; this.state = "running"; this.problem = null; this.quiet = 0;
    client.onLost = () => { if (this.client === client && this.quiet === 0) void this.refresh(); };
    this.listen(BEAT_MS);
    this.onUp(client);
    this.changed();
  }
  private listen(every: number | null): void {
    if (this.beat) clearInterval(this.beat);
    this.beat = every === null ? null : setInterval(() => { void this.refresh(); }, every).unref();
  }
  private down(state: EngineState, problem: Engine["problem"] = null): void {
    this.listen(null);
    this.file?.close();
    this.file = null; this.quiet = 0;
    this.client = null; this.stats = null; this.own = false; this.keptPid = null; this.state = state; this.problem = problem;
    this.onDown();
    this.changed();
  }

  /** Check it still answers. A busy ComfyUI can be slow and one that is restarted comes back, so only a longer silence counts as gone. */
  async refresh(): Promise<boolean> {
    const client = this.client;
    if (this.state !== "running" || !client) return false;
    const stats = await client.probe(6000);
    if (this.client !== client || this.state !== "running") return false;
    if (stats && this.quiet) { this.quiet = 0; this.listen(BEAT_MS); this.stats = stats; this.onBack(client); this.changed(); return true; }
    if (stats) { const before = this.stats?.device?.vramFree; this.stats = stats; if (before !== stats.device?.vramFree) this.changed(); return true; }
    if (!this.quiet) { this.quiet = Date.now(); this.listen(QUIET_BEAT_MS); this.changed(); }
    if (this.child ? this.child.exitCode === null && this.child.signalCode === null : Date.now() - this.quiet < GONE_MS) return true;
    this.down("stopped", { code: "engine_gone", advice: ["start_engine"], text: text("ComfyUI 已经停了", "ComfyUI has stopped") });
    return false;
  }

  start(installation: Installation, needed: readonly string[] = []): Promise<void> {
    this.starting ??= this.launch(installation, needed).finally(() => { this.starting = null; });
    return this.starting;
  }

  private async launch(installation: Installation, needed: readonly string[]): Promise<void> {
    if (this.state === "running" && this.client) return;
    if (!installation.python) throw new ComfyError(409, "no_python", "这个文件夹里没有 ComfyUI 用的 Python，请用你平时的方法启动它，Xueness 会自动连上", "This folder has no Python for ComfyUI. Start it the way you usually do and Xueness will connect");
    const settings = this.store.settings();
    this.state = "starting"; this.problem = null; this.log.length = 0;
    this.changed();
    let port: number | null = null;
    for (let index = 0; index < PORTS_TRIED && port === null; index += 1) {
      const candidate = settings.port + index;
      if (await portFree(candidate)) { port = candidate; break; }
      const client = new ComfyClient(candidate), stats = await client.probe(4000);
      if (stats) { this.up(client, stats, false); return; }
      this.note(`port ${candidate} is used by another program`);
    }
    if (port === null) return this.fail("no_port", text("找不到可用的端口", "No free port was found"), ["change_port"]);
    if (this.closed) { this.state = "stopped"; return; }
    const child = this.spawn(installation, port, settings.stopOnExit, [...new Set([...needed, ...settings.extraArgs])]);
    this.child = child;
    const client = new ComfyClient(port), deadline = Date.now() + READY_MS;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null || this.child !== child) break;
      const stats = await client.probe(3000);
      if (stats && this.child === child) {
        this.store.note("engine.json", { pid: child.pid ?? null, port, root: installation.root, startedAt: Date.now(), ...(settings.stopOnExit ? {} : { log: this.logPath(port) }) });
        this.up(client, stats, true);
        return;
      }
      await sleep(POLL_MS);
    }
    if (this.closed || this.child !== child) { this.state = "stopped"; this.changed(); return; }
    await this.kill();
    this.file?.drain();
    const known = recognise(this.log.join("\n"));
    this.fail(known?.code ?? "engine_failed", known?.text ?? text("ComfyUI 没有启动成功，日志最后几行写着原因", "ComfyUI did not start; the last lines of its log say why"), known?.advice ?? ["read_log"]);
  }
  private fail(code: string, message: Text, advice: string[]): never {
    this.down("failed", { code, text: message, advice });
    throw new ComfyError(502, code, message.zh, message.en, { advice });
  }

  private spawn(installation: Installation, port: number, tied: boolean, extra: readonly string[]): ChildProcess {
    const options = ["--listen", "127.0.0.1", "--port", String(port), "--disable-auto-launch", "--preview-method", "auto", ...this.modelPaths(installation), ...(installation.data !== installation.app ? ["--base-directory", installation.data] : []), ...extra];
    const main = join(installation.app, "main.py"), env: NodeJS.ProcessEnv = { ...this.env, PYTHONUTF8: "1", PYTHONUNBUFFERED: "1", COMFYUI_DISABLE_PRODUCT_TIPS: "1" };
    // Keys that belong to Xueness are none of ComfyUI's business, nor of the extensions inside it.
    for (const key of Object.keys(env)) if (/^XUENESS_|API_KEY|_TOKEN$|SECRET/iu.test(key)) delete env[key];
    const guarded = tied && !windows, file = tied ? null : new RunLog(this.logPath(port), (line) => { this.note(line); }), handle = file?.handle();
    const child = spawn(installation.python!, guarded ? ["-s", "-c", GUARD, main, ...options] : ["-s", main, ...options], {
      cwd: installation.root, env, windowsHide: true, detached: !tied || !windows, stdio: [guarded ? "pipe" : "ignore", handle ?? "pipe", handle ?? "pipe"],
    });
    if (handle !== undefined) closeSync(handle);
    this.file = file;
    file?.follow();
    const feed = (chunk: Buffer): void => { for (const line of chunk.toString("utf8").split(/\r?\n|\r/u)) this.note(line); };
    child.stdout?.on("data", feed);
    child.stderr?.on("data", feed);
    child.stdin?.on("error", () => { /* it ended first */ });
    child.on("error", (error) => { this.note(`could not run: ${error.message}`); });
    child.on("exit", (code) => {
      // A start that fails is reported by the start itself, which still needs to know this child; only stopping lets go of it.
      if (this.child !== child || this.state !== "running") return;
      this.child = null;
      this.file?.drain();
      this.store.note("engine.json", null);
      const known = recognise(this.log.slice(-40).join("\n"));
      this.down("failed", { code: known?.code ?? "engine_crashed", advice: known?.advice ?? ["start_engine", "read_log"], text: known?.text ?? text(`ComfyUI 意外退出了（代码 ${code ?? "?"}）`, `ComfyUI quit unexpectedly (code ${code ?? "?"})`) });
    });
    if (!tied) child.unref();
    return child;
  }

  private logPath(port: number): string { mkdirSync(this.store.root, { recursive: true }); return join(this.store.root, `engine-${port}.log`); }

  /** Model folders shared with other programs, handed over in ComfyUI's own way. */
  private modelPaths(installation: Installation): string[] {
    const roots = [...new Set(installation.modelRoots)];
    if (roots.length === 0) return [];
    const folders = ["checkpoints", "diffusion_models", "text_encoders", "vae", "loras", "controlnet", "clip_vision", "upscale_models", "latent_upscale_models", "embeddings", "model_patches", "audio_encoders", "vae_approx"];
    const yaml = roots.map((root, index) => `xueness_${index}:\n  base_path: ${JSON.stringify(root)}\n${folders.map((name) => `  ${name}: ${name}/`).join("\n")}\n`).join("");
    mkdirSync(this.store.root, { recursive: true });
    const path = join(this.store.root, "model_paths.yaml");
    writeFileSync(path, yaml, "utf8");
    return ["--extra-model-paths-config", path];
  }

  async stop(): Promise<void> {
    if (this.state === "starting") { await this.kill(); await this.starting?.catch(() => undefined); this.down("stopped"); return; }
    if (this.state !== "running") { this.state = "stopped"; this.problem = null; this.changed(); return; }
    if (!this.own) throw new ComfyError(409, "not_ours", "这个 ComfyUI 不是 Xueness 启动的，请在原来的窗口里关闭它", "Xueness did not start this ComfyUI; close it where you started it");
    this.state = "stopping";
    this.changed();
    await this.kill();
    this.store.note("engine.json", null);
    this.down("stopped");
  }
  /** Stop using it without stopping it. */
  release(): void { if (this.state === "running" && !this.own) this.down("stopped"); }

  private async kill(): Promise<void> {
    const child = this.child, pid = child?.pid ?? this.keptPid;
    this.child = null; this.keptPid = null;
    if (!pid) return;
    const gone = (): boolean => child ? child.exitCode !== null || child.signalCode !== null : !alive(pid);
    if (child?.stdin) { child.stdin.end(); for (let waited = 0; waited < 1500 && !gone(); waited += 100) await sleep(100); }
    // The process may have helpers of its own, so the whole tree goes.
    if (windows) { if (!gone()) await new Promise<void>((done) => { execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => { done(); }); }); }
    else for (const signal of ["SIGTERM", "SIGKILL"] as const) { if (gone()) break; try { process.kill(-pid, signal); } catch { try { process.kill(pid, signal); } catch { break; } } for (let waited = 0; waited < 3000 && !gone(); waited += 100) await sleep(100); }
    for (let waited = 0; waited < 5000 && !gone(); waited += 100) await sleep(100);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.listen(null);
    if (this.child && this.store.settings().stopOnExit) { await this.kill(); this.store.note("engine.json", null); }
    this.file?.close();
    this.client = null;
    this.state = "stopped";
  }

  note(line: string): void {
    // eslint-disable-next-line no-control-regex -- progress bars colour their lines
    const clean = line.replace(/\u001b\[[0-9;]*m/gu, "").trimEnd();
    if (!clean) return;
    this.log.push(clean.slice(0, 500));
    if (this.log.length > LOG_LINES) this.log.splice(0, this.log.length - LOG_LINES);
  }
}
