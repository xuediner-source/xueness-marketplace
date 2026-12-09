/**
 * Rank the models the Colab plugin can deploy, for each Colab GPU shape, and write
 * plugins/colab/backend/src/model-picks.ts.
 *
 * The ranking is the core's model-fit code, not a second copy: quality = base-model capability ×
 * the share a quantisation keeps (model-fit/quality.ts), discounted by where the weights live and
 * by a short context; memory plans from the GGUF headers (estimate.ts, llama-server as the Colab
 * launcher runs it: everything on the card, one file) and Strata's own Qwen4 rule (strata-qwen4.ts).
 *
 *   node scripts/gen-colab-picks.ts [--core ../xueness] [--state <cache dir>]
 *
 * Reads GGUF headers from Hugging Face (byte ranges, no model download); they are cached in --state.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name: string): string | null => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] ?? null : null; };
const core = resolve(REPO, arg("--core") ?? "../xueness");
const state = resolve(arg("--state") ?? join(tmpdir(), "xueness-colab-picks"));
mkdirSync(state, { recursive: true });
const fit = (file: string) => import(pathToFileURL(join(core, "ts/plugins/providers/src/model-fit", file)).href);

const { inspectHub } = await fit("inspect.ts");
const { evaluateEngine } = await fit("estimate.ts");
const { engineById } = await fit("catalog.ts");
const { presetHardware } = await fit("hardware.ts");
const { profileQuality } = await fit("recommend.ts");
const { estimateQuality, rankCandidates, codingDrop, placementFactor, contextFactor, QUALITY_SCALE, QUALITY_CHECKED_AT } = await fit("quality.ts");
const { STRATA_QWEN4, STRATA_QWEN4_SOURCE, strataQwen4Plan } = await fit("strata-qwen4.ts");

const GIB = 1024 ** 3;
/** The plugin's own limits (types.ts): the longest deploy context, and the shortest worth an agent. */
const MAX_CTX = 262_144, MIN_CTX = 32_768;

interface Shape { id: string; gpu: string; highMem: boolean; preset: string; label: string; labelEn: string; ramOverrideGiB: number | null }
const SHAPES: Shape[] = [
  { id: "t4", gpu: "T4", highMem: false, preset: "colab-t4", label: "T4", labelEn: "T4", ramOverrideGiB: null },
  { id: "t4-highmem", gpu: "T4", highMem: true, preset: "colab-t4h", label: "T4 高内存", labelEn: "T4 high RAM", ramOverrideGiB: null },
  { id: "l4", gpu: "L4", highMem: false, preset: "colab-l4", label: "L4", labelEn: "L4", ramOverrideGiB: null },
  { id: "a100", gpu: "A100", highMem: false, preset: "colab-a100", label: "A100", labelEn: "A100", ramOverrideGiB: null },
  // Colab does not state the H100 runtime's RAM; the A100's 83 GiB is taken as a floor (marked in the output).
  { id: "h100", gpu: "H100", highMem: false, preset: "colab-h100", label: "H100", labelEn: "H100", ramOverrideGiB: 83 },
];

interface GgufCandidate {
  key: string; repo: string; title: string; only?: RegExp; serverArgs: string[];
  /** A run Xueness measured on Colab: the GPU and the context it held. */
  verified?: { gpu: string; ctx: number; note: string; noteEn: string };
}
const GGUF: GgufCandidate[] = [
  {
    key: "bonsai25-27b", repo: "prism-ml/Ternary-Bonsai-2.5-27B-GGUF", title: "Bonsai 2.5 27B", only: /PTQ1_0\.gguf$/i,
    serverArgs: ["-fa", "on", "--chat-template-kwargs", "{\"reasoning_effort\":\"medium\"}", "--temp", "1.0", "--top-p", "0.95", "--top-k", "20", "--min-p", "0"],
    verified: { gpu: "T4", ctx: 65_536, note: "2026-12-07 在 Colab T4 实测：64K 上下文约占 10 GB 显存，生成约 30 token/s", noteEn: "Measured on a Colab T4 on 2026-12-07: 64K context in about 10 GB, about 30 tokens/s" },
  },
  { key: "qwen38-27b", repo: "unsloth/Qwen3.8-27B-GGUF", title: "Qwen3.8 27B", serverArgs: ["-fa", "on"] },
  { key: "qwen35-9b", repo: "unsloth/Qwen3.5-9B-GGUF", title: "Qwen3.5 9B", serverArgs: ["-fa", "on"] },
];

