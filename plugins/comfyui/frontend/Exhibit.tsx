/**
 * One picture on the line, without a frame: the picture, or the cloud it will come out of, and a caption. What it was
 * drawn with, its steps and the ways to compare it only show for the one somebody opened.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { Columns2, Download, Maximize2, Play, ScanEye } from "lucide-react";
import { lookUrl, type Job, type Part } from "./api";
import { Heat, Wipe } from "./Compare";
import { DiffusionFigure } from "./DiffusionFigure";
import { duration, useTr } from "./i18n";
import { Media } from "./pieces";
import { ProblemCard } from "./Problems";
import { courseOf, shotBefore, type Changed, type Shot, type State, type Station } from "./stations";
import { captionOf, purposeOf, restores, startOf, stateWords, stationTitle } from "./stationWords";
import { FEET, GROUND, HEIGHT, type Spot } from "./terrain";
import { IconButton } from "./ui";

export interface Electron { name: string; strength: number }
/** The LoRAs of the open picture, on dotted orbits behind it. */
function Orbits({ loras, width, height }: { loras: readonly Electron[]; width: number; height: number }) {
  return <svg className="xn-cu-orbits" width={width} height={height} role="img" aria-label={loras.map((row) => `LoRA ${row.name}, λ ${row.strength}`).join("; ")}>
    <defs><clipPath id="xn-cu-above"><rect x={-300} y={-300} width={width + 600} height={height + 300} /></clipPath></defs>
    <g clipPath="url(#xn-cu-above)">{loras.slice(0, 5).map((row, index) => <ellipse key={row.name} cx={width / 2} cy={height / 2} rx={width / 2 + 30 + index * 15} ry={height / 2 + 24 + index * 17} />)}</g>
    {loras.slice(0, 5).map((row, index) => { const side = index % 2 ? 1 : -1, angle = (-90 + side * (16 + index * 7)) * Math.PI / 180, x = width / 2 + (width / 2 + 30 + index * 15) * Math.cos(angle), y = height / 2 + (height / 2 + 24 + index * 17) * Math.sin(angle); return <g key={row.name}><circle cx={x} cy={y} r={3 + Math.min(1.5, Math.abs(row.strength)) * 2} /><text x={x + side * 12} y={y - 5} textAnchor={side > 0 ? "start" : "end"}>{row.name.length > 18 ? `${row.name.slice(0, 17)}…` : row.name} <tspan className="xn-ph-formula">λ {row.strength}</tspan></text></g>; })}
  </svg>;
}

/** The picture as it was at one step, out of those that were kept. */
function useMoments(job: Job | undefined, pass: number, frames: readonly number[], name: string) {
  const [at, setAt] = useState<number | null>(null), [playing, setPlaying] = useState(false), urls = frames.map((step) => lookUrl(job?.id ?? "", pass, step));
  useEffect(() => { setAt(null); setPlaying(false); }, [name]);
  useEffect(() => {
    if (!playing || at === null) return;
    const timer = setTimeout(() => { if (at + 1 < frames.length) setAt(at + 1); else { setAt(null); setPlaying(false); } }, 170);
    return () => clearTimeout(timer);
  }, [playing, at, frames.length]);
  return {
    at, url: at === null ? null : urls[at] ?? null, playing,
    set(value: number): void { setPlaying(false); setAt(value >= frames.length ? null : value); },
    // All of them are here before the first one moves.
    play(): void { void Promise.all(urls.map((url) => { const image = new Image(); image.src = url; return image.decode().catch(() => undefined); })).then(() => { setAt(0); setPlaying(true); }); },
  };
}

export function Caption({ title, note, name, open, changed = false, onOpen }: { title: string; note: string; name: string; open: boolean; changed?: boolean; onOpen(): void }) {
  const { l } = useTr();
  return <button type="button" className="xn-cu-caption" aria-expanded={open} onClick={onOpen}><span><strong>{title}</strong>{changed && <i title={l("这里改过", "Changed here")} />}{note && <em>{note}</em>}</span>{name && <small>{name}</small>}</button>;
}

