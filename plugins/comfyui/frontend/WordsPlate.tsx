/**
 * Where the line begins: what the person said lies above it, what the text model made of that under it. While the model
 * thinks its words can be read as they come.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { History } from "lucide-react";
import type { Job, Thought } from "./api";
import { Caption } from "./Exhibit";
import type { Difference } from "./flowApi";
import { differenceWords } from "./flowWords";
import { duration, useTr } from "./i18n";
import { useStudio } from "./studio";
import { FOOT, HEIGHT, levelOf, WORDS } from "./terrain";
import { ThoughtHistory, TurnView, useNow } from "./ThoughtPanel";
import { useWords } from "./thoughts";
import { IconButton } from "./ui";

const BELOW = { top: levelOf(1) + 30, bottom: FOOT + 6 };
function Live({ thought, card }: { thought: Thought; card: boolean }) {
  const { l, pick } = useTr(), { status } = useStudio(), words = useWords(thought, true), box = useRef<HTMLDivElement>(null), follow = useRef(true), length = words.turns.reduce((sum, turn) => sum + turn.thinking.length + turn.answer.length, 0);
  // New words stay in view, unless somebody scrolled up to read.
  useEffect(() => { const element = box.current; if (element && follow.current) element.scrollTop = element.scrollHeight; }, [length]);
  return <div ref={box} className="xn-cu-think xn-cu-wrote" style={card ? BELOW : undefined} data-live tabIndex={0} role="log" aria-live="off" aria-label={l("它在想什么", "What it thinks")} onScroll={(event) => { const at = event.currentTarget; follow.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40; }}>
    {words.turns.map((turn, index) => <TurnView key={index} turn={turn} number={index + 1} many={words.turns.length > 1} live={index === words.turns.length - 1} />)}
    {!words.turns.length && <p className="xn-cu-think__quiet">{status.room.doing ? `${pick(status.room.doing)}…` : l("正在把你的话交给它…", "Handing it your words…")}</p>}
    {!status.streams && <p className="xn-cu-think__quiet">{l("这个版本的 Xueness 要等它写完才看得到内容，更新到 0.2.13 就能边写边看。", "This version of Xueness shows the words only once they are finished; 0.2.13 shows them as they come.")}</p>}
  </div>;
}

/** `live`: the text model is at it right now. `wrote`: its prompt; empty where the picture is drawn from the person's own words. */
export function Words({ title, thought, live, asked, wrote, negative, writer, note, did, round, open, card, onOpen, onSay }: { /** What it decided beside the words. */ did: readonly Difference[]; round: Job["round"] | null; title: string; thought: Thought | null; live: boolean; asked: string; wrote: string; negative: string; writer: string; note: string; open: boolean; /** On the canvas; otherwise in a list. */ card: boolean; onOpen(): void; /** Goes to where the words are typed, while they can still be changed. */ onSay?: () => void }) {
  const { l, pick } = useTr(), [past, setPast] = useState(false), now = useNow(live), said = asked.trim(), above = card ? { height: levelOf(1) - 26 } : undefined;
  return <li className="xn-cu-exhibit" data-station="words" data-kind="words" data-open={open || undefined} style={card ? { left: 0, top: 0, width: WORDS, height: HEIGHT } : undefined}>
    {onSay ? <button type="button" className="xn-cu-said" style={above} data-empty={!said || undefined} title={said || undefined} onClick={onSay}><p>{said || l("说说你想画什么", "Say what you want")}</p></button> : <div className="xn-cu-said" style={above} title={said || undefined}><p>{said}</p></div>}
    {live && thought ? <Live thought={thought} card={card} /> : wrote.trim() && wrote.trim() !== said || did.length > 0 || round ? <div className="xn-cu-wrote" style={{ ...(card ? BELOW : {}), "--less": Math.min(4, did.length) + (round?.wish ? 2 : 0) } as CSSProperties} tabIndex={open ? 0 : undefined} onClick={() => { if (!open) onOpen(); }}>
      {round && <p className="xn-cu-wrote__round" title={round.wish || undefined}><small>{l(`第 ${round.number} 轮`, `Round ${round.number}`)}</small>{round.wish}</p>}
      <p lang={/[\u4e00-\u9fff]/u.test(wrote) ? "zh" : "en"}>{wrote}</p>{open && negative.trim() && <p className="xn-cu-wrote__avoid"><small>{l("不想要的", "Avoid")}</small>{negative}</p>}
      {did.length > 0 && <ul aria-label={l("它还定了", "It also decided")}>{did.slice(0, open ? 12 : 4).map((row, at) => <li key={at}>{differenceWords(row, l, pick)}</li>)}</ul>}
      {open && round?.seen && <p className="xn-cu-wrote__avoid"><small>{l("它在上一张里看到的", "What it saw in the last picture")}</small>{round.seen}</p>}</div> : null}
    {open && <div className="xn-cu-words__tools"><IconButton label={l("以前的思考", "Earlier ones")} onClick={() => setPast(true)}><History size={15} aria-hidden="true" /></IconButton></div>}
    <Caption title={title} note={live && thought ? l(`在想 ${duration(now - thought.startedAt)}`, `Thinking ${duration(now - thought.startedAt)}`) : note} name={writer} open={open} onOpen={onOpen} />
    {past && <ThoughtHistory onClose={() => setPast(false)} />}
  </li>;
}
