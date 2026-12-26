/** The first use: the three things drawing needs, each with its next step. It leaves once all are there. */
import { useState } from "react";
import { ArrowRight, Check, Play } from "lucide-react";
import { api } from "./api";
import { applyExample, EXAMPLES } from "./examples";
import { GetEngine, TextModelPicker } from "./EngineView";
import { gigabytes, useTr } from "./i18n";
import { DownloadRow } from "./ModelsView";
import { Advice } from "./Problems";
import { fitSentence, scoreWords } from "./modelWords";
import { showModels, useStudio } from "./studio";
import { Button, Dialog, Notice, useAction } from "./ui";

function Step({ number, title, state, children }: { number: number; title: string; state: "done" | "now" | "later"; children: React.ReactNode }) {
  return <li className="xn-cu-step" data-state={state}><span aria-hidden="true">{state === "done" ? <Check size={14} /> : <i className="xn-ph-formula">{number}</i>}</span><div><h4>{title}</h4>{children}</div></li>;
}

export function Checklist() {
  const { l, pick, locale } = useTr(), { status, models, accept, getModels } = useStudio(), act = useAction(), [getting, setGetting] = useState(false), { engine } = status;
  const on = engine.state === "running", pictures = (models?.recipes ?? []).filter((row) => row.task === "t2i"), ready = pictures.some((row) => row.ready), at = (id: string | null | undefined) => pictures.find((row) => row.id === id), first = at(models?.advice.t2i.best), quick = at(models?.advice.t2i.fast), named = (row: typeof first): string => models?.families.find((item) => item.id === row?.family)?.name ?? "", family = models?.families.find((row) => row.id === first?.family), loading = status.downloads.filter((row) => row.folder !== "engine" && row.state !== "done");
  const close = (): void => { void act.run("close", async () => accept(await api.settings({ welcomed: true }))); };
  return <section className="xn-cu-checklist" aria-label={l("开始之前", "Before you start")}>
    <header><div><h3>{l("三样东西齐了，就能画", "Three things, and you can draw")}</h3><p>{l("画的人、颜料、想的人。齐了以后这张清单会自己消失。", "Someone to draw, the paint, and someone to think. The list leaves once they are here.")}</p></div><Button kind="quiet" onClick={close}>{l("先看看，不用引导", "Look around first")}</Button></header>
    <ol>
      <Step number={1} title={l("ComfyUI（画的人）", "ComfyUI (the one who draws)")} state={on ? "done" : "now"}>
        {on ? <p>{l(`正在运行，版本 ${engine.version}`, `Running, version ${engine.version}`)}</p> : engine.state === "starting" ? <p role="status">{l("正在启动，第一次可能要一两分钟…", "Starting; the first time can take a minute or two…")}</p>
          : status.installation?.startable ? <><p>{l("找到了：", "Found: ")}<code>{status.installation.root}</code></p><div className="xn-cu-row"><Button kind="main" icon={<Play size={14} aria-hidden="true" />} busy={act.busy === "start"} onClick={() => { void act.run("start", async () => accept(await api.engine("start"))); }}>{l("启动它", "Start it")}</Button><Button kind="quiet" onClick={() => setGetting(true)}>{l("用别的", "Use another")}</Button></div></>
          : status.searching ? <p role="status">{l("正在这台电脑上找它。有的硬盘反应慢，要多等一会儿…", "Looking for it on this computer. Some drives take a moment to answer…")}</p>
          : <><p>{l("它是一个独立的免费程序，负责用你的显卡画图。这台电脑上还没找到。", "A separate, free program that draws on your graphics card. None was found on this computer.")}</p><Button kind="main" onClick={() => setGetting(true)}>{l("去安装，或选一个已经装好的", "Install it, or choose one you have")}</Button></>}
        {engine.problem && <Notice tone="error"><strong>{pick(engine.problem.text)}</strong><Advice codes={engine.problem.advice} /></Notice>}
      </Step>
      <Step number={2} title={l("模型文件（颜料）", "Model files (the paint)")} state={ready ? "done" : on || status.installation ? "now" : "later"}>
        {ready ? <p>{l("可以画图了。做视频和改图的模型，用到时再下载。", "Pictures are ready. Models for video and edits can come when you need them.")}</p> : loading.length ? <ul className="xn-cu-downloads">{loading.map((item) => <DownloadRow key={item.id} item={item} />)}</ul>
          : first && family ? <><p>{l(`按你的电脑推荐 ${family.name}：`, `For your computer: ${family.name}. `)}{pick(family.summary)}</p><p className="xn-cu-hint">{[fitSentence(first, models!.machine, l), scoreWords(first, l), family.licence.name].join(" · ")}</p><div className="xn-cu-row"><Button kind={on ? "main" : "plain"} disabled={!status.installation && !on} onClick={() => getModels({ files: first.missing })}>{l(`看清楚再下载（${gigabytes(first.missingBytes)}）`, `Look, then download (${gigabytes(first.missingBytes)})`)}</Button>{quick && <Button disabled={!status.installation && !on} onClick={() => getModels({ files: quick.missing })}>{l(`先用小一点的 ${named(quick)}（${gigabytes(quick.missingBytes)}）`, `Start smaller with ${named(quick)} (${gigabytes(quick.missingBytes)})`)}</Button>}<Button kind="quiet" onClick={() => showModels("t2i")}>{l(`比较全部 ${pictures.length} 个`, `Compare all ${pictures.length}`)}</Button></div>{status.machine.cpuOnly && <Notice tone="warn">{l("这台电脑没有找到能用来画图的显卡。只用处理器也能画，但一张图可能要十几分钟甚至更久，视频基本做不了。", "No graphics card suited to drawing was found. The processor alone can do it, but one picture may take a quarter of an hour or longer, and video is out of reach.")}</Notice>}</> : <p className="xn-cu-hint">{l("正在看哪一个适合这台电脑…", "Checking what suits this computer…")}</p>}
      </Step>
      <Step number={3} title={l("文本模型（想的人）", "A text model (the one who thinks)")} state={status.canThink ? "done" : "now"}><TextModelPicker /></Step>
    </ol>
    {on && ready && <div className="xn-cu-checklist__done"><p>{l("都齐了。套一个示例试试：", "All here. Try an example:")}</p><div className="xn-cu-row">{EXAMPLES.slice(0, 3).map((row) => <Button key={row.id} icon={<ArrowRight size={13} aria-hidden="true" />} onClick={() => { applyExample(row, locale); close(); }}>{pick(row.title)}</Button>)}</div></div>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {getting && <Dialog wide title={l("ComfyUI 从哪里来", "Where ComfyUI comes from")} onClose={() => setGetting(false)}><GetEngine /></Dialog>}
  </section>;
}
