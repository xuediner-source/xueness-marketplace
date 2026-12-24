/** Paint over the part of a picture that should be redrawn. White on black, at the picture's own size, goes to ComfyUI. */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { Undo2 } from "lucide-react";
import { inputUrl, upload } from "./api";
import { useTr } from "./i18n";
import { Button, Choice, Dialog, Notice, useAction } from "./ui";

type Stroke = { size: number; erase: boolean; points: [number, number][] };
const INK = "rgb(70 200 255)";

function paint(context: CanvasRenderingContext2D, strokes: readonly Stroke[], ink: string): void {
  context.lineCap = context.lineJoin = "round";
  for (const stroke of strokes) {
    context.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
    context.strokeStyle = context.fillStyle = ink;
    context.lineWidth = stroke.size;
    context.beginPath();
    if (stroke.points.length === 1) { context.arc(stroke.points[0]![0], stroke.points[0]![1], stroke.size / 2, 0, 7); context.fill(); continue; }
    stroke.points.forEach(([x, y], index) => { if (index) context.lineTo(x, y); else context.moveTo(x, y); });
    context.stroke();
  }
  context.globalCompositeOperation = "source-over";
}

export function MaskPainter({ picture, onDone, onClose }: { picture: string; onDone(mask: string): void; onClose(): void }) {
  const { l } = useTr(), canvas = useRef<HTMLCanvasElement>(null), act = useAction(), [size, setSize] = useState<{ width: number; height: number } | null>(null), [strokes, setStrokes] = useState<Stroke[]>([]), [mode, setMode] = useState<"paint" | "erase">("paint"), [brush, setBrush] = useState(6), current = useRef<Stroke | null>(null);
  const redraw = useCallback((list: readonly Stroke[]): void => { const context = canvas.current?.getContext("2d"); if (!context || !size) return; context.clearRect(0, 0, size.width, size.height); paint(context, list, INK); }, [size]);
  useEffect(() => redraw(strokes), [strokes, redraw]);
  const at = (event: PointerEvent<HTMLCanvasElement>): [number, number] => { const box = event.currentTarget.getBoundingClientRect(); return [((event.clientX - box.left) / box.width) * size!.width, ((event.clientY - box.top) / box.height) * size!.height]; };
  const width = size ? (Math.max(size.width, size.height) * brush) / 100 : 0;
  const done = (): void => { void act.run("mask", async (signal) => {
    const out = new OffscreenCanvas(size!.width, size!.height), context = out.getContext("2d")!, layer = new OffscreenCanvas(size!.width, size!.height);
    paint(layer.getContext("2d") as unknown as CanvasRenderingContext2D, strokes, "#fff");
    context.fillStyle = "#000"; context.fillRect(0, 0, size!.width, size!.height); context.drawImage(layer, 0, 0);
    onDone((await upload(await out.convertToBlob({ type: "image/png" }), signal)).name);
  }); };
  return <Dialog wide title={l("涂出要重画的地方", "Paint the part to redraw")} onClose={onClose}
    footer={<><Button onClick={onClose}>{l("取消", "Cancel")}</Button><Button kind="main" disabled={!strokes.some((stroke) => !stroke.erase)} busy={act.busy !== null} onClick={done}>{l("用这块", "Use this area")}</Button></>}>
    <div className="xn-cu-mask__tools">
      <Choice small label={l("工具", "Tool")} value={mode} onChange={(next) => setMode(next)} options={[{ id: "paint", label: l("涂", "Paint") }, { id: "erase", label: l("擦", "Erase") }]} />
      <label>{l("笔刷", "Brush")}<input type="range" min={1} max={25} value={brush} data-autofocus onChange={(event) => setBrush(Number(event.target.value))} /></label>
      <Button kind="quiet" icon={<Undo2 size={14} aria-hidden="true" />} disabled={!strokes.length} onClick={() => setStrokes(strokes.slice(0, -1))}>{l("退一笔", "Undo")}</Button>
      <Button kind="quiet" disabled={!strokes.length} onClick={() => setStrokes([])}>{l("全部清掉", "Clear")}</Button>
      <Button kind="quiet" disabled={!size} onClick={() => setStrokes([{ size: Math.hypot(size!.width, size!.height) * 2, erase: false, points: [[size!.width / 2, size!.height / 2]] }])}>{l("涂满", "Fill")}</Button>
    </div>
    <div className="xn-cu-mask">
      <img src={inputUrl(picture)} alt={l("要改的图片", "Picture to change")} onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
      {size && <canvas ref={canvas} width={size.width} height={size.height} aria-label={l("用鼠标或手指在这里涂", "Paint here with the mouse or a finger")}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); current.current = { size: width, erase: mode === "erase", points: [at(event)] }; redraw([...strokes, current.current]); }}
        onPointerMove={(event) => { if (!current.current) return; current.current.points.push(at(event)); redraw([...strokes, current.current]); }}
        onPointerUp={() => { const stroke = current.current; current.current = null; if (stroke) setStrokes((now) => [...now, stroke]); }} onPointerCancel={() => { current.current = null; redraw(strokes); }} />}
    </div>
    <p className="xn-cu-hint">{l("涂得比要改的东西稍大一点，接缝会更自然。", "Paint slightly beyond what you want to change; the seam blends better.")}</p>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </Dialog>;
}
