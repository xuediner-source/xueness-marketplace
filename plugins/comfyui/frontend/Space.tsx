/**
 * A plane without edges to lay a workflow out on: drag to move, wheel to come closer, two fingers on a touch screen, a
 * double click to look at one thing. Until somebody moves it, it keeps everything in sight by itself.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { seedOf, sequence, useLatest, useStill } from "../../_shared/frontend/physics";
import { aim, fit, hold, wheelSays, zoomAt, type Box, type Camera, type Point } from "./camera";
import { useTr } from "./i18n";
import { IconButton } from "./ui";

export interface Insets { top: number; right: number; bottom: number; left: number }
const TILE = 260, STEP = 70;
/** What answers to the pointer itself, so that the plane does not move under it. */
const OWN = "input, select, textarea, a[href], video, [contenteditable], .xn-cu-wrote[tabindex], .xn-cu-problem";
/** Letters on the plates grow as the plates shrink, in a few steps, so that they can be read from afar. */
const LETTERS: readonly (readonly [number, number])[] = [[0.92, 1], [0.78, 1.18], [0.64, 1.4], [0.52, 1.7], [0, 2]];
const dust = (name: string, count: number, size: number): string => { const next = sequence(seedOf(name)); return Array.from({ length: count }, () => `M${(next() * size).toFixed(1)} ${(next() * size).toFixed(1)}h.01`).join(""); };

