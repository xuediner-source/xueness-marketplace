/** This computer, what suits it, what is being downloaded, and files of the user's own. */
import { ExternalLink, Pause, RefreshCw, X } from "lucide-react";
import type { Download as Item, Machine } from "./api";
import { api } from "./api";
import { Arrivals } from "./Arrivals";
import { gigabytes, useTr } from "./i18n";
import { ModelAdvice } from "./ModelAdvice";
import { useStudio } from "./studio";
import { Bar, Button, IconButton, Notice, useAction } from "./ui";

export function machineLine(machine: Machine, l: (zh: string, en: string) => string): string {
  const size = (value: number | null): string => value === null ? "?" : value >= 10 ? String(Math.round(value)) : value.toFixed(1);
  if (machine.source === "looking") return l("正在看这台电脑的显卡和内存…", "Looking at this computer's graphics card and memory…");
  if (machine.vram === null && machine.ram === null) return l("读不到这台电脑的显卡和内存", "The graphics card and memory could not be read");
  if (machine.shared) return l(`${machine.gpu ?? "这台电脑"} · 共用内存 ${size(machine.ram)} GB`, `${machine.gpu ?? "This computer"} · ${size(machine.ram)} GB shared memory`);
  if (machine.cpuOnly) return l(`没有独立显卡 · 内存 ${size(machine.ram)} GB`, `No dedicated graphics card · ${size(machine.ram)} GB RAM`);
  return l(`${machine.gpu ?? "显卡"} · 显存 ${size(machine.vram)} GB · 内存 ${size(machine.ram)} GB`, `${machine.gpu ?? "Graphics card"} · ${size(machine.vram)} GB video memory · ${size(machine.ram)} GB RAM`);
}

export function DownloadRow({ item }: { item: Item }) {
  const { l, pick } = useTr(), act = useAction(), busy = ["waiting", "running", "checking"].includes(item.state);
  const state = item.state === "running" ? `${gigabytes(item.received)} / ${gigabytes(item.bytes)}${item.speed ? ` · ${gigabytes(item.speed)}/s` : ""}` : item.state === "checking" ? l("正在核对内容", "Verifying") : item.state === "waiting" ? l("等待中", "Waiting") : item.state === "done" ? l("已完成", "Done") : item.state === "cancelled" ? l("已停下，已下载的部分还在", "Stopped; what was downloaded is kept") : pick(item.problem?.text);
  return <li className="xn-cu-download" data-state={item.state}>
    <div><strong>{item.name}</strong><small role={item.state === "failed" ? "alert" : undefined}>{state}</small></div>
    {busy ? <IconButton label={l(`停下 ${item.name}`, `Stop ${item.name}`)} onClick={() => { void act.run("stop", () => api.stopDownload(item.id)); }}><Pause size={14} aria-hidden="true" /></IconButton> : <IconButton label={l(`从列表里去掉 ${item.name}`, `Remove ${item.name} from the list`)} onClick={() => { void act.run("clear", () => api.clearDownload(item.id)); }}><X size={14} aria-hidden="true" /></IconButton>}
    {busy && <Bar value={item.received} max={item.bytes} label={item.name} />}
  </li>;
}

export function ModelsView() {
  const { l } = useTr(), { status, models, modelsError, reloadModels } = useStudio();
  if (!models) return modelsError ? <Notice tone="error" action={<Button onClick={() => reloadModels()}>{l("重试", "Retry")}</Button>}>{modelsError}</Notice> : <p className="xn-cu-hint">{l("正在看这台电脑，挑合适的模型…", "Looking at this computer to choose fitting models…")}</p>;
  const { catalogue, machine } = models;
  return <div className="xn-cu-models">
    <header className="xn-cu-machine"><div><strong>{machineLine(machine, l)}</strong><small>{machine.source === "comfyui" ? l("由 ComfyUI 报告", "Reported by ComfyUI") : l("由 Xueness 读取，启动 ComfyUI 后会更准", "Read by Xueness; more exact once ComfyUI runs")}{models.free !== null ? l(` · 磁盘剩 ${gigabytes(models.free)}`, ` · ${gigabytes(models.free)} free on the disk`) : ""}</small></div><Button icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => reloadModels(true)}>{l("重新读取", "Read again")}</Button></header>
    {status.downloads.length > 0 && <section aria-label={l("下载", "Downloads")}><h3>{l("下载", "Downloads")}</h3><ul className="xn-cu-downloads">{status.downloads.map((item) => <DownloadRow key={item.id} item={item} />)}</ul></section>}
    <ModelAdvice models={models} />
    <Arrivals />
    <p className="xn-cu-hint">{l(`模型目录：${catalogue.models} 个模型家族、${models.recipes.length} 个工作流、${catalogue.files} 个文件，${catalogue.generatedAt} 从 Hugging Face 和 ComfyUI ${catalogue.comfyui} 官方模板读取。盲测分数来自 `, `Catalogue: ${catalogue.models} model families, ${models.recipes.length} workflows and ${catalogue.files} files, read on ${catalogue.generatedAt} from Hugging Face and the official templates of ComfyUI ${catalogue.comfyui}. Blind-vote scores come from `)}<a href={catalogue.boards.t2i} target="_blank" rel="noreferrer">Artificial Analysis<ExternalLink size={11} aria-hidden="true" /></a>{l(`（${catalogue.boards.readOn} 读取）。显存和速度是估算，不是实测。`, ` (read on ${catalogue.boards.readOn}). Memory and speed are estimates, not measurements.`)}</p>
    <section className="xn-cu-own"><h3>{l("你自己的文件", "Files of your own")}</h3>
      <dl><div><dt>checkpoints</dt><dd>{models.checkpoints.join(l("、", ", ")) || l("没有", "none")}</dd></div><div><dt>loras</dt><dd>{models.loras.join(l("、", ", ")) || l("没有", "none")}</dd></div></dl>
      <p className="xn-cu-hint">{l("把 .safetensors 文件放进 ComfyUI 的 models/checkpoints 或 models/loras，再点「重新读取」，就能在「更多设置」里选到。", "Put .safetensors files into ComfyUI's models/checkpoints or models/loras and press \"Read again\"; they then appear under More settings.")}</p></section>
  </div>;
}
