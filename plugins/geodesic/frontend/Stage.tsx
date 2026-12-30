/** The window that is being worked, as the model sees it, with what it points at drawn on top. Before the first request: the figure. */
import { useState } from "react";
import { api, type Box, type Mark, type Run } from "./api";
import { Figure } from "./Figure";
import { phaseWords, type L } from "./words";

const COLOR = "#ff9f43";
const num = (value: unknown, or = 0): number => typeof value === "number" && Number.isFinite(value) ? value : or;
const words = (args: Mark["args"]): string => String(args.label || args.text || "").slice(0, 60);

function Tag({ x, y, text, size }: { x: number; y: number; text: string; size: number }) {
  if (!text) return null;
  const width = Array.from(text).reduce((sum, char) => sum + (/[\u2e80-\uffff]/.test(char) ? 1.04 : 0.6), 0) * size + size;
  return <g><rect x={x} y={y - size * 1.5} width={width} height={size * 1.7} rx={size * 0.4} fill={COLOR} /><text x={x + size * 0.5} y={y - size * 0.32} fontSize={size} fill="#1c1200" fontWeight="600">{text}</text></g>;
}
/** One mark, in the pixels of the picture. */
function Shape({ mark, size }: { mark: Mark; size: number }) {
  const { verb, args } = mark, onto = args.onto, stroke = { stroke: COLOR, strokeWidth: size * 0.18, fill: "none" as const }, label = words(args);
  const box: Box | null = onto ?? ("w" in args ? { x: num(args.x), y: num(args.y), w: num(args.w), h: num(args.h) } : null), at = onto ? { x: onto.x + onto.w / 2, y: onto.y + onto.h / 2 } : { x: num(args.x), y: num(args.y) };
  switch (verb) {
    case "box": case "highlight": return box ? <g><rect x={box.x - 3} y={box.y - 3} width={box.w + 6} height={box.h + 6} rx={size * 0.4} {...stroke} fill={verb === "highlight" ? `${COLOR}30` : "none"} /><Tag x={box.x - 3} y={box.y - 6} text={label} size={size} /></g> : null;
    case "ellipse": return box ? <ellipse cx={box.x + box.w / 2} cy={box.y + box.h / 2} rx={box.w / 2 + 4} ry={box.h / 2 + 4} {...stroke} /> : null;
    case "circle": return <circle cx={at.x} cy={at.y} r={onto ? Math.max(onto.w, onto.h) / 2 + 6 : num(args.r, 20)} {...stroke} />;
    case "step": return <g><circle cx={onto ? onto.x : at.x} cy={onto ? onto.y : at.y} r={size * 0.95} fill={COLOR} /><text x={onto ? onto.x : at.x} y={(onto ? onto.y : at.y) + size * 0.36} fontSize={size} fontWeight="700" textAnchor="middle" fill="#1c1200">{num(args.n, 1)}</text><Tag x={(onto ? onto.x : at.x) + size * 1.2} y={(onto ? onto.y : at.y) + size * 0.55} text={label} size={size} /></g>;
    case "arrow": case "line": {
      const from = "x1" in args ? { x: num(args.x1), y: num(args.y1) } : { x: at.x - size * 5, y: at.y - size * 4 }, to = "x2" in args ? { x: num(args.x2), y: num(args.y2) } : at, turn = Math.atan2(to.y - from.y, to.x - from.x), wing = (side: number): string => `${to.x - Math.cos(turn + side) * size} ${to.y - Math.sin(turn + side) * size}`;
      return <g><path d={`M${from.x} ${from.y}L${to.x} ${to.y}${verb === "arrow" ? `M${wing(0.5)}L${to.x} ${to.y}L${wing(-0.5)}` : ""}`} {...stroke} strokeLinecap="round" /><Tag x={from.x} y={from.y - 4} text={label} size={size} /></g>;
    }
    case "point": case "point_at": return <g><circle cx={at.x} cy={at.y} r={size * 0.5} fill={COLOR} /><circle cx={at.x} cy={at.y} r={size} {...stroke} /><Tag x={at.x + size * 1.3} y={at.y + size * 0.55} text={label} size={size} /></g>;
    case "stroke": return Array.isArray(args.pts) ? <path d={(args.pts as [number, number][]).map(([x, y], i) => `${i ? "L" : "M"}${num(x)} ${num(y)}`).join("")} {...stroke} strokeLinejoin="round" strokeLinecap="round" /> : null;
    case "label": case "card": return <Tag x={at.x} y={at.y} text={label} size={size} />;
    default: return null;
  }
}

export function Stage({ run, l }: { run: Run | null; l: L }) {
  const [broken, setBroken] = useState(0), shot = run?.screen ?? null, busy = !!run && !run.outcome;
  if (!run || !shot) return <div className="xn-geo-stage" data-empty><Figure moving={busy} />{busy && <p className="xn-geo-stage__phase" role="status">{phaseWords(run.phase, l)}</p>}</div>;
  const size = Math.max(11, shot.width / 62);
  return <figure className="xn-geo-stage">
    <figcaption><strong title={shot.window.title}>{shot.window.title || shot.window.app}</strong><span>{shot.window.app}{shot.dialog ? l(" · 对话框", " · a dialog") : ""}</span>{busy && <em role="status">{phaseWords(run.phase, l)}</em>}</figcaption>
    <div className="xn-geo-stage__view" data-busy={busy || undefined}>
      {shot.picture && broken !== shot.at ? <img src={api.picture(shot)} width={shot.width} height={shot.height} alt={shot.whole ? l("正在操作的屏幕", "The screen being worked") : l("正在操作的窗口", "The window being worked")} draggable={false} onError={() => setBroken(shot.at)} />
        : <div className="xn-geo-stage__blind"><Figure stops={run.turn} of={Math.max(6, run.turn)} moving={busy} /><p>{l(`这个窗口没有画面可看，正按里面 ${shot.elements} 个控件的名字操作。`, `There is no picture of this window; it is worked by the names of its ${shot.elements} controls.`)}</p></div>}
      {shot.picture && run.marks.length > 0 && <svg className="xn-geo-stage__marks" viewBox={`0 0 ${shot.width} ${shot.height}`} aria-hidden="true">{run.marks.map((mark, i) => <Shape key={i} mark={mark} size={size} />)}</svg>}
    </div>
  </figure>;
}
