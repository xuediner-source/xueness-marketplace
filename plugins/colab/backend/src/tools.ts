/**
 * The eight Agent tools of the Colab plugin (`createAgentTools`). The core's manifest pins each tool's gate and
 * effect flags; this module only supplies description, input schema, subjects and the implementation.
 *
 * Local files are touched only inside the workspace roots the core passes in (real paths are checked, so a symlink
 * cannot lead out), a download is written to a temporary file first and then renamed. Tokens never appear in any
 * output: every error text goes through `redactSecrets`.
 */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { acquireColabCore, type ColabCore, type ColabOptions } from "./api.ts";
import { adcCommand } from "./auth.ts";
import { MAX_DOWNLOAD_BYTES, MAX_UPLOAD_BYTES, normalizeRemotePath } from "./contents.ts";
import { MAX_TIMEOUT_SECONDS } from "./kernel.ts";
import { PRESETS } from "./recipes.ts";
import {
  COLAB_ENGINES, COLAB_GPUS, COLAB_TPUS, ColabError, MAX_DEPLOY_CONTEXT, MIN_DEPLOY_CONTEXT, redactSecrets, validateContextWindow,
  validateEngine, validateGpu, validateModelId, validateRemotePort, validateStopTarget, validateTpu,
  type DeployInput,
} from "./types.ts";

/** One agent tool the package offers (structurally the core's `OptionalAgentTool`). */
export interface OptionalAgentTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  subject?(input: Record<string, unknown>): string;
  subjectPaths?(input: Record<string, unknown>): string[];
  precheck?(input: Record<string, unknown>): { ok: false; output: string; error: { code: string; message: string } } | null;
  run(input: Record<string, unknown>, env: OptionalToolEnv): Promise<ToolResult>;
}
export interface OptionalToolEnv {
  cwd: string; roots: readonly string[]; artifactsDir: string; signal?: AbortSignal;
  modelInput?: { image?: boolean; pdf?: boolean };
}
export interface ToolResult {
  ok: boolean; output: string; data?: unknown; error?: { code: string; message: string };
  media?: { mimeType: string; data: string; placeholder: string }[];
}

const MAX_OUTPUT_CHARS = 20_000;
const MAX_IMAGES = 4;
const DEPLOY_WAIT_MS = 15 * 60_000;
const ACCELERATOR_NAMES = [...COLAB_GPUS, ...COLAB_TPUS];

export function signInHint(): string {
  return "Not signed in to Google Colab. In Xueness open the Colab panel and sign in: either run "
    + `\`${adcCommand()}\` in a terminal and press "re-detect", or save your own OAuth client id/secret and use the sign-in button.`;
}

const ok = (output: string, data?: unknown, media?: ToolResult["media"]): ToolResult =>
  ({ ok: true, output, ...(data !== undefined ? { data } : {}), ...(media && media.length > 0 ? { media } : {}) });
const fail = (code: string, message: string, output = message, data?: unknown): ToolResult =>
  ({ ok: false, output, error: { code, message }, ...(data !== undefined ? { data } : {}) });

function str(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
const bool = (input: Record<string, unknown>, key: string): boolean => input[key] === true;
const round2 = (value: number | null | undefined): string => (typeof value === "number" && Number.isFinite(value) ? String(Math.round(value * 100) / 100) : "?");
function int(input: Record<string, unknown>, key: string): number | undefined {
  const value = input[key];
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : undefined;
}

function insideRoots(real: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    let base: string;
    try { base = realpathSync(root); } catch { continue; }
    const rel = relative(base, real);
    if (rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) return true;
  }
  return false;
}