export function Space({ label, focus, closer = false, dark = false, insets, own, about, children, onEmpty }: { label: string; /** Come up to what is in focus instead of keeping all of it in sight. */ closer?: boolean; /** A dark plate with dust, for the node graph; otherwise the paper of the page. */ dark?: boolean; /** What is on it; for something else it starts with all of it in sight again. */ about: string; /** The station that has to be seen when all of it would be too small to read. */ focus: string | null; /** What other panels cover of it, in pixels. */ insets: Insets; /** It has the page for itself: the wheel is its own. Otherwise the page scrolls until the plane has the focus. */ own: boolean; children: ReactNode; /** A click where nothing is. */ onEmpty(): void }) {
  const { l } = useTr(), still = useStill(), id = useId(), box = useRef<HTMLDivElement>(null), plane = useRef<HTMLDivElement>(null), [view, setView] = useState<Camera & { smooth: boolean }>({ x: 0, y: 0, z: 1, smooth: false }), auto = useRef(true), [held, setHeld] = useState(false), points = useRef(new Map<number, Point>()), moved = useRef(false), latest = useLatest({ focus, closer, insets, own });
  const far = useMemo(() => dust("far", 26, TILE), []), near = useMemo(() => dust("near", 12, TILE), []);

  const room = useCallback((): Box => { const { insets: side } = latest.current, element = box.current!; return { x: side.left, y: side.top, width: Math.max(80, element.clientWidth - side.left - side.right), height: Math.max(80, element.clientHeight - side.top - side.bottom) }; }, [latest]);
  const all = useCallback((): Box => ({ x: 0, y: 0, width: plane.current!.offsetWidth, height: plane.current!.offsetHeight }), []);
  const boxOf = useCallback((key: string | null): Box | null => { const element = key ? plane.current!.querySelector<HTMLElement>(`[data-station="${CSS.escape(key)}"]`) : null; if (!element) return null; let x = 0, y = 0; for (let at: HTMLElement | null = element; at && at !== plane.current; at = at.offsetParent as HTMLElement | null) { x += at.offsetLeft; y += at.offsetTop; } return { x, y, width: element.offsetWidth, height: element.offsetHeight }; }, []);
  /** Back to where everything is in sight, and staying so while things come and go. */
  const settle = useCallback((smooth: boolean): void => { if (!box.current?.clientWidth || !plane.current?.offsetWidth) return; const at = boxOf(latest.current.focus); setView({ ...(latest.current.closer && at ? fit({ x: at.x - 56, y: at.y - 56, width: at.width + 112, height: at.height + 66 }, room(), 1.25) : aim(all(), at, room())), smooth }); }, [all, boxOf, latest, room]);
  const by = useCallback((change: (now: Camera) => Camera, smooth = false): void => { auto.current = false; setView((now) => ({ ...hold(change(now), all(), room()), smooth })); }, [all, room]);
  const middle = useCallback((): Point => { const at = room(); return { x: at.x + at.width / 2, y: at.y + at.height / 2 }; }, [room]);

  useLayoutEffect(() => { auto.current = true; settle(false); }, [settle, about]);
  useEffect(() => { if (auto.current) settle(true); }, [settle, focus, closer, insets.top, insets.right, insets.bottom, insets.left]);
  useEffect(() => {
    const element = box.current!, watch = new ResizeObserver(() => { if (auto.current) settle(true); else setView((now) => ({ ...hold(now, all(), room()), smooth: false })); });
    watch.observe(element); watch.observe(plane.current!);
    const scrolls = (from: EventTarget | null, down: number): boolean => { for (let at = from as HTMLElement | null; at && at !== element; at = at.parentElement) if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/u.test(getComputedStyle(at).overflowY) && (down > 0 ? at.scrollTop + at.clientHeight < at.scrollHeight - 1 : at.scrollTop > 0)) return true; return false; };
    const wheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && (scrolls(event.target, event.deltaY) || !latest.current.own && !element.contains(document.activeElement))) return;
      event.preventDefault();
      const size = element.getBoundingClientRect(), said = wheelSays(event);
      by((now) => "zoom" in said ? zoomAt(now, said.zoom, { x: event.clientX - size.left, y: event.clientY - size.top }) : { ...now, x: now.x + said.move.x, y: now.y + said.move.y });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { element.removeEventListener("wheel", wheel); watch.disconnect(); };
  }, [all, by, latest, room, settle]);

  const down = (event: PointerEvent<HTMLDivElement>): void => { if (event.button > 1 || (event.target as HTMLElement).closest(OWN)) return; if (!points.current.size) moved.current = false; points.current.set(event.pointerId, { x: event.clientX, y: event.clientY }); };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const before = points.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY }, dx = now.x - before.x, dy = now.y - before.y;
    // A click may tremble a little without being a drag; only then the pointer is taken away from what lies under it.
    if (!moved.current) { if (Math.hypot(dx, dy) < 5) return; moved.current = true; setHeld(true); event.currentTarget.setPointerCapture(event.pointerId); }
    const other = [...points.current].find(([key]) => key !== event.pointerId)?.[1];
    points.current.set(event.pointerId, now);
    if (!other) { by((camera) => ({ ...camera, x: camera.x + dx, y: camera.y + dy })); return; }
    const size = box.current!.getBoundingClientRect(), wide = (a: Point): number => Math.max(20, Math.hypot(a.x - other.x, a.y - other.y)), at = { x: (now.x + other.x) / 2 - size.left, y: (now.y + other.y) / 2 - size.top };
    by((camera) => zoomAt({ ...camera, x: camera.x + dx / 2, y: camera.y + dy / 2 }, wide(now) / wide(before), at));
  };
  const up = (event: PointerEvent<HTMLDivElement>): void => { points.current.delete(event.pointerId); if (points.current.size) return; setHeld(false); setTimeout(() => { moved.current = false; }, 0); };
  const look = (key: string | null): void => { const at = boxOf(key); if (at) { auto.current = false; setView({ ...fit(at, room(), 2.4), smooth: true }); } else { auto.current = true; settle(true); } };
  const click = (event: MouseEvent<HTMLDivElement>): void => {
    // The end of a drag is no click on whatever happens to be there.
    if (moved.current) { event.preventDefault(); event.stopPropagation(); moved.current = false; return; }
    if (event.type === "click" && !(event.target as HTMLElement).closest("[data-station], button, a, input")) onEmpty();
  };
  const twice = (event: MouseEvent<HTMLDivElement>): void => { const target = event.target as HTMLElement; if (target.closest(`${OWN}, .xn-cu-exhibit__tools, .xn-cu-steps`)) return; look(target.closest<HTMLElement>("[data-station]")?.dataset.station ?? null); };
  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    const side: Readonly<Record<string, [number, number]>> = { ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] }, way = side[event.key];
    if (way) { event.preventDefault(); by((now) => ({ ...now, x: now.x + way[0], y: now.y + way[1] }), true); } else if (event.key === "+" || event.key === "=") by((now) => zoomAt(now, 1.2, middle()), true); else if (event.key === "-") by((now) => zoomAt(now, 1 / 1.2, middle()), true); else if (event.key === "0") look(null);
  };
  const moving = view.smooth && !still ? "transform .42s cubic-bezier(.22, .8, .3, 1)" : "none", sky = (at: number): string => `translate(${(view.x * at).toFixed(1)} ${(view.y * at).toFixed(1)}) scale(${(1 + (view.z - 1) * at).toFixed(3)})`;
  const letters = LETTERS.find(([least]) => view.z >= least)![1];
  return <div className={`xn-cu-space${dark ? " xn-ph-dark" : ""}`} data-held={held || undefined} data-far={view.z < 0.5 || undefined}>
    <div ref={box} className="xn-cu-space__view" tabIndex={0} role="group" aria-label={`${label}。${l("拖动移动，滚轮缩放，双击一块看近一点；键盘用方向键移动，加减号缩放，0 看全部", "Drag to move, wheel to zoom, double click a plate to come closer; on the keyboard the arrows move, plus and minus zoom, 0 shows all")}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClickCapture={click} onDoubleClick={twice} onKeyDown={keys}>
      {dark && <svg className="xn-cu-space__sky" aria-hidden="true"><defs><pattern id={`${id}far`} width={TILE} height={TILE} patternUnits="userSpaceOnUse" patternTransform={sky(0.35)}><path d={far} /></pattern><pattern id={`${id}near`} width={TILE} height={TILE} patternUnits="userSpaceOnUse" patternTransform={sky(1)}><path d={near} /></pattern></defs><rect width="100%" height="100%" fill={`url(#${id}far)`} data-far /><rect width="100%" height="100%" fill={`url(#${id}near)`} /></svg>}
      <div ref={plane} className="xn-cu-space__plane" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, transition: moving, "--k": letters, "--lines": Math.floor(11 / letters), "--said": Math.max(2, Math.floor(4 / letters)) } as CSSProperties}>{children}</div>
    </div>
    <div className="xn-cu-space__tools" style={{ right: insets.right, bottom: insets.bottom }} role="group" aria-label={l("画布", "Canvas")}><IconButton label={l("缩小", "Zoom out")} onClick={() => by((now) => zoomAt(now, 1 / 1.25, middle()), true)}><Minus size={14} aria-hidden="true" /></IconButton>
      <button type="button" title={l("回到原来的大小", "Back to full size")} onClick={() => by((now) => zoomAt(now, 1 / now.z, middle()), true)}>{Math.round(view.z * 100)}%</button><IconButton label={l("放大", "Zoom in")} onClick={() => by((now) => zoomAt(now, 1.25, middle()), true)}><Plus size={14} aria-hidden="true" /></IconButton><IconButton label={l("看全部", "Show all")} onClick={() => look(null)}><Maximize size={14} aria-hidden="true" /></IconButton></div>
  </div>;
}
