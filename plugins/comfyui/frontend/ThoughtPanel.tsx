/** The text model at work: what it thinks and writes while it does, folded away once it is done and there to read afterwards. */
import { useEffect, useRef, useState } from "react";
import { History, Square } from "lucide-react";
import type { Thought, ThoughtKind } from "./api";
import { ago, duration, useTr, type Text } from "./i18n";
import { useStudio } from "./studio";
import { fieldsIn, thoughtApi, useWords, type Turn } from "./thoughts";
import { Button, Dialog, IconButton } from "./ui";
import "./thoughts.css";

const w = (zh: string, en: string): Text => ({ zh, en });
/** What the parts of an answer are called for a person; those without a name here are settings and stay out of sight. */
const FIELDS: Readonly<Record<string, Text>> = {
  title: w("标题", "Title"), prompt: w("提示词", "Prompt"), second: w("二采的提示词", "Prompt for the second sampling"), negative: w("不想要的", "Avoid"), recipe: w("选的模型", "Model chosen"), workflow: w("选的工作流", "Workflow chosen"), camera: w("镜头", "Camera"), motion: w("动作", "Motion"), extra: w("另外要加", "To be added"), seen: w("它看到的", "What it saw"),
  note: w("说明", "Note"), summary: w("改了什么", "What changed"), verdict: w("结论", "Verdict"), caption: w("说明文字", "Caption"),
};
const KINDS: Readonly<Record<ThoughtKind, Text>> = { plan: w("构思", "Plan"), edit: w("改工作流", "Workflow change"), repair: w("修工作流", "Workflow repair"), reverse: w("反推提示词", "Prompt from a picture"), review: w("审查 LoRA", "LoRA review"), caption: w("写图片说明", "Caption") };

export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!on) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [on]);
  return now;
}

/** An answer in names and words as far as it is written; what has no such form is shown as it is. */
function Answer({ text, live }: { text: string; live: boolean }) {
  const { l, pick } = useTr(), [raw, setRaw] = useState(false), rows = fieldsIn(text).filter((row) => FIELDS[row.name]), plain = raw || !rows.length;
  if (!text) return null;
  return <div className="xn-cu-think__answer">
    {plain ? <pre>{text}</pre> : <dl>{rows.map((row, index) => <div key={`${row.name}${index}`}><dt>{pick(FIELDS[row.name]!)}</dt><dd data-open={(row.open && live) || undefined}>{row.value}</dd></div>)}</dl>}
    {rows.length > 0 && !live && <Button kind="quiet" aria-pressed={raw} onClick={() => setRaw(!raw)}>{raw ? l("看整理过的", "Show it tidied") : l("看原文", "Show the raw answer")}</Button>}
  </div>;
}

export function TurnView({ turn, number, many, live }: { turn: Turn; number: number; many: boolean; live: boolean }) {
  const { l, pick } = useTr(), waiting = live && !turn.thinking && !turn.answer;
  return <section className="xn-cu-think__turn" aria-label={pick(turn.about)}>
    <h5>{many && <i className="xn-ph-formula" aria-hidden="true">{number}</i>}<span>{pick(turn.about)}</span>{turn.endedAt && <small>{duration(turn.endedAt - turn.startedAt)}</small>}</h5>
    {waiting && <p className="xn-cu-think__quiet">{l("它收到了，还没开始说话…", "It has the question and has not said anything yet…")}</p>}
    {turn.thinking && <p className="xn-cu-think__thinking" data-open={(live && !turn.answer) || undefined}>{turn.thinking}</p>}
    <Answer text={turn.answer} live={live} />
  </section>;
}