/** Head + tail of a long output, the full text saved under the artifacts folder. */
function capOutput(text: string, artifactsDir: string): { text: string; file: string | null } {
  if (text.length <= MAX_OUTPUT_CHARS) return { text, file: null };
  const half = MAX_OUTPUT_CHARS / 2;
  let file: string | null = null;
  try {
    mkdirSync(artifactsDir, { recursive: true });
    file = join(artifactsDir, `colab-run-${Date.now()}-${randomBytes(3).toString("hex")}.txt`);
    writeFileSync(file, text, "utf8");
  } catch { file = null; }
  const note = `\n... [${text.length - MAX_OUTPUT_CHARS} characters omitted${file ? `; full output saved to ${file}` : ""}] ...\n`;
  return { text: `${text.slice(0, half)}${note}${text.slice(-half)}`, file };
}

function describe(error: unknown): ToolResult {
  if (error instanceof ColabError) {
    if (error.code === "colab_not_signed_in") return fail("colab_not_signed_in", error.message, `${error.message}\n${signInHint()}`);
    if (error.code === "plugin_disabled") return fail("plugin_unavailable", error.message);
    return fail(error.code, redactSecrets(error.message));
  }
  if (error instanceof Error && error.name === "AbortError") return fail("cancelled", "Cancelled");
  return fail("colab_error", redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 400));
}

function guarded(core: ColabCore, work: (env: OptionalToolEnv) => Promise<ToolResult>): OptionalAgentTool["run"] {
  return async (_input, env) => {
    try {
      core.requireAvailable();
      await core.auth.getAccessToken(env.signal);
      return await work(env);
    } catch (error) {
      return describe(error);
    }
  };
}

const runtimeProp = { type: "string", description: "Runtime endpoint id from colab_status or colab_runtime_start. May be omitted when exactly one runtime is assigned." };