export interface ExhibitProps {
  station: Station; stations: readonly Station[]; parts: readonly Part[]; state: State; /** The one that is looked at. */ open: boolean;
  /** Where it stands on the canvas; nothing in a list. */
  spot: Spot | null; /** Width over height, as far as that is known. */ ratio: number;
  /** `old`: the picture is from the last run, over a workflow that is still to be drawn. */
  shot: Shot | null; old: boolean; changed: readonly Changed[]; loras: readonly Electron[];
  onOpen(): void; onLarge(shot: Shot): void; /** Somebody looks back at an earlier step: how far along its sampling, or no longer. */ onLook(way: number | null): void; /** The real shape of a picture of the user's, once it is here. */ onRatio(ratio: number): void;
}
export function Exhibit({ station, stations, parts, state, open, spot, ratio, shot, old, changed, loras, onOpen, onLarge, onLook, onRatio }: ExhibitProps) {
  const { l } = useTr(), part = parts[station.part], job = part?.job, { stage } = station, [mode, setMode] = useState<"plain" | "wipe" | "heat">("plain"), over = state === "done" || state === "same" || state === "never" || state === "failed";
  const row = old ? null : courseOf(station, parts), frames = over ? row?.frames ?? [] : [], key = `${job?.id ?? ""}${station.key}${open}`, moments = useMoments(job, stage?.pass ?? 1, frames, key), way = moments.at !== null && row ? frames[moments.at]! / Math.max(1, row.steps) : null;
  useEffect(() => setMode("plain"), [key]);
  useEffect(() => { if (open) onLook(way); }, [way, open]); // eslint-disable-line react-hooks/exhaustive-deps -- only the step counts
  const before = open && shot?.media === "image" && shot.from !== "live" && !old ? shotBefore(stations, station, parts) : null, names = before ? [stationTitle(before.station, stations, l), stationTitle(station, stations, l)] as const : null, picture = moments.url ?? shot?.url ?? null, now = job?.progress, wrong = state === "failed" && job?.problem && !moments.url;
  const spent = stage && !old ? job?.spent?.[stage.id] : undefined, said = stateWords(station, part, state, l), back = startOf(station), note = moments.at !== null ? l(`第 ${frames[moments.at]} 步`, `Step ${frames[moments.at]}`) : said || (state === "done" && spent !== undefined && station.kind === "sample" ? duration(spent) : state === "idle" || station.kind === "source" ? purposeOf(station, stations, l) : ""), name = [stage?.name, station.kind === "sample" && loras.length > 0 && `${loras.length} LoRA`, open && station.kind === "sample" && back < 0.995 && !restores(station) && l(`加回 ${Math.round(back * 100)}% 噪点`, `${Math.round(back * 100)}% noise put back`)].filter(Boolean).join(" · ");
  const progress = state === "running" ? now?.stage === stage?.id && now && now.max > 0 ? now.value / now.max : 0 : state === "waiting" ? 0.02 : null, title = captionOf(station, stations, l);
  return <li className="xn-cu-exhibit" data-station={station.key} data-kind={station.kind} data-state={state} data-open={open || undefined} data-old={(old && !!shot) || undefined} style={spot ? { left: spot.x, top: GROUND - FEET - spot.height, width: spot.width, height: HEIGHT - GROUND + FEET + spot.height } : undefined}>
    {open && spot && loras.length > 0 && <Orbits loras={loras} width={spot.width} height={spot.height} />}
    <div className="xn-cu-exhibit__view" data-from={shot?.from} style={{ ...(spot ? { height: spot.height } : { aspectRatio: String(ratio) }), ...(shot?.from === "live" ? { "--way": (progress ?? 0).toFixed(3) } : {}) } as CSSProperties} onClick={() => { if (!open) onOpen(); }}>
      {wrong ? <ProblemCard problem={job.problem!} job={job} />
        : mode !== "plain" && before && shot && names ? mode === "wipe" ? <Wipe before={before.shot.url} after={shot.url} names={names} /> : <Heat before={before.shot.url} after={shot.url} names={names} />
        : shot?.media === "video" && job && shot.from === "result" ? <Media job={job.id} index={shot.index ?? 0} output={job.outputs[shot.index ?? 0]!} />
        : picture ? <img src={picture} alt={shot?.from === "live" ? l("画到一半的样子", "The picture so far") : title} draggable={false} onLoad={(event) => { const { naturalWidth, naturalHeight } = event.currentTarget; if (shot?.from === "given" && naturalHeight) onRatio(naturalWidth / naturalHeight); }} />
        : <DiffusionFigure name={job?.params?.prompt ?? job?.id ?? `xueness${station.key}`} progress={progress} quiet={!open && state !== "running"} />}
      {open && shot && shot.from !== "live" && !wrong && <div className="xn-cu-exhibit__tools">
        {frames.length > 1 && <IconButton label={l("看它怎么从噪点里长出来", "Watch it grow out of the noise")} disabled={moments.playing} onClick={() => { setMode("plain"); moments.play(); }}><Play size={16} aria-hidden="true" /></IconButton>}
        {names && <><IconButton label={l(`和${names[0]}左右对比`, `Compare with "${names[0]}", side by side`)} aria-pressed={mode === "wipe"} onClick={() => setMode(mode === "wipe" ? "plain" : "wipe")}><Columns2 size={16} aria-hidden="true" /></IconButton><IconButton label={l(`看${names[1]}改了哪里`, `Show what "${names[1]}" changed`)} aria-pressed={mode === "heat"} onClick={() => setMode(mode === "heat" ? "plain" : "heat")}><ScanEye size={16} aria-hidden="true" /></IconButton></>}
        {shot.media === "image" && <IconButton label={l("看大图", "View large")} onClick={() => onLarge(shot)}><Maximize2 size={16} aria-hidden="true" /></IconButton>}
        {(shot.from === "kept" || shot.from === "result") && !old && <a className="xn-cu-icon" href={shot.url} download={`${job?.title || "xueness"}-${stationTitle(station, stations, l)}`} aria-label={l("保存到电脑", "Save")} title={l("保存到电脑", "Save")}><Download size={16} aria-hidden="true" /></a>}
      </div>}
    </div>
    {open && frames.length > 1 && mode === "plain" && !wrong && <div className="xn-cu-steps"><span aria-hidden="true">{[...frames, null].map((step, index) => <i key={index} data-on={index <= (moments.at ?? frames.length) || undefined} style={{ left: `${index / frames.length * 100}%` }} />)}</span>
      <input type="range" min={0} max={frames.length} step={1} value={moments.at ?? frames.length} aria-label={l("回看画到第几步的样子", "Look back at an earlier step")} aria-valuetext={moments.at === null ? l("画完", "Finished") : l(`第 ${frames[moments.at]} 步`, `Step ${frames[moments.at]}`)} onChange={(event) => moments.set(Number(event.target.value))} /></div>}
    <Caption title={title} note={old && shot ? l("上次画的", "From last time") : note} name={name} open={open} changed={changed.length > 0} onOpen={onOpen} />
  </li>;
}
