/**
 * The workflow as one worldline. High is noise, low is a picture: the line leaves the mark of Xueness with the words,
 * falls to the first picture, goes over a hill where noise is put back, and falls to the next. What has happened is
 * solid, what is still open is dotted, and where it is now an electron goes round.
 */
import { useMemo } from "react";
import { useTr } from "./i18n";
import type { State } from "./stations";
import { curvePath, floorPath, GROUND, HEIGHT, levelOf, pointOn, split, wavePath, type Point, type Spot } from "./terrain";

/** `way`: how far a sampling has come, from 0 to 1. `along`: how far the line under a picture is walked. */
export interface Walk { state: State; way: number | null; along: number }
const FUTURE: ReadonlySet<State> = new Set(["idle", "waiting", "never"]);

function piecesOf(spot: Spot, { state, way, along }: Walk, unsaid: boolean): { past: string[]; future: string[]; here: Point | null } {
  const { rise, fall, floor } = spot, past: string[] = [], future: string[] = [];
  // A picture somebody gave is there already; the words that lead to it may still be missing.
  if (spot.key === "source") return { past: [floorPath(floor), ...(fall && !unsaid ? [curvePath(fall)] : [])], future: fall && unsaid ? [curvePath(fall)] : [], here: null };
  if (FUTURE.has(state)) return { past, future: [rise && curvePath(rise), fall && curvePath(fall), floorPath(floor)].filter((row): row is string => !!row), here: null };
  if (rise) past.push(curvePath(rise));
  const open = state === "running" || state === "failed" || way !== null;
  if (fall) { const t = open ? way ?? 1 : 1, [done, rest] = split(fall, t); if (t > 0) past.push(curvePath(done)); if (t < 1) { future.push(curvePath(rest), floorPath(floor)); return { past, future, here: pointOn(fall, t) }; } }
  if (!open || way !== null && state !== "running" && state !== "failed") { past.push(floorPath(floor)); return { past, future, here: way !== null ? { x: floor.from, y: floor.y } : null }; }
  past.push(floorPath(floor, along)); future.push(floorPath({ ...floor, from: floor.from + (floor.to - floor.from) * along }));
  return { past, future, here: { x: floor.from + (floor.to - floor.from) * along, y: floor.y } };
}

/** A nucleus with an electron going round it, as everywhere in Xueness where something is being done. */
const Here = ({ at, tone }: { at: Point; tone: "run" | "think" | "fail" | "look" }) => <g className="xn-cu-here" data-tone={tone} transform={`translate(${at.x} ${at.y})`}><circle className="xn-cu-here__clear" r="9" /><ellipse rx="19" ry="7.6" transform="rotate(-24)" /><circle r="4.8" />{tone !== "look" && <g transform="rotate(-24)"><circle className="xn-cu-here__electron" r="3.8" /></g>}</g>;

export function Scene({ spots, walks, width, waiting, look, open = false }: { /** The line can still grow at its end, and something else stands there. */ open?: boolean; spots: readonly Spot[]; walks: ReadonlyMap<string, Walk>; width: number; /** Something is being got ready in front of this station: the electron waits at the foot of its hill. */ waiting: string | null; /** An earlier step somebody looks back at. */ look: { key: string; way: number } | null }) {
  const { l } = useTr(), words = spots.find((spot) => spot.key === "words"), lined = spots.map((spot) => ({ spot, walk: walks.get(spot.key) ?? { state: "idle" as State, way: null, along: 0 } })), start = lined[0], said = words ? walks.get("words")?.state ?? "idle" : null;
  const wave = useMemo(() => words ? wavePath(words.floor.from, words.floor.to, words.floor.y, 15) : "", [words?.floor.to]), flat = words ? `M0 ${words.floor.y}H${words.floor.to}` : "";
  const drawn = lined.filter(({ spot }) => spot.key !== "words").map(({ spot, walk }) => ({ spot, walk, ...piecesOf(spot, look?.key === spot.key ? { ...walk, way: look.way } : walk, said === "idle") })), last = lined.at(-1), begin: Point = words ? { x: 0, y: words.floor.y } : start ? start.spot.rise?.[0] ?? start.spot.fall?.[0] ?? { x: start.spot.floor.from, y: start.spot.floor.y } : { x: 0, y: GROUND };
  const lull = waiting ? lined.find(({ spot }) => spot.key === waiting)?.spot : null, foot = lull ? lull.rise?.[0] ?? lull.fall?.[0] ?? null : null;
  return <svg className="xn-cu-scene__line" width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
    {words && <path className="xn-cu-scene__words" d={said === "idle" ? flat : wave} data-state={said} data-open={said === "idle" || undefined} style={{ transformOrigin: `0 ${words.floor.y}px` }} />}
    {drawn.map(({ spot, past, future }) => <g key={spot.key}>{future.length > 0 && <path d={future.join("")} data-open />}{past.length > 0 && <path d={past.join("")} />}</g>)}
    {last && !open && last.spot.key !== "words" && <circle className="xn-cu-scene__end" cx={last.spot.floor.to + 8} cy={last.spot.floor.y} r="3.2" data-open={walks.get(last.spot.key)?.state !== "done" || undefined} />}
    {lined.map(({ spot }) => spot.rise && spot.back !== null && <text key={spot.key} className="xn-cu-scene__back" x={spot.rise[3].x} y={spot.rise[3].y - 15} textAnchor="middle"><title>{l("加回这么多噪点再画一遍，细节就是这样来的", "This much noise is put back and drawn out again; that is where the detail comes from")}</title>+{Math.round(spot.back * 100)}%</text>)}
    <g className="xn-cu-scene__mark" transform={`translate(${begin.x - 24} ${begin.y}) scale(1.6) translate(-12 -12)`}><path d="M5.5 5.5 18.5 18.5" /><path d="M18.5 5.5 5.5 18.5" strokeDasharray="0.1 3.8" opacity=".65" /><circle cx="12" cy="12" r="2.4" /></g>
    {said === "running" && words && <Here at={{ x: words.floor.to, y: levelOf(1) }} tone="think" />}
    {foot && <Here at={foot} tone="run" />}
    {drawn.map(({ spot, walk, here }) => here && (walk.state === "running" || walk.state === "failed" || look?.key === spot.key) ? <Here key={spot.key} at={here} tone={look?.key === spot.key ? "look" : walk.state === "failed" ? "fail" : "run"} /> : null)}
  </svg>;
}
