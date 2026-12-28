/** MOSS SFT 一采 -> 释放显存 -> Krea 2 二采 一键接力卡片（原生两段任务，中间 /free 卸载模型）。 */
import { useEffect, useState } from "react";
import { Layers, Play, Square, Wind, CheckCircle2, Loader2 } from "lucide-react";
import { get, post } from "@xueness/host";
import { outputUrl } from "./api";
import { useTr } from "./i18n";
import { Button, Notice } from "./ui";

interface RunView {
  id: string; state: "running" | "done" | "failed" | "cancelled"; stage: string; message: string; error: string | null;
  job1Id: string | null; job2Id: string | null; job1State: string | null; job2State: string | null;
  job1Outputs: { filename: string }[]; job2Outputs: { filename: string }[];
  freedAt: number | null; stage1DoneAt: number | null;
  progress: { value: number; max: number; classType: string | null } | null;
}

const SIZES = [
  { id: "1024x1024", w: 1024, h: 1024, label: "1:1 · 1024×1024" },
  { id: "1344x768", w: 1344, h: 768, label: "16:9 · 1344×768（横幅）" },
  { id: "768x1344", w: 768, h: 1344, label: "9:16 · 768×1344（竖图）" },
  { id: "1216x832", w: 1216, h: 832, label: "3:2 · 1216×832" },
  { id: "832x1216", w: 832, h: 1216, label: "2:3 · 832×1216" },
];

