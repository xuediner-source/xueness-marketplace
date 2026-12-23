/**
 * Which magpie program this plugin runs, and how it keeps up with the official
 * releases (several a day; the package can only pin one).
 *
 * The package's own copy is never changed: its files are pinned. An update is
 * made on a second copy with magpie's own `magpie update`, which checks the
 * release's ed25519 signature, its SHA-256 and GitHub's build attestation, and
 * tries to start it before putting it in. The result goes to
 * `<state>/magpie/bin/<version>/`; the version before it stays, so a release
 * that does not come up here is set aside and the previous one runs again.
 */
import { execFile, type ChildProcess } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bundledVersion, type Layout } from "./layout.ts";

const STATE_FILE = "program.json";
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,9}$/u;
const QUICK_MS = 60_000;
/** About 110 MB when no delta fits, on a slow line. */
const UPDATE_MS = 30 * 60_000;
const CHECK_EVERY_MS = 24 * 60 * 60_000;
/** Nothing listens there: `magpie update` must not ask the running gateway to restart itself, which is ours to do. */
const NO_GATEWAY = "127.0.0.1:9";

interface Saved { current: string | null; previous: string | null; latest: string | null; checkedAt: string | null; channelSet: boolean; bad: string[] }

/** True when release `a` is later than `b`. */
export function newer(a: string, b: string): boolean {
  const left = a.split(".").map(Number), right = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

const version = (value: unknown): string | null => typeof value === "string" && VERSION.test(value) ? value : null;

export class Program {
  /** The last failure of a check or an update, for the panel. */
  error: string | null = null;
  private readonly layout: Layout;
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly note: (line: string) => void;
  private readonly directory: string;
  private saved: Saved;
  private work: Promise<string | null> | null = null;
  /** The commands running now; a download can take minutes and must not outlive the plugin. */
  private readonly commands = new Set<ChildProcess>();
  private closed = false;

  constructor(layout: Layout, env: () => NodeJS.ProcessEnv, note: (line: string) => void) {
    this.layout = layout;
    this.env = env;
    this.note = note;
    this.directory = join(layout.root, "bin");
    this.saved = this.read();
  }

  /** The version `path` is. */
  get version(): string {
    const { current } = this.saved, bundled = bundledVersion(this.layout);
    // A newer package overtakes an older download.
    return current !== null && newer(current, bundled) && existsSync(this.fileOf(current)) ? current : bundled;
  }
  get path(): string { const now = this.version; return now === bundledVersion(this.layout) ? this.layout.binary : this.fileOf(now); }
  /** A release newer than the one in use that has not failed here. */
  get available(): string | null { const { latest, bad } = this.saved; return latest !== null && newer(latest, this.version) && !bad.includes(latest) ? latest : null; }
  get checkedAt(): string | null { return this.saved.checkedAt; }
  get updating(): boolean { return this.work !== null; }
  get due(): boolean { const at = Date.parse(this.saved.checkedAt ?? ""); return !Number.isFinite(at) || Date.now() - at > CHECK_EVERY_MS; }

  /** Ask the official feed what is newest on this channel; downloads nothing. */
  async check(): Promise<string | null> {
    this.error = null;
    try {
      await this.useStable();
      const said = await this.run(this.path, ["update", "check"], QUICK_MS);
      const found = version(/magpie\s+(\S+)\s+is out/u.exec(said)?.[1]);
      this.save({ latest: found ?? this.version, checkedAt: new Date().toISOString() });
      return this.available;
    } catch (error) { this.error = error instanceof Error ? error.message : String(error); throw error; }
  }

  /** Fetch the newest release beside the one in use; the new version, or null when there is none. One at a time. */
  update(): Promise<string | null> {
    return this.work ??= this.fetch().catch((error: unknown) => { this.error = error instanceof Error ? error.message : String(error); throw error; }).finally(() => { this.work = null; });
  }

  /** End a check or an update that is under way; the version in use stays as it is. */
  async close(): Promise<void> {
    this.closed = true;
    for (const command of this.commands) command.kill();
    await this.work?.catch(() => undefined);
  }

  private async fetch(): Promise<string | null> {
    this.error = null;
    await this.useStable();
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.prune(); // what an interrupted update left behind
    const from = this.version, stage = mkdtempSync(join(this.directory, "stage-")), copy = join(stage, basename(this.layout.binary));
    try {
      // A hard link costs no disk; magpie replaces the name, never the bytes behind it.
      try { linkSync(this.path, copy); } catch { copyFileSync(this.path, copy); }
      if (process.platform !== "win32") chmodSync(copy, 0o755);
      await this.run(copy, ["update"], UPDATE_MS);
      const got = version(/magpie\s+(\S+)/u.exec(await this.run(copy, ["version"], QUICK_MS))?.[1]);
      const now = { latest: got ?? from, checkedAt: new Date().toISOString() };
      if (got === null || !newer(got, from) || this.saved.bad.includes(got)) { this.save(now); return null; }
      const target = this.fileOf(got);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      rmSync(target, { force: true });
      renameSync(copy, target);
      this.save({ ...now, current: got, previous: from });
      this.note(`magpie ${got} is ready (was ${from})`);
      this.prune();
      return got;
    } finally { this.discard(stage); }
  }

  /** The version in use did not come up: never offer it again and go back. False when there is nothing to go back to. */
  setAside(): boolean {
    const failed = this.version;
    if (failed === bundledVersion(this.layout)) return false;
    const { previous, bad } = this.saved;
    this.save({ current: previous !== null && previous !== failed ? previous : null, previous: null, bad: [...bad.filter((item) => item !== failed), failed].slice(-8) });
    this.note(`magpie ${failed} did not start here; back to ${this.version}`);
    return true;
  }

  /** The weekly channel, once: what the user sets in magpie's own console afterwards stays. */
  private async useStable(): Promise<void> {
    if (this.saved.channelSet) return;
    await this.run(this.path, ["update", "channel", "stable"], QUICK_MS);
    this.save({ channelSet: true });
  }

  private run(binary: string, args: string[], timeout: number): Promise<string> {
    if (this.closed) return Promise.reject(new Error("magpie 插件已关闭"));
    return new Promise((resolve, reject) => {
      const command = execFile(binary, args, { cwd: this.layout.root, env: { ...this.env(), MAGPIE_ADDR: NO_GATEWAY, NO_COLOR: "1" }, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        this.commands.delete(command);
        const said = `${stdout}\n${stderr}`.replace(/\u001b\[[0-9;]*m/gu, "").trim();
        if (error === null) { resolve(said); return; }
        const reason = said.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).at(-1);
        reject(new Error(`magpie ${args.join(" ")}: ${(reason ?? error.message).slice(0, 300)}`));
      });
      this.commands.add(command);
    });
  }

  private fileOf(release: string): string { return join(this.directory, release, basename(this.layout.binary)); }

  /** Keep the current and the previous download; a copy still running (Windows) goes next time. */
  private prune(): void {
    const keep = new Set([this.saved.current, this.saved.previous]);
    for (const name of readdirSync(this.directory)) if (name.startsWith("stage-") || version(name) !== null && !keep.has(name)) this.discard(join(this.directory, name));
  }
  private discard(path: string): void { try { rmSync(path, { recursive: true, force: true }); } catch { /* still in use */ } }

  private read(): Saved {
    let value: Record<string, unknown> = {};
    try { const parsed: unknown = JSON.parse(readFileSync(join(this.layout.root, STATE_FILE), "utf8")); if (typeof parsed === "object" && parsed !== null) value = parsed as Record<string, unknown>; } catch { /* first run */ }
    return {
      current: version(value["current"]), previous: version(value["previous"]), latest: version(value["latest"]),
      checkedAt: typeof value["checkedAt"] === "string" ? value["checkedAt"] : null, channelSet: value["channelSet"] === true,
      bad: Array.isArray(value["bad"]) ? value["bad"].filter((item): item is string => version(item) !== null) : [],
    };
  }
  private save(patch: Partial<Saved>): void {
    this.saved = { ...this.saved, ...patch };
    const path = join(this.layout.root, STATE_FILE);
    mkdirSync(this.layout.root, { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(this.saved, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }
}
