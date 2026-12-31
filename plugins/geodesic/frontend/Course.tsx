/** What was asked, what was done about it line by line, and what came of it. */
import { useEffect, useRef, type ReactNode } from "react";
import { Ban, Check, CircleHelp, CornerDownRight, LoaderCircle, Minus, TriangleAlert, X } from "lucide-react";
import type { LineState, LogRow, Past, Run } from "./api";
import { endWords, lineWords, stateWords, stuckWords, type L } from "./words";

const GLYPH: Record<LineState, ReactNode> = {
  running: <LoaderCircle size={14} className="xn-geo-spin" />, done: <Check size={14} />, failed: <TriangleAlert size={14} />, asking: <CircleHelp size={14} />, refused: <Ban size={14} />, declined: <X size={14} />, skipped: <Minus size={14} />,
};
/** The few marks an answer may use: headings, lists, code. Everything else is plain text. */
export function Answer({ text }: { text: string }) {
  const rows: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const inline = (line: string): ReactNode[] => line.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => part.startsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code> : part.startsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part);
  const close = (): void => { if (!list) return; const { ordered, items } = list, inner = items.map((item, i) => <li key={i}>{inline(item)}</li>); rows.push(ordered ? <ol key={rows.length}>{inner}</ol> : <ul key={rows.length}>{inner}</ul>); list = null; };
  for (const line of text.split(/\n/)) {
    const item = /^\s*(?:([-*•])|(\d+)[.)、])\s+(.*)$/.exec(line);
    if (item) { const ordered = !!item[2]; if (list && list.ordered !== ordered) close(); (list ??= { ordered, items: [] }).items.push(item[3]!); continue; }
    close();
    if (/^#{1,4}\s/.test(line)) rows.push(<h4 key={rows.length}>{inline(line.replace(/^#+\s*/, ""))}</h4>); else if (line.trim()) rows.push(<p key={rows.length}>{inline(line)}</p>);
  }
  close();
  return <div className="xn-geo-answer">{rows}</div>;
}

function Row({ row, l, mac }: { row: LogRow; l: L; mac: boolean }) {
  if (row.kind === "answer") return <li className="xn-geo-row" data-kind="answer"><Answer text={row.text} /></li>;
  if (row.kind === "say") return <li className="xn-geo-row" data-kind="say"><p>{row.text}</p></li>;
  if (row.kind === "you") return <li className="xn-geo-row" data-kind="you"><CornerDownRight size={14} aria-hidden="true" /><p>{row.text}</p></li>;
  if (row.kind === "problem") return <li className="xn-geo-row" data-kind="problem"><TriangleAlert size={14} aria-hidden="true" /><p>{l(row.text, row.detail || row.text)}</p></li>;
  const state = row.state ?? "done", note = stateWords(row, l);
  return <li className="xn-geo-row" data-kind="line" data-state={state}><span aria-hidden="true">{GLYPH[state]}</span><p title={row.what ?? row.text}>{lineWords(row, l, mac)}{note && <small>{note}</small>}</p></li>;
}

/** From here on it is the model that makes the person wait. */
const SLOW_MS = 5000;
const seconds = (ms: number, l: L): string => ms < 950 ? l(`${ms} 毫秒`, `${ms} ms`) : l(`${(ms / 1000).toFixed(1)} 秒`, `${(ms / 1000).toFixed(1)} s`);
export function Course({ run, past, l, mac, onAgain }: { run: Run | null; past: readonly Past[]; l: L; mac: boolean; onAgain(text: string): void }) {
  const end = useRef<HTMLDivElement>(null), rows = run?.log.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [rows, run?.outcome]);
  const earlier = run?.outcome ? past.slice(1) : past;
  return <section className="xn-geo-course" aria-label={l("经过", "What happened")}>
    {run && <>
      <h3>{run.by && <small>{l(`${run.by} 让它做`, `For ${run.by}`)}</small>}{run.request}</h3>
      <ol>{run.log.map((row) => <Row key={row.id} row={row} l={l} mac={mac} />)}</ol>
      {run.outcome ? <p className="xn-geo-end" data-ending={run.outcome.ending} role="status">{run.outcome.ending === "stuck" && stuckWords(run.outcome, l, mac) || endWords(run.outcome.ending, l, run.outcome.text)}{(run.timing.waited ?? 0) >= SLOW_MS && <small>{l(`这个模型每一步要想 ${seconds(run.timing.waited!, l)}，时间多半花在这里。在设置里换一个反应快的，会顺很多。`, `This model thinks ${seconds(run.timing.waited!, l)} before each step; that is where most of the time went. A quicker one, chosen in the settings, makes it much smoother.`)}</small>}</p>
        : <p className="xn-geo-timing">{l(`第 ${Math.max(1, run.turn)} 轮`, `Round ${Math.max(1, run.turn)}`)}{run.timing.look > 0 && l(` · 看窗口 ${seconds(run.timing.look, l)}`, ` · looked in ${seconds(run.timing.look, l)}`)}{run.timing.firstLine !== null && l(` · 第一步 ${seconds(run.timing.firstLine, l)}`, ` · first step after ${seconds(run.timing.firstLine, l)}`)}</p>}
      <div ref={end} />
    </>}
    {earlier.length > 0 && <details className="xn-geo-past" open={!run}><summary>{l("以前做过的", "Earlier")}</summary><ul>{earlier.slice(0, 12).map((row) => <li key={row.id}><button type="button" onClick={() => onAgain(row.request)} title={row.text || row.request}><span>{row.request}</span><small>{endWords(row.ending, l, row.text).split(/[，,]/)[0]}</small></button></li>)}</ul></details>}
  </section>;
}
