/** The studio's card on Xueness's start page: the way in, or how far the current picture is. */
import { useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { api, type Status } from "./api";
import { grains, sigma } from "./diffusion";
import { useTr } from "./i18n";
import { progressOf } from "./stations";
import "./comfyui.css";

export function StudioHome({ onOpen }: { onOpen: () => void }) {
  const { l } = useTr(), [status, setStatus] = useState<Status | null>(null);
  useEffect(() => { const abort = new AbortController(); api.status(abort.signal).then(setStatus, () => undefined); return () => abort.abort(); }, []);
  const job = status?.jobs.find((row) => row.state === "running"), last = status?.jobs.find((row) => row.state === "done"), at = job ? progressOf(job) : 0.62;
  const cloud = useMemo(() => { const noise = sigma(at), keep = Math.sqrt(1 - noise * noise); return grains(job?.title ?? "xueness", 420).map((grain) => `M${(48 + (keep * grain.x * 22 + noise * grain.nx * 26)).toFixed(1)} ${(30 + (keep * grain.y * 20 + noise * grain.ny * 13)).toFixed(1)}h.01`).join(""); }, [job?.title, Math.round(at * 12)]);
  return <button type="button" className="xn-cu-home" onClick={onOpen}>
    <svg className="xn-ph-dark" viewBox="0 0 96 60" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d={cloud} /></svg>
    <span><strong>{l("画室", "Studio")}</strong><small>{job ? l(`正在画「${job.title}」，${Math.round(at * 100)}%`, `Drawing "${job.title}", ${Math.round(at * 100)}%`) : last ? l(`上次画了「${last.title}」`, `Last made: "${last.title}"`) : l("一句话画图、改图、做视频，在你自己的电脑上", "Pictures, edits and videos from a sentence, on your own computer")}</small></span>
    <em>{job ? l("去看看", "Watch") : l("去画", "Open")}<ArrowRight size={14} aria-hidden="true" /></em>
  </button>;
}
