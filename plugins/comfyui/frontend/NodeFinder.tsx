/** Find a node type by a few words, and a file field that takes pictures. */
import { useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { api, inputUrl, upload, type NodeSpec } from "./api";
import { useTr } from "./i18n";
import { Button, Dialog, Notice, useAction, useLoad } from "./ui";

const COMMON = ["ImageScaleBy", "LoraLoaderModelOnly", "ImageSharpen", "ImageBlend", "ImageStitch", "PreviewImage"];

export function NodeFinder({ onPick, onClose }: { onPick(spec: NodeSpec): void; onClose(): void }) {
  const { l } = useTr(), [query, setQuery] = useState(""), wanted = query.trim();
  const found = useLoad(async (signal) => wanted ? (await api.nodes(wanted, signal)).nodes : (await Promise.all(COMMON.map((name) => api.nodes(name, signal)))).flatMap((row, index) => row.nodes.filter((node) => node.name === COMMON[index])), [wanted]);
  return <Dialog title={l("加一个节点", "Add a node")} onClose={onClose}>
    <input type="search" className="xn-cu-search" data-autofocus value={query} aria-label={l("找节点", "Search nodes")} placeholder={l("英文关键词，例如 upscale、blend、mask", "Keywords, such as upscale, blend or mask")} onChange={(event) => setQuery(event.target.value)} />
    {found.error && <Notice tone="error">{found.error}</Notice>}
    {!wanted && <p className="xn-cu-hint">{l("常用的几个：", "Often used:")}</p>}
    <ul className="xn-cu-find">{found.data?.map((spec) => <li key={spec.name}><button type="button" onClick={() => onPick(spec)}><strong>{spec.title}</strong><code>{spec.name}</code>{spec.description && <span>{spec.description.split("\n")[0]!.slice(0, 160)}</span>}<small>{spec.category}{spec.paid ? l(" · 收费的在线服务", " · paid online service") : ""}</small></button></li>)}</ul>
    {found.data?.length === 0 && <p className="xn-cu-hint">{l("没有找到。换几个英文词试试；也可能要先装扩展。", "Nothing found. Try other words; it may also need an extension.")}</p>}
  </Dialog>;
}

/** A workflow input that names a file in ComfyUI's input folder. */
export function FileValue({ id, value, video, onChange }: { id: string; value: string; video: boolean; onChange(value: string): void }) {
  const { l } = useTr(), act = useAction(), input = useRef<HTMLInputElement>(null), own = value.startsWith("xueness/");
  return <div className="xn-cu-file">
    {own && (video ? <video src={inputUrl(value)} muted preload="metadata" aria-label={l("所选视频", "Chosen video")} /> : <img src={inputUrl(value)} alt={l("所选图片", "Chosen picture")} />)}
    <Button id={id} icon={<ImagePlus size={14} aria-hidden="true" />} busy={act.busy !== null} onClick={() => input.current?.click()}>{own ? l("换一个", "Change") : video ? l("选一段视频", "Choose a video") : l("选一张图片", "Choose a picture")}</Button>
    {!own && value && <small>{value}</small>}
    <input ref={input} type="file" hidden accept={video ? "video/mp4,video/quicktime,video/webm" : "image/png,image/jpeg,image/webp"} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void act.run("upload", async (signal) => onChange((await upload(file, signal)).name)); }} />
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </div>;
}
