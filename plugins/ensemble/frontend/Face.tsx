/** A bot's face: a drop of liquid with two eyes. It blinks at rest, vibrates while the bot works, looks up when it waits, and sleeps while paused. */
import { useEffect, useRef } from "react";
import { bend, EYES, LINES, MODES, outline } from "../backend/src/drop";
import type { Look } from "./api";

export type Mood = "resting" | "working" | "waiting" | "paused";
const calm = (): boolean => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

export function Face({ look, size, mood = "resting", badge = false }: { look: Look; size: number; mood?: Mood; badge?: boolean }) {
  const path = useRef<SVGPathElement>(null), mode = MODES[look.field] ?? MODES[0]!, color = (LINES[look.line] ?? LINES[0]!).color, rest = outline(mode, mode.a);
  useEffect(() => {
    const drop = path.current, frame = drop?.ownerSVGElement;
    if (mood !== "working" || !drop || !frame || calm()) return;
    let next = 0; const began = performance.now(), swing = (now: number): void => { drop.setAttribute("d", outline(mode, bend(mode, (now - began) / 1000))); next = requestAnimationFrame(swing); };
    // Nothing is computed for a face that is not on the screen.
    const seen = new IntersectionObserver(([entry]) => { cancelAnimationFrame(next); if (entry?.isIntersecting) next = requestAnimationFrame(swing); });
    seen.observe(frame);
    return () => { seen.disconnect(); cancelAnimationFrame(next); drop.setAttribute("d", rest); };
  }, [mood, mode, rest]);
  const w = EYES.w * 41, h = (mood === "paused" ? 0.05 : EYES.h) * 41, y = 50 + (mood === "waiting" ? EYES.y - 0.14 : EYES.y) * 41;
  return <svg className="xn-ens-face" data-mood={mood} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ ["--blink" as string]: `${-(look.field * 1.7 + look.line * 0.9)}s` }}>
    <path ref={path} d={rest} fill={color} />
    <g className="xn-ens-face__eyes">{[-1, 1].map((side) => <rect key={side} x={50 + side * EYES.x * 41 - w} y={y - h} width={w * 2} height={h * 2} rx={w} fill="#111318" />)}</g>
    {badge && <circle cx="80" cy="80" r="14" fill="var(--warn-solid, #f59e0b)" stroke="var(--xn-ens-ground, var(--sidebar-bg, var(--bg-panel)))" strokeWidth="6" />}
  </svg>;
}
