/** The studio's frame: seven views, the engine's state at a glance, and the dialogs they share. */
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { BookOpen, Boxes, Cpu, Images, LogOut, Paintbrush, Waves, Workflow } from "lucide-react";
import { EmptyState } from "@xueness/host";
import type { ModelHint } from "./api";
import { useFilled } from "./bench";
import { CreateView } from "./CreateView";
import { GetModels, PackDialog, TemplatesDialog } from "./Dialogs";
import { EngineView, engineWords } from "./EngineView";
import { FlowsView } from "./FlowsView";
import { gigabytes, useTr } from "./i18n";
import { LearnView } from "./LearnView";
import { LorasView } from "./LorasView";
import { ModelsView } from "./ModelsView";
import { useResults } from "./results";
import { ReverseDialog } from "./ReverseDialog";
import { remember, showTraining, StudioProvider, useFormFlow, useMemory, useModels, useStatus, type Studio, type View } from "./studio";
import { thoughtIn } from "./thoughts";
import { Button } from "./ui";
import { WorksView } from "./WorksView";
import "./comfyui.css";
import "./views.css";
import "./models.css";
import "./loras.css";
import "./community.css";
import "./train.css";

export interface ComfyuiStudioProps { embedded?: boolean; onOpenModels?: () => void; onOpenStudio?: () => void; onAskInChat?: (text: string) => void; onExit?: () => void }