type Note = { code: string; params?: Record<string, string | number> };
interface Entry {
  id: string; shape: string; key: string; engine: "llama" | "strata"; model: string; title: string; titleEn: string;
  contextWindow: number; remotePort: number; serverArgs: string[];
  placement: "resident" | "hybrid"; spillGiB: number; spillShare: number; kv: string | null; vramNeedGiB: number;
  quality: ReturnType<typeof qualityView>; rawQuality: unknown; downloadBytes: number;
  verified: boolean; verifiedNote: string | null; verifiedNoteEn: string | null; notes: Note[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const slug = (s: string): string => s.toLowerCase().replace(/\.gguf$/u, "").replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");

function qualityView(q: { model: string | null; capability: { label: string; value: number; basis: string; sources: Array<{ id: string; title: string; url: string }> } | null; retention: { value: number | null; basis: string; label: string | null; sources: Array<{ id: string; title: string; url: string }> }; score: number | null }) {
  const sources = new Map<string, { title: string; url: string }>();
  for (const s of [...(q.capability?.sources ?? []), ...q.retention.sources]) if (s.url) sources.set(s.id, { title: s.title, url: s.url });
  return {
    model: q.capability?.label ?? q.model, capability: q.capability?.value ?? null, capabilityBasis: q.capability?.basis ?? null,
    retention: q.retention.value, retentionBasis: q.retention.basis, retentionLabel: q.retention.label,
    score: q.score, codingDrop: codingDrop(q.retention), sources: [...sources.values()],
  };
}

const entries: Entry[] = [];
interface Option { id: string; quality: unknown; placement: "resident"; spillShare: number; verified: boolean; downloadBytes: number; ctx: number; entry: Omit<Entry, "id"> }
type PickOut = Omit<Entry, "rawQuality"> & { rank: number; rankScore: number; factors: { placement: number; context: number }; gpu: string; highMem: boolean };

// --- GGUF files through the plugin's llama-server launcher: one file, every layer on the card (-ngl 99).
const llama = engineById("prism_llama_cpp");
for (const c of GGUF) {
  const inspection = await inspectHub({ repo: c.repo }, { timeoutMs: 30_000 }, state);
  const variants = inspection.profiles.filter((p: { files: unknown[]; label: string }) => p.files.length === 1 && (!c.only || c.only.test(p.label)));
  for (const shape of SHAPES) {
    const hw = presetHardware(shape.preset, shape.ramOverrideGiB);
    const options: Option[] = [];
    for (const p of variants) {
      const r = evaluateEngine(llama, p, hw, {});
      if (r.status !== "runnable" || r.plan?.placement.mode !== "full_gpu" || !r.maxCtx) continue;
      let ctx = Math.min(r.maxCtx, MAX_CTX, p.ctxTrain ?? MAX_CTX);
      const v = c.verified && c.verified.gpu === shape.gpu ? c.verified : null;
      if (v && ctx >= v.ctx) ctx = v.ctx;          // stay on the measured run
      if (ctx < MIN_CTX) continue;
      const plan = evaluateEngine(llama, p, hw, { ctx }).plan;
      const file = p.files[0].path as string;
      const q = profileQuality(p, { kind: "hf", repo: c.repo });
      options.push({
        id: `${shape.id}-llama-${c.key}-${slug(p.quant.label ?? file)}`, quality: q, placement: "resident", spillShare: 0, verified: !!v, downloadBytes: p.weights.total, ctx,
        entry: {
          shape: shape.id, key: c.key, engine: "llama", model: `${c.repo}/${file}`,
          title: `${c.title} ${p.quant.label ?? ""} · llama-server`.replace(/\s+/gu, " "), titleEn: `${c.title} ${p.quant.label ?? ""} · llama-server`.replace(/\s+/gu, " "),
          contextWindow: ctx, remotePort: 8181, serverArgs: c.serverArgs, placement: "resident", spillGiB: 0, spillShare: 0, kv: null,
          vramNeedGiB: r2((plan?.vramTotal ?? 0) / GIB), quality: qualityView(q), rawQuality: q, downloadBytes: p.weights.total,
          verified: !!v, verifiedNote: v?.note ?? null, verifiedNoteEn: v?.noteEn ?? null, notes: [],
        },
      });
    }
    // One entry per model: the algorithm picks its quantisation for this shape.
    const best = (rankCandidates(options) as Option[])[0];
    if (best) entries.push({ id: best.id, ...best.entry });
  }
}

// --- Strata's Qwen4-35B-A3B builds: the longest context that does not fall back to reading from the drive.
type StrataPlan = { build: string; ctx: number; kv: string; ple: string; mode: string; vramNeedGiB: number; spillGiB: number; downloadBytes: number };
function strataConfig(build: string, vramGiB: number, ramGiB: number): StrataPlan | null {
  const contexts = (STRATA_QWEN4.contexts as number[]).filter((c) => c >= MIN_CTX && c <= MAX_CTX).sort((a, b) => b - a);
  for (const ctx of contexts) {
    const plans = (["fp16", "int8"] as const).map((kv) => strataQwen4Plan(build, vramGiB, ramGiB, ctx, kv) as StrataPlan).filter((p) => p.mode !== "drive");
    if (plans.length) return plans.sort((a, b) => a.spillGiB - b.spillGiB)[0]!;   // stable: fp16 when both fit alike
  }
  return null;
}
for (const shape of SHAPES) {
  const hw = presetHardware(shape.preset, shape.ramOverrideGiB);
  const vramGiB = (hw.gpus[0]?.vramBytes ?? 0) / GIB, ramGiB = (hw.ramBytes ?? 0) / GIB;
  for (const build of ["Compact", "Balanced", "Ultra"]) {
    const plan = strataConfig(build, vramGiB, ramGiB);
    if (!plan) continue;
    const q = estimateQuality({ text: `qwen4-35b-a3b-${build.toLowerCase()}.strata`, bpw: null });
    const weightsGiB = STRATA_QWEN4.builds[build] / GIB;
    const spillShare = r2(plan.spillGiB / weightsGiB);
    const notes: Note[] = [{ code: "strata_untested_on_colab" }];
    if (plan.kv !== "fp16") notes.push({ code: "strata_kv", params: { kv: plan.kv } });
    if (plan.ple === "Q8") notes.push({ code: "strata_ple_q8" });
    entries.push({
      id: `${shape.id}-strata-qwen4-${build.toLowerCase()}`, shape: shape.id, key: `strata-${build.toLowerCase()}`, engine: "strata",
      model: `qwen4-35b-a3b-${build.toLowerCase()}`, title: `Qwen4 35B-A3B · Strata ${build}`, titleEn: `Qwen4 35B-A3B · Strata ${build}`,
      contextWindow: plan.ctx, remotePort: 8282, serverArgs: ["--kv", plan.kv],
      placement: plan.mode === "resident" ? "resident" : "hybrid", spillGiB: plan.spillGiB, spillShare, kv: plan.kv, vramNeedGiB: plan.vramNeedGiB,
      quality: qualityView(q), rawQuality: q, downloadBytes: plan.downloadBytes, verified: false, verifiedNote: null, verifiedNoteEn: null, notes,
    });
  }
}

// --- Rank per shape.
const picks: PickOut[] = [];
type Ranked = Omit<Entry, "quality"> & { quality: unknown; view: Entry["quality"]; ctx: number; rankScore: number };
for (const shape of SHAPES) {
  const ranked = rankCandidates(entries.filter((e) => e.shape === shape.id).map((e) => ({
    ...e, quality: e.rawQuality, ctx: e.contextWindow, view: e.quality,
  }))) as Ranked[];
  ranked.forEach((e, i) => {
    const { rawQuality: _raw, view, ctx: _ctx, quality: _q, ...rest } = e;
    if (shape.ramOverrideGiB !== null) rest.notes = [...rest.notes, { code: "ram_assumed", params: { gib: shape.ramOverrideGiB } }];
    if (view.codingDrop !== null) rest.notes = [...rest.notes, { code: "coding_drop", params: { pct: Math.round(view.codingDrop * 100) } }];
    picks.push({
      ...rest, rank: i + 1, quality: view,
      factors: { placement: placementFactor(e.placement, e.spillShare), context: contextFactor(e.contextWindow) },
      gpu: shape.gpu, highMem: shape.highMem,
    });
  });
}

const shapes = SHAPES.map((s) => {
  const hw = presetHardware(s.preset, s.ramOverrideGiB);
  return { id: s.id, gpu: s.gpu, highMem: s.highMem, label: s.label, labelEn: s.labelEn, vramGiB: r2((hw.gpus[0]?.vramBytes ?? 0) / GIB), ramGiB: r2((hw.ramBytes ?? 0) / GIB), ramAssumed: s.ramOverrideGiB !== null };
});
const meta = {
  generatedAt: new Date().toISOString().slice(0, 10),
  qualityCheckedAt: QUALITY_CHECKED_AT, qualityScale: QUALITY_SCALE, strataRule: STRATA_QWEN4_SOURCE,
  method: "score = capability × retention × placement factor × context factor (Xueness model-fit, quality.ts)",
};

const lines = (rows: unknown[]): string => `[\n${rows.map((row) => `  ${JSON.stringify(row)},`).join("\n")}\n]`;
const out = join(REPO, "plugins/colab/backend/src/model-picks.ts");
writeFileSync(out, `/**
 * GENERATED by scripts/gen-colab-picks.ts from the Xueness model-fit code; do not edit by hand.
 * Ranked models per Colab GPU shape. Quality values are third-party figures and estimates (see each
 * pick's quality.sources and bases), not Xueness measurements; only \`verified\` picks were run on Colab.
 */
import type { ColabModelPick, ColabShape } from "./types.ts";

export const COLAB_PICKS_META = ${JSON.stringify(meta, null, 2)} as const;

export const COLAB_SHAPES: readonly ColabShape[] = ${lines(shapes)};

export const COLAB_PICKS: readonly ColabModelPick[] = ${lines(picks)};
`);

for (const s of SHAPES) {
  process.stdout.write(`\n${s.label}\n`);
  for (const p of picks.filter((x) => x.shape === s.id)) process.stdout.write(`  ${p.rank}. ${p.title.padEnd(48)} ${String(p.rankScore).padStart(6)}  q=${p.quality.score} (${p.quality.capability}×${p.quality.retention} ${p.quality.retentionBasis}) ctx=${p.contextWindow / 1024}K ${p.placement}${p.spillGiB ? ` spill ${p.spillGiB} GiB` : ""} dl=${(p.downloadBytes / 1e9).toFixed(1)}GB${p.verified ? " verified" : ""}\n`);
}
process.stdout.write(`\nwrote ${out}\n`);
