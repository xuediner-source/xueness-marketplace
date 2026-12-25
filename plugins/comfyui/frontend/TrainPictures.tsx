/** The pictures of a collection with their words: drop, paste or choose; a model can write the words. */
import { useEffect, useRef, useState, type DragEvent } from "react";
import { ImagePlus, ScanSearch, Square, X } from "lucide-react";
import { useEyes } from "./Eyes";
import { useTr } from "./i18n";
import { shrink } from "./pictureFacts";
import { trainApi, trainPictureUrl, type TrainDetail, type TrainPicture } from "./trainApi";
import { prepare, withWords } from "./preparePicture";
import { Bar, Button, IconButton, Notice, useAction } from "./ui";

const KINDS = "image/png,image/jpeg,image/webp,.txt", FIRST = 8;

function Card({ set, picture, trouble, locked, onChanged }: { set: string; picture: TrainPicture; trouble: string[]; locked: boolean; onChanged(): void }) {
  const { l } = useTr(), [draft, setDraft] = useState<string | null>(null), act = useAction(), name = picture.name || picture.id;
  const save = (): void => { if (draft === null) return; const words = draft; setDraft(null); if (words.trim() !== picture.caption) void act.run("save", async () => { await trainApi.describe(set, picture.id, words.trim()); onChanged(); }); };
  return <li data-out={picture.refused || undefined}>
    <div className="xn-cu-trainpic__picture"><img src={trainPictureUrl(set, picture.id)} alt={name} title={name} loading="lazy" /><IconButton label={l(`拿掉 ${name}`, `Take out ${name}`)} disabled={locked || act.busy !== null} onClick={() => { void act.run("drop", async () => { await trainApi.drop(set, picture.id); onChanged(); }); }}><X size={14} aria-hidden="true" /></IconButton></div>
    <textarea rows={3} value={draft ?? picture.caption} maxLength={2000} disabled={locked || act.busy === "drop"} aria-label={l(`${name} 的说明`, `Caption of ${name}`)} placeholder={l("图里有什么，用英文写最准", "What is in the picture")} onChange={(event) => setDraft(event.target.value)} onBlur={save} />
    {trouble.length > 0 && <small>{trouble.join(l("、", ", "))}</small>}{act.error && <small role="alert">{act.error}</small>}
  </li>;
}