export function MossKreaCard() {
  const { l } = useTr();
  const [prompt, setPrompt] = useState("");
  const [sizeId, setSizeId] = useState("1024x1024");
  const [denoise, setDenoise] = useState("0.3");
  const [steps, setSteps] = useState("25");
  const [run, setRun] = useState<RunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    try { const r = await get<{ run: RunView | null }>("/api/comfyui/pipeline/moss-krea"); setRun(r.run); } catch { /* transient */ }
  };
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (run?.state !== "running") return undefined;
    const t = window.setInterval(() => { void refresh(); }, 2000);
    return () => window.clearInterval(t);
  }, [run?.state, run?.id]);

  const start = async () => {
    if (!prompt.trim()) { setError(l("先写一句一采想要的画面提示词", "Write a prompt for the MOSS first pass first")); return; }
    const size = SIZES.find((s) => s.id === sizeId) ?? SIZES[0]!;
    setBusy(true); setError(null);
    try {
      const r = await post<{ run: RunView }>("/api/comfyui/pipeline/moss-krea", { prompt: prompt.trim(), width: size.w, height: size.h, denoise: Number(denoise) || 0.3, steps: Number(steps) || 25 });
      setRun(r.run);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const cancel = async () => {
    try { await post("/api/comfyui/pipeline/moss-krea", { action: "cancel", id: run?.id }); await refresh(); } catch { /* ignore */ }
  };

  const running = run?.state === "running";
  const stageBadge = (active: boolean, done: boolean, text: string) => (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--xn-border, #ddd)", background: active ? "var(--xn-accent-soft, rgba(0,0,0,0.06))" : "transparent", fontWeight: done || active ? 600 : 400 }}>
      {done ? <CheckCircle2 size={14} /> : active ? <Loader2 size={14} className="xn-cu-spin" /> : <Layers size={14} />}<span>{text}</span>
    </div>
  );
  const s1Done = !!run?.stage1DoneAt || run?.job1State === "done";
  const freed = !!run?.freedAt;

  return <section aria-label={l("MOSS 一采 Krea 二采接力", "MOSS to Krea relay")} style={{ padding: "16px 18px", borderRadius: 12, border: "1px solid var(--xn-border, #ddd)", marginBottom: 8 }}>
    <header className="xn-cu-flows__head" style={{ marginBottom: 8 }}>
      <div>
        <h3>{l("MOSS 精绘一采 → 释放显存 → Krea 质感二采", "MOSS first pass → VRAM release → Krea 2 second pass")}</h3>
        <p className="xn-cu-hint">{l("两段独立任务接力：MOSS SFT 先出构图（25 步 CFG 2.5，全显存采样），跑完彻底卸载模型释放显存与内存，再加载你本机的 Krea 2 低 denoise 重绘出质感。只用内置节点，无需第三方插件；两阶段图都会出现在「作品」里。", "Two separate jobs with a real unload in between: MOSS SFT draws composition in VRAM, then all models and caches are freed, then your local Krea 2 refines for texture. Built-in nodes only.")}</p>
      </div>
    </header>

    <label className="xn-cu-field" style={{ display: "block", marginBottom: 8 }}>
      <span>{l("一采画面提示词（MOSS SFT 提示词跟得紧，可写中英文自然语言 40–150 词）", "First-pass prompt (MOSS SFT follows natural language closely, 40–150 words)")}</span>
      <textarea rows={3} value={prompt} maxLength={12000} disabled={running} onChange={(e) => { const v = e.currentTarget.value; setPrompt(v); }} placeholder={l("例如：黄昏蓝调星空露台上的银发少女，电影感侧逆光，精致五官，柔和暖色灯笼光…", "Describe subject, setting, light, lens and mood…")} />
    </label>

    <div className="xn-cu-row" style={{ flexWrap: "wrap", gap: 12, marginBottom: 10 }}>
      <label className="xn-cu-field"><span>{l("尺寸", "Size")}</span><select value={sizeId} disabled={running} onChange={(e) => { const v = e.currentTarget.value; setSizeId(v); }}>{SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <label className="xn-cu-field"><span>{l("一采步数", "MOSS steps")}</span><input type="number" min={4} max={50} value={steps} disabled={running} style={{ width: 80 }} onChange={(e) => { const v = e.currentTarget.value; setSteps(v); }} /></label>
      <label className="xn-cu-field"><span>{l("二采重绘 denoise", "Krea 2 denoise")}</span><input type="number" min={0.05} max={0.95} step={0.05} value={denoise} disabled={running} style={{ width: 80 }} onChange={(e) => { const v = e.currentTarget.value; setDenoise(v); }} /></label>
      <span className="xn-cu-hint">{l("0.25 更保构图 · 0.35 更有 Krea 质感", "0.25 keeps layout · 0.35 stronger style")}</span>
    </div>

    <div className="xn-cu-row" style={{ gap: 8, marginBottom: 10 }}>
      {!running ? <Button kind="main" busy={busy} icon={<Play size={14} aria-hidden="true" />} onClick={() => void start()}>{l("开始接力出图", "Run MOSS → release → Krea")}</Button>
        : <Button kind="danger" icon={<Square size={14} aria-hidden="true" />} onClick={() => void cancel()}>{l("停止这次接力", "Cancel run")}</Button>}
      <Button kind="quiet" icon={<Wind size={14} aria-hidden="true" />} disabled={running} onClick={() => { void post("/api/comfyui/engine/free", {}).then(() => setError(null)); }}>{l("手动释放一次显存", "Free VRAM now")}</Button>
    </div>

    {error && <Notice tone="error" onClose={() => setError(null)}>{error}</Notice>}
    {run && <div style={{ marginTop: 8 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        {stageBadge(running && run.stage === "moss-1st", s1Done, l(`① MOSS 一采${s1Done ? " ✓" : running && run.stage === "moss-1st" ? " 运行中…" : ""}`, `1. MOSS pass${s1Done ? " ✓" : ""}`))}
        {stageBadge(running && run.stage === "free-vram", freed, l(`② 释放显存与模型缓存${freed ? " ✓ 已释放" : ""}`, `2. Free VRAM & cache${freed ? " ✓" : ""}`))}
        {stageBadge(running && run.stage === "krea-2nd", run.job2State === "done", l(`③ Krea 2 二采${run.job2State === "done" ? " ✓" : running && run.stage === "krea-2nd" ? " 重绘中…" : ""}`, `3. Krea 2 pass${run.job2State === "done" ? " ✓" : ""}`))}
      </div>
      <p className="xn-cu-hint" role="status" style={{ marginBottom: 6 }}>{run.message}{run.progress && run.progress.max ? ` (${run.progress.value}/${run.progress.max})` : ""}</p>
      {run.error && <Notice tone="error">{run.error}</Notice>}
      {(run.job1Id || run.job2Id) && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12, marginTop: 8 }}>
        {run.job1Id && <div><div className="xn-cu-hint" style={{ marginBottom: 4 }}>{l("一采原图（MOSS SFT）", "Stage 1 (MOSS SFT)")}</div>{run.job1Outputs.length > 0 ? <a href={outputUrl(run.job1Id, 0)} target="_blank" rel="noreferrer"><img src={outputUrl(run.job1Id, 0)} alt="MOSS stage 1" style={{ width: "100%", borderRadius: 8, display: "block" }} /></a> : <p className="xn-cu-hint">{l("生成中…", "Rendering…")}</p>}</div>}
        {run.job2Id && <div><div className="xn-cu-hint" style={{ marginBottom: 4 }}>{l("二采成品（Krea 2）", "Stage 2 (Krea 2)")}</div>{run.job2Outputs.length > 0 ? <a href={outputUrl(run.job2Id, 0)} target="_blank" rel="noreferrer"><img src={outputUrl(run.job2Id, 0)} alt="Krea stage 2" style={{ width: "100%", borderRadius: 8, display: "block" }} /></a> : <p className="xn-cu-hint">{l("等待二采…", "Waiting…")}</p>}</div>}
      </div>}
    </div>}
  </section>;
}