export function createAgentTools(options: ColabOptions): OptionalAgentTool[] {
  const core = acquireColabCore(options);

  const status: OptionalAgentTool = {
    name: "colab_status",
    description: "Show the Google Colab state: the signed-in account and how it signed in, compute-unit balance, assigned runtimes (endpoint id, accelerator) and Xueness model deployments running on them. Use it first to find runtime endpoint ids. If not signed in it explains how to sign in.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_input, env) {
      try {
        core.requireAvailable();
        const auth = await core.auth.status(env.signal);
        if (!auth.authenticated) {
          return ok(`${signInHint()}${auth.problem ? `\nProblem: ${auth.problem}` : ""}`, { signedIn: false, problem: auth.problem });
        }
        const [runtimes, usage] = await Promise.all([core.listRuntimes(env.signal), core.api.ccuInfo(env.signal).catch(() => null)]);
        const deployments = core.listDeploymentViews();
        const listed = new Set(runtimes.map((r) => r.endpoint));
        const lines = [
          `Signed in as ${auth.email ?? "(unknown account)"} via ${auth.source === "adc" ? "gcloud ADC" : "own OAuth client"}.`,
          usage ? `Compute units: balance ${round2(usage.balance)}, rate ${round2(usage.ratePerHour)}/h, assigned runtimes ${usage.activeAssignments ?? runtimes.length}.` : "Compute units: unavailable.",
          runtimes.length === 0 ? "Runtimes: none." : `Runtimes:\n${runtimes.map((r) => `- ${r.endpoint}: ${r.hardware} (${r.variant}, ${r.shape})`).join("\n")}`,
          deployments.length === 0 ? "Deployments: none." : `Deployments:\n${deployments.map((d) => `- ${d.id}: ${d.model} on ${d.engine}, runtime ${d.session}${listed.has(d.session) ? "" : " (runtime not listed; removed automatically if it stays gone)"}, profile ${d.profileId}, tunnel ${d.tunnelState}`).join("\n")}`,
        ];
        const jobs = core.listJobs().filter((job) => job.status === "running");
        if (jobs.length > 0) lines.push(`Running deploy jobs:\n${jobs.map((job) => `- ${job.id}: ${job.model}, step ${job.step}`).join("\n")}`);
        return ok(lines.join("\n"), { signedIn: true, account: auth.email, source: auth.source, usage, runtimes, deployments, jobs });
      } catch (error) {
        return describe(error);
      }
    },
  };

  const start: OptionalAgentTool = {
    name: "colab_runtime_start",
    description: "Assign a new Google Colab runtime with the given accelerator (consumes compute units while it exists; free tiers may only get T4 or CPU). Returns the runtime endpoint id to use with the other colab_* tools. Stop it with colab_runtime_stop when done. Assignment can take a minute.",
    inputSchema: {
      type: "object",
      properties: {
        accelerator: { type: "string", enum: ["CPU", ...ACCELERATOR_NAMES], description: "GPU (T4, L4, G4, A100, H100), TPU (v5e1, v6e1) or CPU." },
        highMemory: { type: "boolean", description: "Request the high-RAM machine shape (ignored for L4 and TPUs)." },
      },
      required: ["accelerator"],
      additionalProperties: false,
    },
    subject: (input) => `start Colab runtime ${str(input, "accelerator") ?? "?"}${bool(input, "highMemory") ? " high-memory" : ""}`,
    run: async (input, env) => guarded(core, async () => {
      const accelerator = str(input, "accelerator") ?? "";
      const conn = await core.createRuntime({ accelerator: accelerator.toUpperCase() === "CPU" ? null : accelerator, highMem: bool(input, "highMemory") }, env.signal);
      return ok(`Runtime ready: ${conn.endpoint} (${conn.accelerator === "NONE" ? "CPU" : conn.accelerator}, ${conn.shape}).`, { endpoint: conn.endpoint, accelerator: conn.accelerator, shape: conn.shape });
    })(input, env),
  };

  const stop: OptionalAgentTool = {
    name: "colab_runtime_stop",
    description: "Release a Colab runtime so it stops using compute units. Everything on it is lost (files, installed packages, running models); its model deployments are removed (tunnels closed, model profiles gone).",
    inputSchema: { type: "object", properties: { runtime: { type: "string", description: "Runtime endpoint id." } }, required: ["runtime"], additionalProperties: false },
    subject: (input) => `stop Colab runtime ${str(input, "runtime") ?? "?"}`,
    run: async (input, env) => guarded(core, async () => {
      const endpoint = validateStopTarget(str(input, "runtime") ?? "");
      const removed = await core.stopRuntime(endpoint, env.signal);
      const note = removed.length > 0 ? ` Removed its model deployment${removed.length > 1 ? "s" : ""}: ${removed.join(", ")}.` : "";
      return ok(`Runtime ${endpoint} stopped.${note}`, { endpoint, removedDeployments: removed });
    })(input, env),
  };

  const run: OptionalAgentTool = {
    name: "colab_run",
    description: `Run Python code (in the runtime's persistent IPython kernel, so variables survive between calls) or a shell script (bash); both start in /content. Returns the output; matplotlib figures come back as images. Use "!pip install ..." style via language "shell". Output over ${MAX_OUTPUT_CHARS} characters is shortened (head and tail) and the full text is saved to a file whose path is given. Default time limit 600 s, maximum ${MAX_TIMEOUT_SECONDS} s; on timeout the kernel is interrupted and the partial output returned.`,
    inputSchema: {
      type: "object",
      properties: {
        runtime: runtimeProp,
        code: { type: "string", description: "Python source, or a bash script when language is shell." },
        language: { type: "string", enum: ["python", "shell"], description: "Default python." },
        timeoutSeconds: { type: "integer", minimum: 1, maximum: MAX_TIMEOUT_SECONDS, description: "Time limit, default 600." },
      },
      required: ["code"],
      additionalProperties: false,
    },
    subject: (input) => `run on Colab ${str(input, "runtime") ?? "(only runtime)"} (${str(input, "language") ?? "python"}):\n${String(input["code"] ?? "").slice(0, 4000)}`,
    run: async (input, env) => guarded(core, async () => {
      const code = typeof input["code"] === "string" ? input["code"] : "";
      if (code.trim() === "") return fail("invalid_input", "code is empty");
      const language = str(input, "language") === "shell" ? "shell" : "python";
      const timeoutSeconds = int(input, "timeoutSeconds");
      const conn = await core.pickRuntime(str(input, "runtime"), env.signal);
      const result = await core.run(conn.endpoint, {
        language, code, ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}), ...(env.signal ? { signal: env.signal } : {}),
      });
      const capped = capOutput(result.text, env.artifactsDir);
      const succeeded = result.status === "ok" && (result.exitCode === null || result.exitCode === 0);
      const head = `[runtime ${conn.endpoint}] ${result.timedOut ? "timed out, kernel interrupted" : succeeded ? "finished" : result.exitCode !== null && result.exitCode !== 0 ? `exit status ${result.exitCode}` : `error${result.errorName ? ` (${result.errorName})` : ""}`}`;
      const media = env.modelInput?.image === false ? [] : result.images.slice(0, MAX_IMAGES).map((image, index) => ({ ...image, placeholder: `[image ${index + 1} from Colab]` }));
      const output = `${head}\n${capped.text}`.trimEnd();
      const data = { endpoint: conn.endpoint, status: result.status, exitCode: result.exitCode, timedOut: result.timedOut, outputFile: capped.file };
      if (succeeded) return ok(output, data, media);
      return { ...fail(result.timedOut ? "run_timeout" : "run_failed", head, output, data), ...(media.length > 0 ? { media } : {}) };
    })(input, env),
  };

  const upload: OptionalAgentTool = {
    name: "colab_upload",
    description: `Copy a local workspace file to a Colab runtime (chunked, up to ${Math.round(MAX_UPLOAD_BYTES / 1024 ** 3)} GiB). The local path must be inside the workspace. The remote path defaults to /content/<file name>; a relative remote path is under /content; ".." is refused. An existing remote file is overwritten.`,
    inputSchema: {
      type: "object",
      properties: {
        runtime: runtimeProp,
        localPath: { type: "string", description: "File to upload, relative to the working directory or absolute (inside the workspace)." },
        remotePath: { type: "string", description: "Destination on the runtime. Default /content/<file name>." },
      },
      required: ["localPath"],
      additionalProperties: false,
    },
    subject: (input) => `upload ${str(input, "localPath") ?? "?"} -> Colab ${str(input, "runtime") ?? "(only runtime)"}:${str(input, "remotePath") ?? "/content/<name>"}`,
    run: async (input, env) => guarded(core, async () => {
      const local = str(input, "localPath");
      if (!local) return fail("invalid_input", "localPath is required");
      let real: string;
      try { real = realpathSync(resolve(env.cwd, local)); } catch { return fail("local_not_found", `Local file not found: ${local}`); }
      if (!insideRoots(real, env.roots)) return fail("path_outside_workspace", "The local file is outside the workspace and cannot be uploaded.");
      const remote = normalizeRemotePath(str(input, "remotePath"), basename(real));
      const conn = await core.pickRuntime(str(input, "runtime"), env.signal);
      const sent = await core.upload(conn.endpoint, real, remote, env.signal ? { signal: env.signal } : {});
      return ok(`Uploaded ${sent.bytes} bytes to ${conn.endpoint}:${remote}.`, { endpoint: conn.endpoint, remotePath: remote, bytes: sent.bytes });
    })(input, env),
  };

  const download: OptionalAgentTool = {
    name: "colab_download",
    description: `Copy a file from a Colab runtime into the workspace (up to ${Math.round(MAX_DOWNLOAD_BYTES / 1024 / 1024)} MiB; compress large files on the runtime first, for example with colab_run and zip or tar). The local path must be inside the workspace and defaults to the remote file name in the working directory. An existing file is replaced.`,
    inputSchema: {
      type: "object",
      properties: {
        runtime: runtimeProp,
        remotePath: { type: "string", description: "File on the runtime (absolute, or relative to /content)." },
        localPath: { type: "string", description: "Destination in the workspace. Default: the remote file name in the working directory." },
      },
      required: ["remotePath"],
      additionalProperties: false,
    },
    subject: (input) => `download Colab ${str(input, "runtime") ?? "(only runtime)"}:${str(input, "remotePath") ?? "?"} -> ${str(input, "localPath") ?? basename(str(input, "remotePath") ?? "file")}`,
    subjectPaths: (input) => [str(input, "localPath") ?? basename(str(input, "remotePath") ?? "file")],
    run: async (input, env) => guarded(core, async () => {
      const remoteInput = str(input, "remotePath");
      if (!remoteInput) return fail("invalid_input", "remotePath is required");
      const remote = normalizeRemotePath(remoteInput, "file");
      const target = resolve(env.cwd, str(input, "localPath") ?? basename(remote));
      let parent: string;
      try { parent = realpathSync(dirname(target)); } catch { return fail("local_dir_not_found", "The destination folder does not exist."); }
      const final = join(parent, basename(target));
      if (!insideRoots(final, env.roots)) return fail("path_outside_workspace", "The destination is outside the workspace.");
      try {
        const existing = lstatSync(final);
        if (existing.isSymbolicLink() || existing.isDirectory()) return fail("unsafe_destination", "The destination is a link or a folder.");
      } catch { /* does not exist yet */ }
      const conn = await core.pickRuntime(str(input, "runtime"), env.signal);
      const data = await core.download(conn.endpoint, remote, env.signal ? { signal: env.signal } : {});
      const temporary = join(parent, `.${basename(final)}.${randomBytes(4).toString("hex")}.tmp`);
      try {
        writeFileSync(temporary, data, { flag: "wx" });
        renameSync(temporary, final);
      } catch (error) {
        try { unlinkSync(temporary); } catch { /* already gone */ }
        throw error;
      }
      return ok(`Downloaded ${data.length} bytes from ${conn.endpoint}:${remote} to ${final}.`, { endpoint: conn.endpoint, remotePath: remote, localPath: final, bytes: data.length });
    })(input, env),
  };

  const deploy: OptionalAgentTool = {
    name: "colab_deploy",
    description: "Deploy an open model on a Colab GPU runtime (Ollama, vLLM, llama-server or Strata, bound to the runtime's loopback) and connect it to Xueness through a local SSH tunnel, so it appears as a model profile. Uses the given runtime, else the only assigned runtime, else assigns a new one with `accelerator`. A runtime holds one deployment (Colab allows one SSH connection per runtime). Takes several minutes (installing and downloading the model); the call waits up to 15 minutes, then returns the job id to follow with colab_status. Remove it with colab_undeploy.",
    inputSchema: {
      type: "object",
      properties: {
        runtime: runtimeProp,
        accelerator: { type: "string", enum: ACCELERATOR_NAMES, description: "Used only when a new runtime is assigned. Default T4." },
        highMemory: { type: "boolean" },
        presetId: { type: "string", description: `Ranked preset id: engine, model, context and GPU shape chosen by Xueness's model-fit ranking. Best per shape: ${PRESETS.filter((p) => p.pick?.rank === 1).map((p) => p.id).join(", ")}. Alternatively give engine and model.` },
        engine: { type: "string", enum: [...COLAB_ENGINES] },
        model: { type: "string", description: "Model id for the engine: an Ollama tag (ollama), a Hugging Face id (vllm), for llama a Hugging Face GGUF file as owner/repo/file.gguf or an owner/repo:QUANT spec, for strata qwen4-35b-a3b-compact, -balanced or -ultra." },
        name: { type: "string", description: "Display name in the model picker." },
        remotePort: { type: "integer", minimum: 1024, maximum: 65535, description: "Not 2222, 3453, 6000, 8080 or 9000 (used by the Colab runtime itself)." },
        contextWindow: { type: "integer", minimum: MIN_DEPLOY_CONTEXT, maximum: MAX_DEPLOY_CONTEXT },
      },
      additionalProperties: false,
    },
    subject: (input) => `deploy ${str(input, "model") ?? str(input, "presetId") ?? "model"} (${str(input, "engine") ?? "preset engine"}) on Colab ${str(input, "runtime") ?? "(runtime)"}`,
    run: async (input, env) => guarded(core, async () => {
      const spec: DeployInput = {};
      const preset = str(input, "presetId");
      if (preset) spec.presetId = preset;
      const engine = str(input, "engine");
      if (engine) spec.engine = validateEngine(engine);
      const model = str(input, "model");
      if (model) spec.model = validateModelId(model);
      const name = str(input, "name");
      if (name) spec.name = name.slice(0, 80);
      const remotePort = int(input, "remotePort");
      if (remotePort !== undefined) spec.remotePort = validateRemotePort(remotePort);
      const contextWindow = int(input, "contextWindow");
      if (contextWindow !== undefined) spec.contextWindow = validateContextWindow(contextWindow);
      if (bool(input, "highMemory")) spec.highMem = true;
      const named = str(input, "runtime");
      const existing = named ? [await core.getRuntime(validateStopTarget(named), env.signal)] : await core.listRuntimeConns(env.signal);
      if (existing.length > 1) throw new ColabError(400, `有多个 Colab 运行时（${existing.map((item) => item.endpoint).join(", ")}），请用 runtime 参数指定其一`, "ambiguous_runtime");
      if (existing.length === 1) {
        spec.session = existing[0]!.endpoint;
        spec.createSession = false;
      } else {
        const accelerator = str(input, "accelerator") ?? "T4";
        if (COLAB_TPUS.some((item) => item === accelerator.toLowerCase())) spec.tpu = validateTpu(accelerator); else spec.gpu = validateGpu(accelerator);
        spec.createSession = true;
      }
      const started = await core.startDeploy(spec);
      const job = await core.waitForJob(started.id, DEPLOY_WAIT_MS, env.signal);
      if (job.status === "error") return fail("deploy_failed", job.error ?? "Deployment failed", `Deployment failed at step ${job.failedStep ?? job.step}: ${job.error ?? "unknown error"}`, { jobId: job.id });
      if (job.status === "running") {
        return ok(`Deployment is still running (job ${job.id}, step ${job.step}). Check progress with colab_status.`, { jobId: job.id, step: job.step });
      }
      const record = job.deploymentId ? core.store.getDeployment(job.deploymentId) : null;
      return ok(`Deployed ${job.model} (${job.engine}). Deployment id ${job.deploymentId}, Xueness model profile ${record?.profileId ?? "?"}, endpoint http://127.0.0.1:${record?.localPort ?? "?"}/v1.`,
        { jobId: job.id, deploymentId: job.deploymentId, profileId: record?.profileId, localPort: record?.localPort });
    })(input, env),
  };

  const undeploy: OptionalAgentTool = {
    name: "colab_undeploy",
    description: "Remove a model deployment made by colab_deploy: closes its local SSH tunnel and removes its Xueness model profile. The runtime keeps running (and using compute units) unless stopRuntime is true.",
    inputSchema: {
      type: "object",
      properties: {
        deployment: { type: "string", description: "Deployment id from colab_status." },
        stopRuntime: { type: "boolean", description: "Also release the runtime when no other deployment uses it." },
      },
      required: ["deployment"],
      additionalProperties: false,
    },
    subject: (input) => `undeploy Colab deployment ${str(input, "deployment") ?? "?"}${bool(input, "stopRuntime") ? " and stop its runtime" : ""}`,
    run: async (input, env) => guarded(core, async () => {
      const id = str(input, "deployment");
      if (!id) return fail("invalid_input", "deployment is required");
      const done = await core.deleteDeployment(id, bool(input, "stopRuntime"));
      return ok(`Deployment ${done.id} removed${done.stoppedSession ? "; its runtime was stopped" : ""}.`, done);
    })(input, env),
  };

  return [status, start, stop, run, upload, download, deploy, undeploy];
}