export function TrainPictures({ detail, locked, onChanged }: { detail: TrainDetail; locked: boolean; onChanged(): void }) {
  const { l } = useTr(), { set, findings } = detail, adding = useAction(), writing = useAction(), input = useRef<HTMLInputElement>(null), eyes = useEyes(), [over, setOver] = useState(false), [done, setDone] = useState({ at: 0, of: 0 }), [skipped, setSkipped] = useState<string[]>([]), [all, setAll] = useState(false);
  const bare = set.pictures.filter((row) => !row.caption && !row.refused), busy = adding.busy !== null || writing.busy !== null;
  const marks: Readonly<Record<string, string>> = { refused: l("不能用来练", "May not be used"), copies: l("和别的图几乎一样", "Nearly a copy"), small: l("太小", "Small"), blurred: l("不清楚", "Blurred"), marked: l("有水印或标志", "Watermark or logo") };
  const troubleOf = (id: string): string[] => findings.flatMap((row) => marks[row.code] && row.pictures?.includes(id) ? [marks[row.code]!] : []);

  // Many pictures make a long page: at first only some are shown, those with something wrong before the others.
  const some = set.pictures.length > FIRST + 2 && !all ? set.pictures.toSorted((a, b) => Number(troubleOf(b.id).length > 0) - Number(troubleOf(a.id).length > 0)).slice(0, FIRST) : set.pictures;

  const add = (files: readonly File[]): void => {
    if (locked || !files.length) return;
    setSkipped([]);
    void adding.run("add", async (signal) => {
      const rows = await withWords(files), lost = files.filter((file) => !/\.txt$/iu.test(file.name) && !rows.some((row) => row.file === file)).map((file) => file.name);
      setDone({ at: 0, of: rows.length });
      for (const { file, caption } of rows) {
        if (signal.aborted) break;
        const ready = await prepare(file).catch(() => null);
        // One that can not be opened is named at the end; the others go on.
        if (!ready) lost.push(file.name); else { await trainApi.add(set.id, ready.blob, { name: file.name, width: ready.width, height: ready.height, hash: ready.hash, sharp: ready.sharp, caption }, signal); if (!signal.aborted) onChanged(); }
        setDone((now) => ({ ...now, at: now.at + 1 }));
      }
      setSkipped(lost);
    });
  };
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    const paste = (event: ClipboardEvent): void => { const files = [...event.clipboardData?.files ?? []]; if (files.length && !document.querySelector("dialog[open]")) { event.preventDefault(); latest.current(files); } };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  const write = (rows: readonly TrainPicture[], again: boolean): void => {
    setDone({ at: 0, of: rows.length });
    void writing.run("write", async (signal) => {
      for (const row of rows) {
        if (signal.aborted) return;
        const response = await fetch(trainPictureUrl(set.id, row.id), { signal, credentials: "same-origin" }), small = await shrink(await response.blob());
        await trainApi.caption(set.id, row.id, { picture: { mime: small.mime, data: small.data }, over: again, ...eyes.choice }, signal);
        if (signal.aborted) return;
        onChanged(); setDone((now) => ({ ...now, at: now.at + 1 }));
      }
    });
  };
  const drop = (event: DragEvent): void => { event.preventDefault(); setOver(false); add([...event.dataTransfer.files]); };

  return <div className="xn-cu-trainpics" data-over={over || undefined} onDragOver={(event) => { if (locked) return; event.preventDefault(); setOver(true); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false); }} onDrop={drop}>
    {!locked && <button type="button" className="xn-cu-sources__add" data-empty={!set.pictures.length || undefined} disabled={busy} onClick={() => input.current?.click()}><ImagePlus size={16} aria-hidden="true" /><span>{set.pictures.length ? l("再加一些图片", "Add more pictures") : l("放图片进来", "Add pictures")}</span><small>{l("拖进来、粘贴，或点这里选；有同名 .txt 说明的可以一起放", "Drop, paste or click; captions in .txt files of the same name can come along")}</small></button>}
    <input ref={input} type="file" hidden multiple accept={KINDS} onChange={(event) => { add([...event.target.files ?? []]); event.target.value = ""; }} />
    {busy && done.of > 0 && <div className="xn-cu-trainpics__work" role="status"><span>{adding.busy ? l(`正在放图片 ${done.at} / ${done.of}`, `Adding pictures, ${done.at} of ${done.of}`) : l(`正在写说明 ${done.at} / ${done.of}`, `Writing captions, ${done.at} of ${done.of}`)}</span><Bar value={done.at} max={done.of} label={adding.busy ? l("放图片", "Adding") : l("写说明", "Writing")} /><Button icon={<Square size={12} aria-hidden="true" />} onClick={adding.busy ? adding.stop : writing.stop}>{l("停下", "Stop")}</Button></div>}
    {(adding.error ?? writing.error) && <Notice tone="error" onClose={() => { adding.clear(); writing.clear(); }}>{adding.error ?? writing.error}</Notice>}
    {skipped.length > 0 && <Notice tone="warn" onClose={() => setSkipped([])}>{l(`这些打不开，没有放进来：${skipped.join("、")}`, `These could not be opened and were left out: ${skipped.join(", ")}`)}</Notice>}
    {set.pictures.length > 0 && !locked && <div className="xn-cu-trainpics__words">
      <p className="xn-cu-hint">{l("每张图要一句说明。写出来的东西以后可以换，没写的就会学进 LoRA。", "Every picture needs a sentence. What it names can change later; what it leaves out becomes the LoRA.")}</p>
      {eyes.picker}
      {eyes.ready && <div className="xn-cu-row"><Button kind={bare.length ? "main" : "plain"} disabled={busy || !bare.length} icon={<ScanSearch size={14} aria-hidden="true" />} onClick={() => write(bare, false)}>{bare.length ? l(`自动写说明（${bare.length} 张）`, `Write captions (${bare.length})`) : l("说明都有了", "All have captions")}</Button>{bare.length < set.pictures.length && <Button kind="quiet" disabled={busy} onClick={() => write(set.pictures, true)}>{l("全部重写", "Write all again")}</Button>}</div>}
    </div>}
    {set.pictures.length > 0 && <ul className="xn-cu-trainpic">{some.map((picture) => <Card key={picture.id} set={set.id} picture={picture} trouble={troubleOf(picture.id)} locked={locked || writing.busy !== null} onChanged={onChanged} />)}</ul>}
    {set.pictures.length > FIRST + 2 && <Button kind="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? l("收起来", "Show fewer") : l(`看全部 ${set.pictures.length} 张`, `Show all ${set.pictures.length}`)}</Button>}
  </div>;
}
