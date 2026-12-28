/**
 * The studio's own view of a workflow: one worldline from the words to the result, with the picture of every sampling
 * standing on it. The same canvas shows a run while it is drawn, how it went afterwards, and what is drawn next. Settings,
 * LoRAs and the small steps in between only show for the picture somebody opens.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { api, type Job, type Part, type Status } from "./api";
import { openWorkflow, useBench, wordsIn, type Bench } from "./bench";
import { changedIn, focusOf, isActive, lorasOf, pieceOf, placeBehind, shotOf, stateOf, stationsOf, stationState, type Shot, type State, type Station } from "./stations";
import { BoardHead, useFlowName } from "./BoardHead";
import type { FlowView, Stage } from "./flowApi";
import { stageTitle } from "./flowWords";
import { AskChange, Differences, MoreFlows } from "./FlowTools";
import { duration, useTr } from "./i18n";
import { Exhibit, type Electron } from "./Exhibit";
import { loraName, useLoraRecords } from "./LoraRack";
import { NodeBench } from "./NodeBench";
import { PlanCard } from "./PlanCard";
import { ProblemList } from "./Problems";
import { ResultDock, StageRecord } from "./Records";
import { Scene, type Walk } from "./Scene";
import { Space } from "./Space";
import { AddDialog, KeepDialog, LoraDialog, SwapDialog } from "./StageDialogs";
import { Field, StageDesk } from "./StageDesk";
import { clears, currentMemory, remember, useMemory, useRecipe, useStudio } from "./studio";
import { restores, startOf, stationTitle, stepWord } from "./stationWords";
import { SuggestStrip } from "./Suggestions";
import { GROUND, HEIGHT, lay } from "./terrain";
import { ThoughtPanel } from "./ThoughtPanel";
import { useThinking } from "./thoughts";
import { Dialog, IconButton, Notice, useAction, useSize } from "./ui";
import { Words } from "./WordsPlate";
import "./board.css";
import "./dock.css";

/** The stages of a job never change, so they are asked for once. */
const flows = new Map<string, FlowView | null>();
/** The jobs that are one run, the first one first, each with its stages. */
export function useRun(status: Status, piece: Job | null): Part[] {
  const mates = piece?.chain ? status.jobs.filter((job) => job.chain?.id === piece.chain!.id).sort((a, b) => a.chain!.at - b.chain!.at) : piece ? [piece] : [], [, redraw] = useState(0), [older, setOlder] = useState<Part[]>([]), lacking = mates.filter((job) => !flows.has(job.id)).map((job) => job.id), key = lacking.join();
  // The other half of a relay may be too old for the state that is sent all the time.
  const short = piece?.chain && mates.length < piece.chain.at ? piece.id : "";
  useEffect(() => {
    if (!key && !short) return;
    const abort = new AbortController(), id = short || lacking[0]!;
    api.job(id, abort.signal).then(({ run }) => { if (abort.signal.aborted) return; for (const part of run) flows.set(part.job.id, part.flow); if (short) setOlder(run); redraw((tick) => tick + 1); }, () => { if (!abort.signal.aborted) { flows.set(id, null); redraw((tick) => tick + 1); } });
    return () => abort.abort();
  }, [key, short]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` stands for `lacking`
  return [...(short && older.some((part) => part.job.id === piece!.id) ? older.filter((part) => !mates.some((job) => job.id === part.job.id)) : []), ...mates.map((job) => ({ job, flow: flows.get(job.id) ?? null }))];
}

/** `page`: the canvas fills everything and panels float over it; `block`: it is a window in the page; `list`: no canvas, for a phone. */
export type Room = "page" | "block" | "list";
const NONE: readonly Part[] = [], EDGE = 12;

/** What belongs to the open station, over the lower edge of the canvas; it folds into a button of its own. */
function Sheet({ title, open, slim, left, onFold, onSize, children }: { title: string; open: boolean; /** Only a row of buttons. */ slim: boolean; left: number; onFold(away: boolean): void; onSize(element: HTMLElement | null): void; children: ReactNode }) {
  const { l } = useTr();
  return open ? <div ref={onSize} className="xn-cu-sheet" data-slim={slim || undefined} style={{ left: left + EDGE }}><IconButton className="xn-cu-sheet__fold" label={l("收起来，多看画布", "Put it away and see more of the canvas")} aria-expanded onClick={() => onFold(true)}><ChevronDown size={16} aria-hidden="true" /></IconButton>{children}</div>
    : <button type="button" className="xn-cu-sheetpill" style={{ left: left + EDGE }} aria-expanded={false} onClick={() => onFold(false)}><ChevronUp size={15} aria-hidden="true" /><span>{title}</span></button>;
}
/** Behind the last decoding of a clip the next thing works on the clip as a whole. */
const endsInVideo = (bench: Bench, stage: Stage): boolean => { const { graph } = bench, stages = bench.flow?.stages ?? [], save = stages.findLast((row) => row.kind === "save"); return !!graph && !!save && /^SaveVideo/u.test(graph[save.id]?.class_type ?? "") && !stages.slice(stages.findIndex((row) => row.id === stage.id) + 1).some((row) => row.kind === "sample"); };
/** The same samplings with the same models: what is set for one can be read into the other. */
const alike = (a: readonly Station[], b: readonly Station[]): boolean => { const models = (rows: readonly Station[]): string => rows.filter((row) => row.kind === "sample").map((row) => row.stage?.models[0]?.file ?? "").join(); return models(a) === models(b); };

export function Board({ room, left, head, notes, dim, onAgain, onSay }: { room: Room; /** What the form covers of the canvas, in pixels, and where the line above it begins. */ left: number; head: number; notes: ReactNode; /** Something in front of it wants all the attention. */ dim: boolean; /** Has the text model think once more. */ onAgain(): void; /** Goes to where the words are typed. */ onSay(): void }) {
  const { l, pick, locale } = useTr(), { status } = useStudio(), memory = useMemory(), bench = useBench(), { recipe, task } = useRecipe(), { records } = useLoraRecords(), think = useThinking(status, "plan"), act = useAction(), { name } = useFlowName(bench), { plan, workflow } = memory;
  const [index, setIndex] = useState(0), [large, setLarge] = useState<Shot | null>(null), [asking, setAsking] = useState<{ what: "swap" | "add" | "lora"; stage: Stage } | null>(null), [keeping, setKeeping] = useState(false), [away, setAway] = useState<string | null>(null), [over, setOver] = useState<HTMLElement | null>(null), [sheet, setSheet] = useState<HTMLElement | null>(null), [look, setLook] = useState<{ key: string; way: number } | null>(null), [ratios, setRatios] = useState<Record<string, number>>({}), above = useSize(over), below = useSize(sheet), page = room === "page";
  const piece = pieceOf(status.jobs, memory.shown), parts = useRun(status, piece), relay = status.relays.find((row) => row.id === piece?.chain?.id) ?? null, redo = useThinking(status, "redo"), thinking = think.busy, draft = memory.board === "draft" || !piece, last = parts.at(-1)?.job ?? null;
  useEffect(() => { setIndex(0); setRatios({}); }, [last?.id, draft]);
  // Words that are being written are worth more than a picture that is done; one that is being drawn stays.
  useEffect(() => { if (thinking && !(piece && isActive(piece))) remember({ board: "draft", stage: null }); }, [thinking]); // eslint-disable-line react-hooks/exhaustive-deps -- only the beginning counts

  const { textModel } = status.settings, writerNow = status.textModels.find((row) => row.providerId === textModel?.providerId && row.model === textModel?.model)?.name ?? textModel?.model ?? "";

  // -- what stands on the canvas ---------------------------------------------------------------------------------
  const ran = useMemo(() => stationsOf([...parts.map((part) => part.flow), ...relay?.rest ?? []]), [parts.map((part) => `${part.job.id}${part.flow !== null}`).join(), relay?.id, relay?.rest.length]); // eslint-disable-line react-hooks/exhaustive-deps -- the stages of a job do not change
  const clear = clears(workflow, bench.flow), coming = useMemo(() => stationsOf([bench.flow], clear), [bench.flow, clear]), stations = draft ? coming : ran, shownParts = draft ? NONE : parts, states = stations.map((station): State => draft ? station.kind === "words" ? thinking ? "running" : plan ? "done" : "idle" : station.kind === "source" ? "done" : "idle" : stationState(station, parts, relay));
  const open = focusOf(stations, states, memory.stage, { draft, words: draft && (thinking || !!plan) }), small = open && memory.stage && memory.stage !== open.key && memory.stage !== open.stage?.id ? [...open.link, ...open.tail].find((stage) => stage.id === memory.stage) ?? null : null;
  const words = draft ? plan && bench.graph && bench.flow ? wordsIn(bench.graph, bench.flow.places.prompt) || plan.params.prompt : memory.request : parts[0]?.job.params?.prompt || parts[0]?.flow?.stages.flatMap((stage) => stage.settings).find((row) => row.key === "prompt")?.value || parts[0]?.job.request || "", negative = draft ? plan?.params.negative ?? "" : parts[0]?.flow?.stages.flatMap((stage) => stage.settings).find((row) => row.key === "negative")?.value ?? "";
  const looking = !draft && redo.busy, thought = looking ? redo.thought : draft ? think.thought : status.thoughts.find((row) => row.id === parts[0]?.job.wrote?.thought) ?? null, lit = parts.length > 0 && !isActive(last!) && alike(coming, ran);
  const electrons = (station: Station): Electron[] => { const flow = draft ? bench.flow : shownParts[station.part]?.flow; return station.stage ? lorasOf(station.stage).map((row) => ({ name: loraName(row.file, records), strength: Number(flow?.stages.flatMap((stage) => stage.settings).find((item) => item.key === "strength" && item.node === row.node)?.value ?? 1) })) : []; };
  const twin = (station: Station): Station | undefined => ran.find((row) => row.key === station.key);

  // -- changing what is drawn next --------------------------------------------------------------------------------
  const apply = (key: string, work: (signal: AbortSignal) => Promise<void>): void => { void act.run(key, async (signal) => { await work(signal); if (!signal.aborted) setAsking(null); }); }, busy = act.busy !== null, error = act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>, leave = (): void => { act.stop(); act.clear(); setAsking(null); };
  const bad = new Set(draft ? bench.problems.flatMap((row) => row.nodeId ?? []) : []), samples = (bench.flow?.stages ?? []).filter((stage) => stage.kind === "sample");
  /** From a run to where the same stage can be changed: the workflow in force if it is the same one, otherwise that of the run. */
  const edit = (key: string, stage: Stage, part: number): void => {
    if (alike(coming, ran)) { remember({ board: "draft", stage: key }); return; }
    void act.run("open", async () => { const { job } = await api.job(parts[part]!.job.id), seen = await api.preview({ graph: job.graph }); openWorkflow(seen, { title: job.title, task: job.task, origin: { kind: "job", id: job.id, title: { zh: job.title, en: job.title } }, keepSeed: true, clear: !!job.chain }); remember({ stage: key }); });
  };

  /** The small steps of the open station, one after the other, with the time each took. */
  const chosen = memory.stage !== null ? open : null, minor = chosen && chosen.kind !== "words" ? [...chosen.link, ...(chosen.kind === "sample" && chosen.stage ? [chosen.stage] : []), ...chosen.tail] : [];
  const trail = minor.length > 1 ? <nav className="xn-cu-trail" aria-label={l("这一段的小步骤", "Its small steps")}>{minor.map((stage) => { const main = stage === chosen!.stage, spent = shownParts.find((part) => part.flow?.stages.includes(stage))?.job.spent?.[stage.id]; return <button key={stage.id + stage.kind} type="button" aria-current={(main ? !small : small === stage) || undefined} data-bad={stage.nodes.some((node) => bad.has(node)) || undefined} title={stageTitle(stage, l)} onClick={() => remember({ stage: main ? chosen!.key : stage.id })}>{stepWord(stage.kind, l)}{spent !== undefined && spent > 999 && <em>{duration(spent)}</em>}</button>; })}</nav> : null;

  const desk = open && (small ?? (open.kind === "sample" || open.kind === "source" ? open.stage : null)), deskTitle = small ? stageTitle(small, l) : open ? stationTitle(open, stations, l) : "", mates = last?.set ? status.jobs.filter((job) => job.set === last.set && !status.jobs.some((other) => other.chain && other.chain.id === job.chain?.id && other.chain.at > job.chain.at)).sort((a, b) => a.createdAt - b.createdAt) : [];
  const record = open && desk && !draft ? <StageRecord key={desk.id} stage={desk} title={deskTitle} trail={trail} part={parts.find((part) => part.flow?.stages.some((stage) => stage.id === desk.id && stage.kind === desk.kind) && part === (parts[open.part] ?? part)) ?? parts[open.part]} state={small ? stateOf(small, parts[open.part]) : states[stations.indexOf(open)]!} shot={small ? null : shotOf(open, parts)} onEdit={() => edit(small ? small.id : open.key, desk, open.part)} /> : null;
  const dock = !open ? null : draft
    ? open.kind === "words" && !small ? plan && !thinking ? <PlanCard key={memory.planned ?? plan.title} plan={plan} thought={status.thoughts.find((row) => row.id === memory.planned) ?? null} onAgain={onAgain} />
        : <section className="xn-cu-dock" aria-label={l("文本模型", "Text model")}><header><div><h3>{l("文本模型", "Text model")}{writerNow && <em>{writerNow}</em>}</h3><p>{thinking ? l("可以去别的页面，它会接着想，回来就看得到。", "You can go to another page; it goes on, and the result is here when you come back.") : status.canThink ? l("先由文本模型把你的话写成模型看得懂的提示词，再交给后面的模型画。也可以跳过它，照原文画。", "A text model first turns your words into a prompt the drawing model understands. It can also be skipped.") : l("你写的话会原样交给后面的模型。", "Your words go to the drawing model as they are.")}</p></div></header>
          {!thinking && <div className="xn-cu-stagefields">{(bench.flow?.stages ?? []).filter((stage) => stage.kind === "text").flatMap((stage) => stage.settings.map((setting) => <Field key={`${setting.node}.${setting.input}`} setting={setting} stage={stage} bench={bench} />))}</div>}
          {!thinking && thought && (thought.open || thought.state === "done") && <ThoughtPanel key={thought.id} thought={thought} compact />}</section>
      : desk ? <StageDesk key={desk.id} stage={desk} title={deskTitle} trail={trail} bench={bench} busy={busy} changed={small || !lit ? [] : changedIn(desk, twin(open)?.stage ?? null)} {...(!small && placeBehind(stations, open) ? { onAdd: () => setAsking({ what: "add", stage: placeBehind(stations, open)! }) } : {})} onSwap={() => setAsking({ what: "swap", stage: desk })} onLora={() => setAsking({ what: "lora", stage: desk })} onRemove={() => apply("remove", (signal) => bench.change({ op: "remove", stage: desk.id }, signal))} onDrop={(node) => apply("unlora", (signal) => bench.change({ op: "unlora", node }, signal))} /> : null
    : !parts[open.part] && !small ? <section className="xn-cu-dock" aria-label={deskTitle}><header><div>{trail}<h3>{deskTitle}{open.stage?.name && <em>{open.stage.name}</em>}</h3><p>{relay?.state === "failed" ? l("前面的图已经留下来了，点开那一段可以拿去用。", "The pictures before it are kept; open their stage to use them.") : l("前面画好以后会先清空显存，再请它上场，所以显存小的电脑也放得下几个大模型。", "Once the one before is done the memory is cleared before this model comes on, so several large models fit on a small card.")}</p></div></header></section>
    : !small && last && !isActive(last) && (!chosen || open.ends) ? <>{chosen && (desk ? record : trail)}<ResultDock job={last} parts={parts} index={index} onIndex={setIndex} mates={mates} brief={!!chosen && !!desk} /></>
    : open.kind === "words" && !small ? <section className="xn-cu-dock" aria-label={l("提示词", "Prompt")}><header><div><h3>{parts[0]?.job.wrote ? l(`提示词由 ${parts[0].job.wrote.model} 写`, `Words by ${parts[0].job.wrote.model}`) : l("照你写的画", "Drawn as you wrote it")}</h3>{parts[0]?.job.request && parts[0].job.request !== words && <p>{l("你说的：", "You asked: ")}{parts[0].job.request}</p>}</div></header>{thought && <ThoughtPanel key={thought.id} thought={thought} compact />}</section>
    : record;

  const nodes = draft && memory.bench === "nodes" && !!bench.flow;
  // The sheet comes by itself with a plan and with a result; for everything else somebody opens a station.
  const wanted = memory.stage !== null || !!plan || !draft && !!last && !isActive(last), about = (stage: string | null): string => [draft, stage, plan?.title, last?.id, last?.state].join("|"), shown = !!dock && !nodes && wanted && away !== about(memory.stage);

  // -- the line and what stands on it --------------------------------------------------------------------------------
  const sized = (draft ? [bench.flow] : parts.map((part) => part.flow)).flatMap((flow) => flow?.stages ?? []).findLast((stage) => stage.size)?.size, shape = sized ? sized.width / sized.height : 1, card = room !== "list";
  const ratioOf = (station: Station): number => ratios[station.key] ?? (station.stage?.size ? station.stage.size.width / station.stage.size.height : shape);
  const { spots, width } = lay(stations.map((station, at) => ({ key: station.key, kind: station.kind, from: station.kind === "sample" ? startOf(station) : 0, to: station.stage?.noise?.to ?? 0, ratio: ratioOf(station), last: at === stations.length - 1, back: station.kind === "sample" && !restores(station) && startOf(station) < 0.995 ? startOf(station) : null })));
  const walks = new Map(stations.map((station, at): [string, Walk] => { const state = states[at]!, job = shownParts[station.part]?.job, now = job?.progress, row = station.stage?.pass ? job?.course?.[station.stage.pass - 1] : undefined; return [station.key, { state, way: state === "running" && station.kind === "sample" ? now?.stage === station.stage?.id && now ? now.max > 0 ? Math.min(1, now.value / now.max) : 0 : 1 : state === "failed" && station.kind === "sample" ? row?.steps ? (row.frames.at(-1) ?? 0) / row.steps : 0 : null, along: state === "running" || state === "failed" ? 0.5 : 1 }]; }));
  const grows = draft && !plan && !thinking && stations.length ? placeBehind(stations, stations.at(-1)!) : null, lull = draft ? null : stations.find((station) => station.link.some((stage) => stateOf(stage, shownParts[station.part]) === "running"))?.key ?? (relay?.state === "running" && parts.length < 2 && parts[0]?.job.state === "done" ? stations.at(-1)?.key ?? null : null);
  const opens = (station: Station) => () => { if (memory.stage !== station.key) remember({ stage: station.key }); else setAway(shown ? about(station.key) : null); };
  const pieces = stations.map((station, at) => {
    if (station.kind === "words") return <Words key={station.key} title={(draft ? status.canThink : parts[0]?.job.wrote) ? stationTitle(station, stations, l) : l("你的话", "Your words")} thought={thought} live={draft ? thinking : looking} did={draft ? plan?.decided ?? [] : parts[0]?.job.wrote?.did ?? []} round={draft ? null : last?.round ?? null} asked={draft ? memory.request : parts[0]?.job.request || String(words)} wrote={draft ? plan ? String(words) : "" : parts[0]?.job.wrote || String(words) !== parts[0]?.job.request ? String(words) : ""} negative={String(negative)} writer={draft ? status.canThink ? writerNow : "" : parts[0]?.job.wrote?.model ?? ""} note={draft ? plan ? l("写好了", "Written") : status.canThink ? l("写提示词，定参数，挑 LoRA", "Writes the prompt, sets it up, picks LoRAs") : l("照你写的画", "Drawn as you write it") : parts[0]?.job.wrote ? duration(parts[0].job.wrote.ms) : parts.length ? l("照你写的画", "Drawn as you wrote it") : ""} open={chosen === station} card={card} onOpen={opens(station)} {...(draft && !thinking ? { onSay } : {})} />;
    const own = draft && lit ? twin(station) : undefined, shot = station.kind === "source" ? shotOf(station, NONE) : draft ? own ? shotOf(own, parts) : null : shotOf(station, parts, station.ends ? index : 0);
    return <Exhibit key={station.key} station={station} stations={stations} parts={shownParts} state={states[at]!} open={chosen === station} spot={card ? spots[at]! : null} ratio={ratioOf(station)} shot={shot} old={draft && !!own && station.kind !== "source"} changed={draft && lit ? changedIn(station.stage, own?.stage ?? null) : []} loras={electrons(station)} onOpen={opens(station)} onLarge={setLarge} onLook={(way) => setLook(way === null ? null : { key: station.key, way })} onRatio={(ratio) => setRatios((now) => Math.abs((now[station.key] ?? 0) - ratio) < 0.01 ? now : { ...now, [station.key]: ratio })} />;
  });
  const several = stations.filter((station) => station.kind === "sample").length > 1, called = open && (several || open.kind !== "sample") ? stationTitle(open, stations, l) : l("这一步", "This step");
  /** What the sheet is called while it is folded. */
  const pill = draft ? l(`${called}的设置`, `Settings: ${called}`) : chosen || !last || isActive(last) ? l(`${called}怎么画的`, `How it is drawn: ${called}`) : l("再画，或者接着做", "Again, or go on with it");
  const more = <>
    {draft && !bench.checked && bench.flow && <p className="xn-cu-hint">{l("ComfyUI 还没运行，所以先不检查；启动以后会自动核对一遍。", "ComfyUI is not running, so nothing is checked yet; it will be once it runs.")}</p>}
    {draft && !plan && !thinking && <><Differences /><AskChange bench={bench} />{memory.bench === "stages" && <SuggestStrip task={bench.from === "own" && bench.task !== "custom" ? bench.task : task} />}<MoreFlows task={task} /></>}
  </>;
  return <section className="xn-cu-board" aria-label={l("工作流", "Workflow")} data-room={room} data-draft={draft || undefined} data-nodes={nodes || undefined} inert={dim} onKeyDown={(event) => { if (event.key === "Escape" && page && shown && !event.defaultPrevented) { event.stopPropagation(); setAway(about(memory.stage)); } }}>
    <div ref={setOver} className="xn-cu-board__over" style={page ? { left: head } : undefined}>
      <BoardHead draft={draft} both={!!piece} thinking={thinking} dark={page && nodes} parts={parts} bench={bench} onKeep={() => setKeeping(true)} />
      {notes}
      {draft && bench.from === "own" && workflow?.note && <Notice tone="ok" onClose={() => remember({ workflow: { ...workflow, note: "", diff: null }, board: "draft" })}>{workflow.note}</Notice>}
      {draft && !plan && <ProblemList problems={bench.problems.filter((row) => bench.from !== "form" || row.code !== "missing_model")} graph={bench.graph} hints={bench.download} slot="fix" />}
      {status.room.stayed.length > 0 && <Notice tone="warn">{l(`${status.room.stayed.join("、")} 还占着显存，它没有办法让出来。画不下或者特别慢的时候，先把它关掉。`, `${status.room.stayed.join(", ")} still holds video memory and has no way to let go. Close it when drawing fails or becomes very slow.`)}</Notice>}
      {!draft && relay?.state === "failed" && relay.problem && <Notice tone="error">{pick(relay.problem)}</Notice>}
      {!asking && error}
    </div>
    {nodes ? <div className="xn-cu-board__nodes"><NodeBench bench={bench} active={null} over={page ? { top: above.height + 2 * EDGE, right: EDGE, bottom: EDGE, left: left + EDGE } : null} /></div>
      : !stations.length ? <p className="xn-cu-hint xn-cu-board__wait" role="status">{l("正在排工作流…", "Laying out the workflow…")}</p>
      : room === "list" ? <ol className="xn-cu-list">{pieces}</ol>
      : <Space label={l("工作流画布", "The workflow on its canvas")} about={`${draft ? "draft" : piece?.id}`} focus={open?.key ?? null} closer={chosen !== null && !draft} own={page} insets={page ? { top: above.height + 2 * EDGE, right: EDGE, bottom: shown ? below.height + 2 * EDGE : 56, left: left + EDGE } : { top: EDGE, right: EDGE, bottom: 52, left: EDGE }} onEmpty={() => { remember({ stage: null }); setAway(about(null)); }}><div className="xn-cu-scene" data-chosen={chosen !== null || undefined} style={{ width, height: HEIGHT }}><Scene spots={spots} walks={walks} width={width} waiting={lull} look={chosen && look?.key === chosen.key ? look : null} open={!!grows} /><ol>{pieces}</ol>
        {grows && <IconButton className="xn-cu-grow" label={l("后面加一段", "Add a stage behind it")} disabled={busy} style={{ left: width - 26, top: GROUND - 17 }} onClick={() => setAsking({ what: "add", stage: grows })}><Plus size={17} aria-hidden="true" /></IconButton>}</div></Space>}
    {page ? dock && !nodes && <Sheet title={pill} slim={!draft && !chosen} open={shown} left={left} onSize={setSheet} onFold={(next) => { if (!next && !wanted) remember({ stage: open?.key ?? null }); setAway(next ? about(memory.stage) : null); }}>{dock}{more}</Sheet> : <>{!nodes && dock}{more}</>}

    {asking?.what === "swap" && <SwapDialog stage={asking.stage} busy={busy} error={error} onClose={leave} onPick={(id) => apply("swap", (signal) => bench.change({ op: "swap", stage: asking.stage.id, recipe: id }, signal))} />}
    {asking?.what === "add" && <AddDialog after={stageTitle(asking.stage, l, samples.length < 2)} video={endsInVideo(bench, asking.stage)} busy={busy} error={error} onClose={leave} onAdd={(next) => apply("add", (signal) => bench.change({ op: "add", after: endsInVideo(bench, asking.stage) ? bench.flow!.stages.findLast((stage) => stage.kind === "save")!.id : asking.stage.id, step: next }, signal))} />}
    {asking?.what === "lora" && <LoraDialog stage={asking.stage} busy={busy} error={error} onClose={leave} onPick={(file, strength) => apply("lora", (signal) => bench.change({ op: "lora", stage: asking.stage.id, name: file, strength }, signal))} />}
    {keeping && bench.graph && <KeepDialog graph={bench.graph} title={name || l("我的工作流", "My workflow")} task={bench.task} base={workflow?.base ?? null} saved={workflow?.saved ?? null} onClose={() => setKeeping(false)} onKept={(row) => { setKeeping(false); if (currentMemory().workflow) remember((now) => ({ workflow: now.workflow && { ...now.workflow, title: row.title, saved: row.id } })); }} />}
    {large && <Dialog wide title={last?.title || l("大图", "Large")} onClose={() => setLarge(null)}><div className="xn-cu-large"><img src={large.url} alt={last?.title ?? ""} data-full /></div></Dialog>}
    <span className="xn-cu-sr" role="status">{busy ? locale === "en" ? "Changing the workflow" : "正在改工作流" : ""}</span>
  </section>;
}
