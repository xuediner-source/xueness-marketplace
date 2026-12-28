/**
 * The place to make something. With room it is one canvas without edges: the workflow lies on it as it draws, and the
 * form floats over it and folds into a button. Without, the canvas is a window above the form, and on a phone a list.
 */
import { useEffect, useRef, useState } from "react";
import { Download, PanelLeftClose, PanelLeftOpen, Play, Sparkles, Square } from "lucide-react";
import { useWidth } from "../../_shared/frontend/physics";
import { api } from "./api";
import { Board, type Room } from "./Board";
import { Checklist } from "./Checklist";
import { Composer } from "./Composer";
import { useDraw } from "./drawing";
import { engineWords } from "./EngineView";
import { useTr } from "./i18n";
import { clears, currentMemory, fold, remember, useMemory, useStudio } from "./studio";
import { useThinking } from "./thoughts";
import { Button, IconButton, Notice, useAction, useSize } from "./ui";

const EDGE = 12;
/** The one button of the form, for when the form is folded away. */
function DrawNow() {
  const { l } = useTr(), { think, act, go, able, blocked, smart, name, say } = useDraw();
  return think.busy ? <Button icon={<Square size={12} aria-hidden="true" />} onClick={think.stop}>{l("停下", "Stop")}</Button>
    : <Button kind="main" disabled={!able} busy={act.busy === "draw"} title={act.error ?? say} icon={blocked ? <Download size={14} aria-hidden="true" /> : smart ? <Sparkles size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />} onClick={go}>{name}</Button>;
}

export function CreateView() {
  const { l, pick, locale } = useTr(), { status, models, accept } = useStudio(), { folded, request, board, shown } = useMemory(), act = useAction(), think = useThinking(status, "plan"), { engine, settings } = status, root = useRef<HTMLDivElement>(null), width = useWidth(root), first = useRef(true);
  const room: Room = !width || width >= 1020 ? "page" : width >= 640 ? "block" : "list", away = room === "page" && folded.includes("form"), [panel, setPanel] = useState<HTMLElement | null>(null), [pill, setPill] = useState<HTMLElement | null>(null), form = useSize(panel), button = useSize(pill), left = room !== "page" ? 0 : away ? EDGE : form.width + 2 * EDGE;
  const pictures = models?.recipes.some((row) => row.ready), begin = !settings.welcomed && (engine.state !== "running" || !pictures || !status.canThink || status.total === 0);
  // Whoever folds the form or opens it goes on where it went.
  useEffect(() => { if (!first.current) (away ? pill?.querySelector("button") : panel?.querySelector<HTMLElement>("textarea, button"))?.focus(); first.current = false; }, [away]); // eslint-disable-line react-hooks/exhaustive-deps -- only folding moves the focus
  // Where the canvas stands below the form, it comes into sight as soon as there is something to follow on it.
  const follow = think.busy ? "plan" : board === "run" ? shown ?? "newest" : "", before = useRef("newest");
  useEffect(() => {
    const same = before.current === follow; before.current = follow;
    if (!follow || same) return undefined;
    const frame = requestAnimationFrame(() => { const box = root.current; if (box && box.clientWidth < 1020) box.querySelector(".xn-cu-board")?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
    return () => cancelAnimationFrame(frame);
  }, [follow]);
  /** The same question once more; what is there stays until a new plan comes. */
  const again = (): void => {
    const { request: words, task, recipe, params, runs, workflow } = currentMemory();
    remember({ plan: null, planned: null, board: "draft", stage: null });
    void think.start("plan", words.trim().slice(0, 80), { request: words, task: workflow?.task ?? task, recipe, params, runs, language: locale, ...(workflow ? { graph: workflow.graph, workflow: workflow.title, keepSeed: workflow.keepSeed, kept: workflow.hand ?? [], clear: clears(workflow, workflow.flow) } : {}) });
  };
  const notes = <>
    {!begin && engine.state !== "running" && <Notice tone={engine.problem ? "error" : "info"} action={status.installation?.startable && engine.state !== "starting" ? <Button kind="main" icon={<Play size={14} aria-hidden="true" />} busy={act.busy === "start"} onClick={() => { void act.run("start", async () => accept(await api.engine("start"))); }}>{l("启动", "Start")}</Button> : <Button onClick={() => remember({ view: "engine" })}>{l("去看看", "Take a look")}</Button>}>{engine.problem ? pick(engine.problem.text) : engineWords(status, l)}</Notice>}
    {engine.state === "running" && !engine.connected && <Notice tone="warn">{l("和 ComfyUI 的实时连接断了，正在自动重连。已经排队的不会丢。", "The live connection to ComfyUI broke and is being restored. Queued work is not lost.")}</Notice>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </>;
  return <div ref={root} className="xn-cu-create" data-room={room}>
    <div ref={setPanel} className="xn-cu-form" data-folded={away || undefined} inert={away}>
      {room === "page" && <header className="xn-cu-form__bar"><strong>{l("想画什么", "What to make")}</strong><IconButton label={l("收成按钮，把地方让给画布", "Fold into a button and leave the room to the canvas")} aria-expanded onClick={() => fold("form", true)}><PanelLeftClose size={16} aria-hidden="true" /></IconButton></header>}
      <Composer />
    </div>
    {begin && <div className="xn-cu-create__begin" style={room === "page" ? { left } : undefined}><Checklist /></div>}
    <Board room={room} left={left} head={away ? button.width + 2 * EDGE : left} notes={notes} dim={begin} onAgain={again} onSay={() => { if (away) fold("form", false); else root.current?.querySelector<HTMLElement>(".xn-cu-prompt")?.focus(); }} />
    {away && <div ref={setPill} className="xn-cu-pill"><button type="button" aria-expanded={false} title={l("展开输入栏", "Open the form")} onClick={() => fold("form", false)}><PanelLeftOpen size={16} aria-hidden="true" /><span>{request.trim() || l("说说想画什么", "Say what you want")}</span></button><DrawNow /></div>}
  </div>;
}
