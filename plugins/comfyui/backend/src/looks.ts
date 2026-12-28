/**
 * What every sampling of a run leaves to look at. ComfyUI only keeps the last picture; here the ones before it are kept
 * as well, and a few moments of each sampling, so that afterwards one can see what every stage did and how the picture
 * came out of the noise.
 *
 * Small files under `<state>/comfyui/looks/<job>/`, named by the number of the sampling: `1.webp` is what the first one
 * left, `1-08.jpg` how it looked at step 8. ComfyUI's own temporary folder is emptied whenever it starts.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { knownFile } from "./catalog.ts";
import { FIRST_LOOK, pictureOf } from "./compose.ts";
import { family } from "./families.ts";
import type { Graph } from "./graph.ts";
import type { NodeTable } from "./nodes.ts";
import { consumers, readStages, type Stage } from "./passes.ts";
import { ComfyError } from "./types.ts";

/** One sampling of a run: which node, and what is known of it by now. */
export interface Course {
  node: string; name: string | null; share: number;
  /** `result`: its picture is the one that is saved. `picture`: it was kept beside it. Absent: only its last moments are there. */
  look?: "result" | "picture";
  /** The steps there is a moment of, out of how many. */
  frames: number[]; steps: number;
}
/** How many moments of one sampling are kept. */
const FRAMES = 12, FRAMED_JOBS = 40;

/** Clips: one picture of every frame would take longer to save than it helps. */
function moves(stage: Stage, graph: Graph, picture: string): boolean {
  const main = stage.models.find((row) => row.folder === "diffusion_models" || row.folder === "checkpoints"), known = main && knownFile(main.folder, main.file)?.family;
  if (known) return family(known).kind === "video";
  return stage.settings.some((row) => row.key === "length" && Number(row.value) > 1) || consumers(graph, [picture, 0]).some(({ id }) => /Video|VHS_/u.test(graph[id]!.class_type));
}
/**
 * The workflow as it is sent: behind every sampling whose picture would be lost, a node that shows it. The answer also
 * says which node shows which sampling, and which samplings end in what is saved anyway.
 */
export function withLooks(graph: Graph, table: NodeTable | null): { graph: Graph; looks: Record<string, number>; results: Set<number> } {
  const stages = readStages(graph, table), sent = structuredClone(graph), looks: Record<string, number> = {}, results = new Set<number>();
  let next = Math.max(0, ...Object.keys(graph).map((id) => /^\d+$/u.test(id) ? Number(id) : 0));
  for (const stage of stages) {
    if (stage.kind !== "sample" || !stage.pass) continue;
    const picture = pictureOf(graph, stages, stage.id);
    // One that hands its latent on has no picture of its own; decoding it only to look would cost time and memory.
    if (!picture || (stage.noise?.to ?? 0) > 0.01 || moves(stage, graph, picture[0])) continue;
    const takers = consumers(graph, picture).map(({ id }) => id), shown = takers.find((id) => /^PreviewImage$/u.test(graph[id]!.class_type));
    if (takers.some((id) => /^Save(?:Image|AnimatedWEBP)/u.test(graph[id]!.class_type))) results.add(stage.pass);
    if (shown) looks[shown] = stage.pass;
    else if (!results.has(stage.pass)) { const id = String(next += 1); sent[id] = { class_type: "PreviewImage", inputs: { images: [...picture] }, _meta: { title: FIRST_LOOK } }; looks[id] = stage.pass; }
  }
  return { graph: sent, looks, results };
}

/** Which moments are worth keeping: evenly over the steps, the last one always. */
export function worthKeeping(step: number, steps: number): boolean {
  if (steps <= FRAMES) return step >= 1;
  for (let index = 1; index <= FRAMES; index += 1) if (Math.round(index * steps / FRAMES) === step) return true;
  return false;
}

const TYPES: Readonly<Record<string, string>> = { webp: "image/webp", jpg: "image/jpeg", png: "image/png" };
const endingOf = (bytes: Buffer): string | null => bytes.length < 12 ? null : bytes.readUInt32BE(0) === 0x89504e47 ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP" ? "webp" : null;
const nameOf = (pass: number, step: number | null): string => step === null ? String(pass) : `${pass}-${String(step).padStart(3, "0")}`;

export class LookBook {
  private readonly root: string;
  constructor(root: string) { this.root = join(root, "looks"); }
  private folder(job: string): string { if (!/^[\w-]{8,64}$/u.test(job)) throw new ComfyError(404, "no_look", "找不到这张图", "There is no such picture"); return join(this.root, job); }

  /** `step`: null is what the sampling left in the end. A full disk only costs the picture. */
  put(job: string, pass: number, step: number | null, bytes: Buffer): boolean {
    const ending = endingOf(bytes);
    if (!ending) return false;
    try { const folder = this.folder(job); mkdirSync(folder, { recursive: true, mode: 0o700 }); writeFileSync(join(folder, `${nameOf(pass, step)}.${ending}`), bytes, { mode: 0o600 }); return true; } catch { return false; }
  }
  read(job: string, pass: number, step: number | null): { bytes: Buffer; type: string } {
    const folder = this.folder(job);
    if (Number.isInteger(pass) && pass > 0 && (step === null || Number.isInteger(step) && step > 0)) for (const [ending, type] of Object.entries(TYPES)) { const path = join(folder, `${nameOf(pass, step)}.${ending}`); if (existsSync(path)) return { bytes: readFileSync(path), type }; }
    throw new ComfyError(404, "no_look", "这一段的画面没有留下来", "What this stage looked like was not kept");
  }
  drop(job: string): void { try { rmSync(this.folder(job), { recursive: true, force: true }); } catch { /* tried again at the next start */ } }
  /** Pictures of jobs that are gone go too; the moments only stay for the latest ones, which is where somebody looks. */
  tidy(jobs: readonly string[]): string[] {
    const known = new Map(jobs.map((id, at) => [id, at])), bare: string[] = [];
    let folders: string[]; try { folders = readdirSync(this.root); } catch { return []; }
    for (const job of folders) {
      const at = known.get(job);
      if (at === undefined) { this.drop(job); continue; }
      if (at < FRAMED_JOBS) continue;
      try { const old = readdirSync(join(this.root, job)).filter((name) => name.includes("-")); for (const name of old) rmSync(join(this.root, job, name), { force: true }); if (old.length) bare.push(job); } catch { /* in use: another time */ }
    }
    return bare;
  }
}
