import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLatest, useStill } from "../../_shared/frontend/physics";
import { draw, grains, sigma, sigmaPath } from "./diffusion";

/** The space the figure was given; it changes with the window. */
function useSize(box: React.RefObject<HTMLElement | null>): [number, number] {
  const [size, setSize] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const element = box.current!, read = (): void => setSize((now) => now[0] === element.clientWidth && now[1] === element.clientHeight ? now : [element.clientWidth, element.clientHeight]), watch = new ResizeObserver(read);
    watch.observe(element); read();
    return () => watch.disconnect();
  }, [box]);
  return size;
}

/** Grains on the dark plate. `height` is what it takes by itself; a layout with room to fill may give it more. `progress` runs from 0 (noise) to 1 (settled); null is the resting state. */
export function DiffusionFigure({ name, progress, height, thinking = false }: { name: string; progress: number | null; height: number; thinking?: boolean }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), [width, tall] = useSize(box), still = useStill();
  const density = width > 1000 ? 4200 : width > 700 ? 2400 : 1200, list = useMemo(() => grains(name || "xueness", density), [name, density]);
  const goal = useLatest(thinking ? 0.32 : progress === null ? 0.86 : progress), shown = useRef(progress === null ? 0.5 : 0);
  useEffect(() => {
    const element = canvas.current, context = element?.getContext("2d");
    if (!element || !context || !width) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    element.width = Math.round(width * ratio); element.height = Math.round(tall * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = "#e6ecfa";
    let frame = 0, before = 0, seen = true;
    const paint = (time: number): void => {
      const passed = Math.min(80, time - before); before = time;
      const wanted = goal.current + (still ? 0 : thinking ? Math.sin(time * 0.0011) * 0.14 : 0);
      shown.current = still ? wanted : shown.current + (wanted - shown.current) * (1 - Math.exp(-passed / 420));
      draw(context, list, width, tall, sigma(shown.current), time, still);
      if (!still && seen && !document.hidden) frame = requestAnimationFrame(paint);
    };
    const wake = (): void => { cancelAnimationFrame(frame); before = performance.now(); frame = requestAnimationFrame(paint); };
    // Nothing is drawn while nobody can see it.
    const watch = new IntersectionObserver(([entry]) => { seen = entry!.isIntersecting; if (seen) wake(); });
    watch.observe(element);
    document.addEventListener("visibilitychange", wake);
    wake();
    return () => { cancelAnimationFrame(frame); watch.disconnect(); document.removeEventListener("visibilitychange", wake); };
  }, [list, width, tall, still, thinking, goal, still ? progress : 0]);
  return <div ref={box} className="xn-cu-figure" style={{ "--height": `${height}px` } as CSSProperties} aria-hidden="true"><canvas ref={canvas} /></div>;
}

/** Where the drawing is on the noise schedule: the curve behind the dot is walked, the rest is dashed. */
export function Schedule({ value, max, progress }: { value: number; max: number; progress: number }) {
  const width = 220, height = 30, at = Math.min(1, Math.max(0, progress));
  return <svg className="xn-cu-schedule" viewBox={`-6 -6 ${width + 12} ${height + 12}`} aria-hidden="true" focusable="false">
    <path d={sigmaPath(width, height, at)} className="xn-cu-schedule__rest" />{at > 0 && <path d={sigmaPath(width, height, 0, at)} />}
    {max > 0 && max <= 60 && Array.from({ length: max + 1 }, (_, step) => <line key={step} x1={(step / max) * width} x2={(step / max) * width} y1={height + 1} y2={height + (step <= value ? 5 : 3)} data-past={step <= value || undefined} />)}
    <circle cx={at * width} cy={(1 - sigma(at)) * height} r="3.4" />
  </svg>;
}
