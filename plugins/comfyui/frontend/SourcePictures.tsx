/** Pictures and videos that go in: drop, paste or choose; and painting the part to redraw. */
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Brush, ImagePlus, Video, X } from "lucide-react";
import { inputUrl, upload, type Recipe, type Task } from "./api";
import { useTr } from "./i18n";
import { MaskPainter } from "./MaskPainter";
import { remember, useMemory, useStudio } from "./studio";
import { Button, IconButton, Notice, useAction } from "./ui";

const PICTURES = "image/png,image/jpeg,image/webp", VIDEOS = "video/mp4,video/quicktime,video/webm";

export function SourcePictures({ recipe, task, slots }: { recipe: Recipe | null; task: Task; /** How many a workflow of the user's own takes. */ slots?: { pictures: number; video: boolean } }) {
  const { l } = useTr(), { status } = useStudio(), { params, task: chosen } = useMemory(), act = useAction(), input = useRef<HTMLInputElement>(null), last = useRef<HTMLInputElement>(null), [over, setOver] = useState(false), [painting, setPainting] = useState(false);
  const images = params.images ?? [], takesVideo = slots ? slots.video : recipe?.takes.video === true, most = slots ? slots.pictures : chosen === null ? 4 : recipe?.pictures?.max ?? 0, on = status.engine.state === "running", room = takesVideo ? 1 : most;

  const add = (files: readonly File[]): void => {
    const wanted = files.filter((file) => takesVideo ? file.type.startsWith("video/") : file.type.startsWith("image/")).slice(0, room);
    if (!wanted.length || !on) return;
    void act.run("upload", async (signal) => {
      const names: string[] = [];
      for (const file of wanted) names.push((await upload(file, signal)).name);
      if (signal.aborted) return;
      remember((now) => ({ plan: null, params: takesVideo ? { ...now.params, video: names[0]! } : { ...now.params, images: [...(now.params.images ?? []), ...names].slice(-Math.max(1, room)), mask: "" } }));
    });
  };
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    // A picture pasted anywhere on the page is meant for this form, unless it goes into another field.
    const paste = (event: ClipboardEvent): void => { const files = [...event.clipboardData?.files ?? []]; if (files.length && !(event.target as HTMLElement).closest?.("dialog")) { event.preventDefault(); latest.current(files); } };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  const drop = (event: DragEvent): void => { event.preventDefault(); setOver(false); add([...event.dataTransfer.files]); };
  if (room === 0) return images.length ? <p className="xn-cu-hint">{l("这个任务不用图片，放进来的图先留着。", "This task takes no picture; yours is kept for later.")}</p> : null;

  return <div className="xn-cu-sources" data-over={over || undefined} data-empty={(!images.length && !params.video) || undefined} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
    {!takesVideo && images.map((name, index) => <figure key={name}>
      <img src={inputUrl(name)} alt={l(`图 ${index + 1}`, `Picture ${index + 1}`)} />
      {recipe?.takes.mask && params.mask && index === 0 && <img className="xn-cu-sources__mask" src={inputUrl(params.mask)} alt={l("涂过的地方", "Painted area")} />}
      <figcaption>{images.length > 1 ? l(`图 ${index + 1}`, `Picture ${index + 1}`) : null}</figcaption>
      <IconButton label={l(`拿掉图 ${index + 1}`, `Remove picture ${index + 1}`)} onClick={() => remember((now) => ({ plan: null, params: { ...now.params, images: images.filter((_, at) => at !== index), ...(index === 0 ? { mask: "" } : {}) } }))}><X size={13} aria-hidden="true" /></IconButton>
    </figure>)}
    {takesVideo && params.video && <figure><video src={inputUrl(params.video)} muted playsInline preload="metadata" aria-label={l("要放大的视频", "Video to upscale")} /><IconButton label={l("拿掉视频", "Remove the video")} onClick={() => remember((now) => ({ params: { ...now.params, video: "" } }))}><X size={13} aria-hidden="true" /></IconButton></figure>}
    {recipe?.takes.mask && images[0] && <Button icon={<Brush size={14} aria-hidden="true" />} onClick={() => setPainting(true)}>{params.mask ? l("重新涂", "Paint again") : l("涂出要重画的地方", "Paint the part to redraw")}</Button>}
    {recipe?.takes.lastImage && images[0] && (params.lastImage ? <figure><img src={inputUrl(params.lastImage)} alt={l("最后一帧", "Last frame")} /><figcaption>{l("最后一帧", "Last frame")}</figcaption><IconButton label={l("拿掉最后一帧", "Remove the last frame")} onClick={() => remember((now) => ({ params: { ...now.params, lastImage: "" } }))}><X size={13} aria-hidden="true" /></IconButton></figure>
      : <Button kind="quiet" icon={<ImagePlus size={14} aria-hidden="true" />} disabled={!on} onClick={() => last.current?.click()}>{l("加上最后一帧", "Add a last frame")}</Button>)}
    {(takesVideo ? !params.video : images.length < room) && <button type="button" className="xn-cu-sources__add" disabled={!on} onClick={() => input.current?.click()}>
      {takesVideo ? <Video size={16} aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}<span>{act.busy ? l("正在放进去…", "Adding…") : takesVideo ? l("放一段视频", "Add a video") : images.length ? l("再加一张", "Add another") : task === "t2i" && chosen === null && !slots ? l("放图片（可不放）", "Add a picture (optional)") : l("放一张图片", "Add a picture")}</span><small>{l("拖进来、粘贴，或点这里选", "Drop, paste or click")}</small>
    </button>}
    <input ref={input} type="file" hidden accept={takesVideo ? VIDEOS : PICTURES} multiple={room > 1} onChange={(event) => { add([...event.target.files ?? []]); event.target.value = ""; }} />
    <input ref={last} type="file" hidden accept={PICTURES} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void act.run("upload", async (signal) => { const { name } = await upload(file, signal); remember((now) => ({ params: { ...now.params, lastImage: name } })); }); }} />
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {painting && images[0] && <MaskPainter picture={images[0]} onClose={() => setPainting(false)} onDone={(mask) => { setPainting(false); remember((now) => ({ plan: null, params: { ...now.params, mask } })); }} />}
  </div>;
}