/** `live`: open while it runs. Afterwards it is one line that opens. */
export function ThoughtPanel({ thought, compact = false, history = false, onStop }: { thought: Thought; compact?: boolean; /** Offers the earlier ones as well. */ history?: boolean; /** Where stopping it means more than this one. */ onStop?: () => void }) {
  const { l, pick } = useTr(), { status } = useStudio(), running = thought.state === "running", [open, setOpen] = useState(false), [past, setPast] = useState(false), words = useWords(thought, running || open), now = useNow(running), box = useRef<HTMLDivElement>(null), follow = useRef(true);
  const length = words.turns.reduce((sum, turn) => sum + turn.thinking.length + turn.answer.length, 0);
  // New words stay in view, unless somebody scrolled up to read.
  useEffect(() => { const element = box.current; if (running && element && follow.current) element.scrollTop = element.scrollHeight; }, [length, running]);
  const time = duration((thought.endedAt ?? now) - thought.startedAt), said = words.turns.some((turn) => turn.thinking), turns = <>
    {words.turns.map((turn, index) => <TurnView key={index} turn={turn} number={index + 1} many={words.turns.length > 1} live={running && index === words.turns.length - 1} />)}
    {!running && words.ended && !said && words.turns.length > 0 && <p className="xn-cu-think__quiet">{status.streams ? l("这个模型没有给出思考过程，只有回答。", "This model gave no thinking, only its answer.") : l("这个版本的 Xueness 不会转来思考过程，更新到 0.2.13 就看得到。", "This version of Xueness does not pass the thinking on; 0.2.13 does.")}</p>}
    {thought.error && <p className="xn-cu-think__quiet" role="alert">{pick({ zh: thought.error.error ?? "", en: thought.error.errorEn ?? thought.error.error ?? "" })}</p>}
  </>;
  const earlier = history && <IconButton label={l("以前的思考", "Earlier ones")} onClick={() => setPast(true)}><History size={14} aria-hidden="true" /></IconButton>;
  return <>
    {running ? <section className="xn-cu-think" data-compact={compact || undefined} aria-label={l("文本模型在想", "The text model at work")}>
      <header><i className="xn-cu-think__mark" aria-hidden="true"><b className="xn-ph-formula">ψ</b></i><div role="status"><strong>{thought.model ? l(`${thought.model} 在想`, `${thought.model} is thinking`) : l("文本模型在想", "The text model is thinking")}</strong><small>{thought.about ? pick(thought.about) : l("正在开始", "Starting")}</small></div><time aria-hidden="true">{time}</time>{earlier}
        <Button icon={<Square size={12} aria-hidden="true" />} onClick={() => { if (onStop) onStop(); else void thoughtApi.stop(thought.id).catch(() => undefined); }}>{l("停下", "Stop")}</Button></header>
      <div ref={box} className="xn-cu-think__words" tabIndex={0} role="log" aria-live="off" aria-label={l("它在想什么", "What it thinks")} onScroll={(event) => { const at = event.currentTarget; follow.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40; }}>
        {turns}{!status.streams && <p className="xn-cu-think__quiet">{l("这个版本的 Xueness 要等它写完才看得到内容，更新到 0.2.13 就能边写边看。", "This version of Xueness shows the words only once they are finished; 0.2.13 shows them as they come.")}</p>}
      </div>
      <footer>{l("可以去别的页面，它会接着想，回来就看得到。", "You can go to another page; it goes on, and the result is here when you come back.")}</footer>
    </section>
      : <details className="xn-cu-think xn-cu-think--done" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary><i className="xn-ph-formula" aria-hidden="true">ψ</i><span>{thought.state === "done" ? l("它是怎么想的", "How it got there") : thought.state === "stopped" ? l("停下之前想到的", "What it had before it was stopped") : l("它想到了哪里", "How far it got")}</span><small>{[thought.model, time, thought.turns > 1 && l(`${thought.turns} 轮`, `${thought.turns} rounds`)].filter(Boolean).join(" · ")}</small>{earlier}</summary>
        {open && <div className="xn-cu-think__words">{turns}</div>}
      </details>}
    {past && <ThoughtHistory onClose={() => setPast(false)} />}
  </>;
}

/** Everything the text model was asked lately. */
export function ThoughtHistory({ onClose }: { onClose(): void }) {
  const { l, pick } = useTr(), { status } = useStudio();
  return <Dialog wide title={l("文本模型最近想过的", "What the text model thought about lately")} onClose={onClose}>
    <p className="xn-cu-hint">{l("只记在这台电脑上，留最近 24 次。图片不存。", "Kept on this computer only, the latest 24. Pictures are not kept.")}</p>
    {!status.thoughts.length && <p className="xn-cu-hint">{l("还没有。", "Nothing yet.")}</p>}
    <ul className="xn-cu-think__list">{status.thoughts.map((row) => <li key={row.id}><div><strong>{pick(KINDS[row.kind])}</strong><span>{row.title}</span><small>{ago(row.startedAt, l)}</small></div><ThoughtPanel thought={row} compact /></li>)}</ul>
  </Dialog>;
}
