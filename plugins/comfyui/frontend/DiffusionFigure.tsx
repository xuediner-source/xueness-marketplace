import { useEffect, useMemo, useRef, useState } from "react";
import { useLatest, useStill } from "../../_shared/frontend/physics";
import { draw, grains, sigma } from "./diffusion";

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

/** Grains in the ink of the page. `progress` runs from 0 (noise) to 1 (settled); null is the resting state. */
export function DiffusionFigure({ name, progress, quiet = false }: { name: string; progress: number | null; /** Drawn once and left alone. */ quiet?: boolean }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), [width, tall] = useSize(box), calm = useStill(), still = calm || quiet;
  const density = Math.min(3600, Math.round(width * tall / 110 / 200) * 200), list = useMemo(() => grains(name || "xueness", density), [name, density]);
  const goal = useLatest(progress === null ? 0.86 : progress), shown = useRef(progress === null ? 0.5 : 0);
  useEffect(() => {
    const element = canvas.current, context = element?.getContext("2d");
    if (!element || !context || !width) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    element.width = Math.round(width * ratio); element.height = Math.round(tall * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    let frame = 0, before = 0, seen = true, count = 0;
    const paint = (time: number): void => {
      const passed = Math.min(80, time - before); before = time;
      // The ink of whatever it lies on; the appearance may change while it is there.
      if (count % 45 === 0) context.fillStyle = getComputedStyle(element).color;
      count += 1;
      const wanted = goal.current;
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
  }, [list, width, tall, still, goal, still ? progress : 0]);
  return <div ref={box} className="xn-cu-figure" aria-hidden="true"><canvas ref={canvas} /></div>;
}