export function ComfyuiStudio({ embedded = false, onOpenModels, onOpenStudio, onAskInChat, onExit }: ComfyuiStudioProps) {
  const { l } = useTr(), { status, error, accept } = useStatus(), models = useModels(status), { view, reversing } = useMemory(), formFlow = useFormFlow(embedded ? null : status, models.models), [getting, setGetting] = useState<{ files: string[]; hints: ModelHint[] } | null>(null), [packs, setPacks] = useState<string[] | null>(null), [templates, setTemplates] = useState(false);
  const studio = useMemo<Studio | null>(() => status ? {
    status, models: models.models, modelsError: models.error, formFlow, reloadModels: models.reload, accept, getModels: ({ files = [], hints = [] }) => setGetting({ files, hints }), findPacks: setPacks, browseTemplates: () => setTemplates(true),
    ...(onOpenModels ? { openModels: onOpenModels } : {}), ...(onAskInChat ? { askInChat: onAskInChat } : {}),
  } : null, [status, models.models, models.error, models.reload, formFlow, accept, onOpenModels, onAskInChat]);
  useFilled(embedded ? null : status);
  useResults(embedded ? null : status, formFlow, models.models);
  useEffect(() => { document.querySelector(".xn-cu-main")?.scrollTo?.({ top: 0 }); }, [view]);
  // The studio fills the window, so the way out is there before anything has loaded.
  const exit = onExit && <Button kind="quiet" className="xn-cu-exit" icon={<LogOut size={14} aria-hidden="true" />} onClick={onExit}>{l("离开画室", "Leave the studio")}</Button>;
  if (!status || !studio) return <div className="xn-cu" data-embedded={embedded || undefined}>{exit && <header className="xn-cu-top"><h2 className="xn-cu-brand">{l("画室", "Studio")}</h2>{exit}</header>}{error ? <EmptyState tone="error" title={l("画室没有回应", "The studio does not answer")} hint={error} /> : <p className="xn-cu-hint" role="status">{l("正在打开画室…", "Opening the studio…")}</p>}</div>;

  // In the settings only the setting up is shown; making things has its own page.
  if (embedded) return <StudioProvider value={studio}><div className="xn-cu" data-embedded>
    <div className="xn-cu-embedded"><p>{l("画图和做视频在画室里进行。这里管 ComfyUI、文本模型和模型文件。", "Pictures and videos are made in the studio. This page looks after ComfyUI, the text model and the model files.")}</p>{onOpenStudio && <Button kind="main" icon={<Paintbrush size={14} aria-hidden="true" />} onClick={onOpenStudio}>{l("打开画室", "Open the studio")}</Button>}</div>
    <EngineView /><h3 className="xn-cu-embedded__models">{l("模型文件", "Model files")}</h3><ModelsView />
    {getting && <GetModels {...getting} onClose={() => setGetting(null)} />}
  </div></StudioProvider>;

  const views: readonly { id: View; name: string; icon: React.ReactNode; news?: number }[] = [
    { id: "create", name: l("创作", "Create"), icon: <Paintbrush size={15} aria-hidden="true" /> }, { id: "works", name: l("仓库", "Gallery"), icon: <Images size={15} aria-hidden="true" /> }, { id: "flows", name: l("工作流", "Workflows"), icon: <Workflow size={15} aria-hidden="true" /> },
    { id: "models", name: l("模型", "Models"), icon: <Boxes size={15} aria-hidden="true" />, news: status.downloads.filter((row) => ["waiting", "running", "checking"].includes(row.state)).length }, { id: "loras", name: "LoRA", icon: <Waves size={15} aria-hidden="true" /> }, { id: "learn", name: l("教程", "Learn"), icon: <BookOpen size={15} aria-hidden="true" /> }, { id: "engine", name: l("引擎", "Engine"), icon: <Cpu size={15} aria-hidden="true" /> },
  ];
  const move = (event: KeyboardEvent<HTMLElement>): void => { const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0; if (!step) return; event.preventDefault(); const next = views[(views.findIndex((row) => row.id === view) + step + views.length) % views.length]!; remember({ view: next.id }); event.currentTarget.querySelector<HTMLElement>(`#xn-cu-tab-${next.id}`)?.focus(); };
  const thinking = view !== "create" && thoughtIn(status, "plan")?.state === "running", planned = view !== "create" && thoughtIn(status, "plan")?.state === "done" && thoughtIn(status, "plan")?.open, waiting = status.jobs.filter((job) => ["waiting", "queued", "running"].includes(job.state)).length, device = status.engine.device;
  return <StudioProvider value={studio}><div className="xn-cu">
    <header className="xn-cu-top">
      <h2 className="xn-cu-brand">{l("画室", "Studio")}</h2>
      <div role="tablist" aria-label={l("画室", "Studio")} className="xn-cu-tabs" onKeyDown={move}>{views.map((row) => <button key={row.id} id={`xn-cu-tab-${row.id}`} type="button" role="tab" aria-selected={row.id === view} aria-controls="xn-cu-view" tabIndex={row.id === view ? 0 : -1} onClick={() => remember({ view: row.id, ...(row.id === "learn" && view === "learn" ? { lesson: null } : {}) })}>{row.icon}<span>{row.name}</span>{!!row.news && <b aria-label={l(`${row.news} 个下载进行中`, `${row.news} downloads in progress`)}>{row.news}</b>}</button>)}</div>
      <button type="button" className="xn-cu-lamp" data-state={status.engine.state} title={engineWords(status, l)} onClick={() => remember({ view: "engine" })}><i aria-hidden="true" /><span>{status.engine.state === "running" ? device ? l(`显存空 ${gigabytes(device.vramFree)}`, `${gigabytes(device.vramFree)} free`) : "ComfyUI" : status.engine.state === "starting" ? l("启动中", "Starting") : l("未启动", "Not running")}</span>{waiting > 0 && <b>{l(`${waiting} 个任务`, `${waiting} queued`)}</b>}</button>
      {exit}
    </header>
    {error && <p className="xn-cu-stale" role="status">{l("和 Xueness 后台的连接断了，正在重连…", "The connection to Xueness broke; reconnecting…")}</p>}
    {(thinking || planned) && <p className="xn-cu-now" role="status"><span>{thinking ? l("文本模型还在构思，做别的不影响它", "The text model is still planning; doing something else does not disturb it") : l("构思好了，在创作页等你看", "The plan is ready and waits on the Create page")}</span><Button kind="quiet" onClick={() => remember({ view: "create" })}>{l("去看看", "Have a look")}</Button></p>}
    {status.training && view !== "loras" && <p className="xn-cu-now" role="status"><span>{status.training.held ? l(`「${status.training.name || "LoRA"}」在 ai-toolkit 里等你开始`, `"${status.training.name || "LoRA"}" waits in ai-toolkit for you to start it`) : l(`正在练「${status.training.name || "LoRA"}」${status.training.step ? ` ${Math.round(status.training.step / status.training.steps * 100)}%` : ""}，画图会变慢或者要排队`, `Training "${status.training.name || "LoRA"}"${status.training.step ? `, ${Math.round(status.training.step / status.training.steps * 100)}%` : ""}; pictures are slow or wait meanwhile`)}</span><Button kind="quiet" onClick={() => showTraining(status.training!.id)}>{l("去看看", "Have a look")}</Button></p>}
    <main id="xn-cu-view" className="xn-cu-main" role="tabpanel" aria-labelledby={`xn-cu-tab-${view}`} data-view={view}>{view === "create" ? <CreateView /> : view === "works" ? <WorksView /> : view === "flows" ? <FlowsView /> : view === "models" ? <ModelsView /> : view === "loras" ? <LorasView /> : view === "learn" ? <LearnView /> : <EngineView />}</main>
    {getting && <GetModels {...getting} onClose={(started) => { setGetting(null); if (started && view !== "create") remember({ view: "models" }); }} />}
    {packs && <PackDialog nodes={packs} onClose={() => setPacks(null)} />}
    {templates && <TemplatesDialog onClose={() => setTemplates(false)} />}
    {reversing?.open && <ReverseDialog state={reversing} />}
  </div></StudioProvider>;
}
