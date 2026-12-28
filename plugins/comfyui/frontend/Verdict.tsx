/**
 * After a picture: does it please? If not, the person says what is wrong, or nothing at all, and the text model looks at
 * the picture, changes the words and settings and has it drawn again. Every new picture asks the same, until one pleases.
 */
import { useState } from "react";
import { Check, RefreshCw, Square } from "lucide-react";
import { outputUrl, type Job, type Output } from "./api";
import { useEyes } from "./Eyes";
import { useTr } from "./i18n";
import { shrink, type SmallPicture } from "./pictureFacts";
import { useJobActions } from "./pieces";
import { useStudio } from "./studio";
import { useThinking } from "./thoughts";
import { Button, Notice } from "./ui";

/** A moment out of the middle of a clip; a model that sees pictures sees no clips. */
async function momentOf(blob: Blob): Promise<Blob> {
  const film = document.createElement("video"), url = URL.createObjectURL(blob);
  try {
    film.muted = true; film.src = url;
    await new Promise<void>((done, fail) => { film.onloadeddata = () => done(); film.onerror = () => fail(new Error("no film")); });
    await new Promise<void>((done) => { film.onseeked = () => done(); film.currentTime = film.duration * 0.45 || 0; });
    const canvas = document.createElement("canvas");
    canvas.width = film.videoWidth; canvas.height = film.videoHeight; canvas.getContext("2d")!.drawImage(film, 0, 0);
    return await new Promise<Blob>((done, fail) => { canvas.toBlob((made) => made ? done(made) : fail(new Error("not drawn")), "image/jpeg", 0.92); });
  } finally { URL.revokeObjectURL(url); }
}
/** What was drawn, small enough to be shown to a model; null when it can not be read any more. */
async function pictureOf(job: Job, index: number, output: Output): Promise<SmallPicture | null> {
  try { const reply = await fetch(outputUrl(job.id, index), { credentials: "same-origin" }); if (!reply.ok) return null; const blob = await reply.blob(); return await shrink(output.media === "video" ? await momentOf(blob) : blob); } catch { return null; }
}

export function Verdict({ job, index, output }: { job: Job; index: number; output: Output }) {
  const { l, locale } = useTr(), { status } = useStudio(), { pleased } = useJobActions(job), think = useThinking(status, "redo"), eyes = useEyes(), [no, setNo] = useState(false), [wish, setWish] = useState(""), [taking, setTaking] = useState(false), busy = taking || think.busy;
  const again = async (): Promise<void> => {
    setTaking(true);
    try {
      const picture = await pictureOf(job, index, output);
      const id = await think.start("plan", wish.trim() || job.title, { redo: job.id, wish: wish.trim(), language: locale, ...(picture ? { picture: { mime: picture.mime, data: picture.data } } : {}), ...eyes.choice });
      if (id) { setNo(false); setWish(""); }
    } finally { setTaking(false); }
  };
  if (busy) return <div className="xn-cu-verdict" role="status"><span>{taking ? l("正在取上一张图…", "Fetching the last picture…") : l("文本模型在看上一张，想怎么改。改好会自己接着画。", "The text model looks at the last picture and works out what to change; it is drawn again by itself.")}</span>{think.busy && <Button kind="quiet" icon={<Square size={12} aria-hidden="true" />} onClick={think.stop}>{l("停下", "Stop")}</Button>}</div>;
  if (job.pleased || !status.canThink) return null;
  return <div className="xn-cu-verdict">
    {no ? <form onSubmit={(event) => { event.preventDefault(); void again(); }}>
      <textarea rows={2} autoFocus value={wish} maxLength={2000} aria-label={l("哪里不满意", "What is not right")} placeholder={l("哪里不满意？可以不写。例如：太暗了，灯塔再大一点", "What is not right? You may leave it empty. Such as: too dark, and a larger lighthouse")} onChange={(event) => setWish(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void again(); } }} />
      <Button kind="main" type="submit" icon={<RefreshCw size={14} aria-hidden="true" />}>{l("再来一次", "Once more")}</Button><Button kind="quiet" onClick={() => setNo(false)}>{l("算了", "Never mind")}</Button></form>
      : <><strong>{l("这张满意吗？", "Does this one please you?")}</strong><Button icon={<Check size={14} aria-hidden="true" />} onClick={pleased}>{l("满意", "Yes")}</Button><Button onClick={() => setNo(true)}>{l("不满意", "No")}</Button></>}
    {think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
  </div>;
}
