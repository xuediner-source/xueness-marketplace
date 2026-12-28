/** Two pictures of the same thing laid over each other: with a line to pull across, or as a map of what became different. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTr } from "./i18n";

export function Wipe({ before, after, names }: { before: string; after: string; names: readonly [string, string] }) {
  const { l } = useTr(), [at, setAt] = useState(50);
  return <div className="xn-cu-wipe" style={{ "--at": `${at}%` } as CSSProperties}>
    <img src={after} alt={names[1]} draggable={false} /><img src={before} alt={names[0]} draggable={false} data-before />
    <i aria-hidden="true" /><span aria-hidden="true">{names[0]}</span><span aria-hidden="true">{names[1]}</span>
    <input type="range" min={0} max={100} step={0.5} value={at} aria-label={l(`左右拉动，比较${names[0]}和${names[1]}`, `Pull to compare "${names[0]}" with "${names[1]}"`)} onChange={(event) => setAt(Number(event.target.value))} />
  </div>;
}

const read = (url: string): Promise<HTMLImageElement> => new Promise((done, failed) => { const image = new Image(); image.onload = () => done(image); image.onerror = () => failed(new Error("no picture")); image.src = url; });
/** How far two pixels may lie apart before a person sees it. */
const SEEN = 22, SIDE = 900;

/** The later picture in grey, and in light whatever is not what it was. `share`: the part of the picture that changed. */
export function mark(before: Uint8ClampedArray, after: Uint8ClampedArray): { pixels: Uint8ClampedArray; share: number } {
  const pixels = new Uint8ClampedArray(after.length);
  let seen = 0;
  for (let at = 0; at < after.length; at += 4) {
    const far = (Math.abs(after[at]! - before[at]!) + Math.abs(after[at + 1]! - before[at + 1]!) + Math.abs(after[at + 2]! - before[at + 2]!)) / 3, light = (after[at]! * 0.3 + after[at + 1]! * 0.59 + after[at + 2]! * 0.11) * 0.42, much = Math.min(1, Math.max(0, far - SEEN / 2) / 80);
    if (far > SEEN) seen += 1;
    pixels[at] = light + (70 - light) * much; pixels[at + 1] = light + (200 - light) * much; pixels[at + 2] = light + (255 - light) * much; pixels[at + 3] = 255;
  }
  return { pixels, share: after.length ? seen / (after.length / 4) : 0 };
}
export function Heat({ before, after, names }: { before: string; after: string; names: readonly [string, string] }) {
  const { l } = useTr(), canvas = useRef<HTMLCanvasElement>(null), [share, setShare] = useState<number | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setShare(null); setFailed(false);
    void Promise.all([read(before), read(after)]).then(([old, now]) => {
      const element = canvas.current, scale = Math.min(1, SIDE / Math.max(now.naturalWidth, now.naturalHeight)), width = Math.max(1, Math.round(now.naturalWidth * scale)), height = Math.max(1, Math.round(now.naturalHeight * scale));
      if (!live || !element) return;
      element.width = width; element.height = height;
      const context = element.getContext("2d", { willReadFrequently: true })!, pixels = (image: HTMLImageElement): Uint8ClampedArray => { context.drawImage(image, 0, 0, width, height); return context.getImageData(0, 0, width, height).data; };
      const first = pixels(old), result = mark(first, pixels(now)), out = context.createImageData(width, height);
      out.data.set(result.pixels); context.putImageData(out, 0, 0); setShare(result.share);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [before, after]);
  return <div className="xn-cu-heat"><canvas ref={canvas} role="img" aria-label={l(`${names[1]}和${names[0]}不一样的地方`, `Where "${names[1]}" differs from "${names[0]}"`)} />
    <p role="status">{failed ? l("有一张图读不到了，比不了", "One of the pictures cannot be read") : share === null ? l("正在比…", "Comparing…") : share < 0.005 ? l("几乎没有变化", "Hardly anything changed") : l(`亮的地方变了，大约占画面的 ${Math.max(1, Math.round(share * 100))}%`, `What is lit changed, about ${Math.max(1, Math.round(share * 100))}% of the picture`)}</p></div>;
}
