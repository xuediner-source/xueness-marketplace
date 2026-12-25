/** One LoRA: what its page says, what the file really holds, and the way through the review to the installation. */
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { NeedsAccount } from "./AccountKey";
import { gigabytes, useTr } from "./i18n";
import { LoraFigure } from "./LoraFigure";
import { coverUrl, loraApi, type LoraCard, type LoraFacts, type LoraLicence, type LoraRecord, type Target } from "./loraApi";
import { ReviewSteps } from "./LoraReview";
import { Button, Dialog, Notice, useLoad } from "./ui";
import { SOURCE_NAMES } from "./words";

export const licenceWords = (licence: LoraLicence, l: (zh: string, en: string) => string): string => licence.commercial === "yes" ? l("可商用", "Commercial use") : licence.commercial === "no" ? l("不能商用", "No commercial use") : l("许可不明", "Licence unclear");
/** Addresses come from strangers; only an ordinary web page becomes a link. */
export const webPage = (address: string): string | null => { try { const url = new URL(address); return url.protocol === "https:" ? url.href : null; } catch { return null; } };

export function Cover({ card }: { card: Pick<LoraCard, "key" | "coverUrl"> }) {
  const [failed, setFailed] = useState(false);
  if (card.coverUrl && !failed) return <img className="xn-cu-loracover" src={coverUrl(card.key)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
  const seed = [...card.key].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 997, 7), row = (line: number): string => Array.from({ length: 41 }, (_, index) => { const x = index * 4, near = Math.exp(-(((x - 80) / 34) ** 2)); return `${index ? "L" : "M"}${x} ${(24 + line * 12 - near * 15 * Math.sin(index / 3 + seed + line * 0.8)).toFixed(1)}`; }).join("");
  return <svg className="xn-cu-loracover" viewBox="0 0 160 120" aria-hidden="true">{Array.from({ length: 7 }, (_, line) => <path key={line} d={row(line)} />)}</svg>;
}

export function LoraDetail({ card, record, target, onChanged, onClose }: { card: LoraCard | null; record: LoraRecord | null; target: Target; onChanged(): void; onClose(): void }) {
  const { l } = useTr(), [facts, setFacts] = useState<LoraFacts | null>(null), [key, setKey] = useState(card?.key ?? ""), full = useLoad(async (signal) => key ? (await loraApi.card(key, signal)).card : null, [key]);
  // The list knows less than the page itself: its words, the size and whether an account is needed come a moment later.
  const shown = full.data?.key === key ? full.data : card, from = shown ?? record!, page = webPage(from.page), triggers = from.triggers.length ? from.triggers : facts?.meta.triggers ?? [], bytes = shown ? shown.file?.bytes ?? 0 : record?.bytes ?? 0, base = shown?.base || record?.base || "";
  const files = card?.files ?? [], mine = record && (!card || record.key === key) ? record : null, site = shown && (shown.source === "civitai" || shown.source === "huggingface") ? shown.source : null, loaded = !card || full.data?.key === key;
  return <Dialog wide title={card ? card.name : from.name} onClose={onClose}>
    <div className="xn-cu-lora">
      <div className="xn-cu-lora__head">
        {card && <Cover card={card} />}
        <dl className="xn-cu-lora__facts">
          <div><dt>{l("作者", "Author")}</dt><dd>{from.author || l("没写", "Not given")}</dd></div>
          <div><dt>{l("给谁用", "Made for")}</dt><dd>{target.name}{base && base !== target.name ? ` · ${base}` : ""}</dd></div>
          <div><dt>{l("触发词", "Trigger words")}</dt><dd>{triggers.length ? <>{triggers.map((word, index) => <span key={index}>{index > 0 && l("、", ", ")}<code>{word}</code></span>)}<br /><small className="xn-cu-hint">{l("画图时没写的话，会自动补上第一个", "If none of them is in your text, the first is added when drawing")}</small></> : l("没写", "Not given")}</dd></div>
          <div><dt>{l("许可", "Licence")}</dt><dd>{from.licence.name ? `${from.licence.name} · ` : ""}{licenceWords(from.licence, l)}</dd></div>
          {bytes > 0 && <div><dt>{l("大小", "Size")}</dt><dd>{gigabytes(bytes)}</dd></div>}
          <div><dt>{l("来自", "From")}</dt><dd>{from.source === "local" ? l("你自己放进来的", "You put it there yourself") : from.source === "own" ? l("你自己练的", "You trained it") : page ? <a href={page} target="_blank" rel="noreferrer">{l(`在 ${SOURCE_NAMES[from.source]} 看原页面`, `See its page on ${SOURCE_NAMES[from.source]}`)}<ExternalLink size={11} aria-hidden="true" /></a> : SOURCE_NAMES[from.source]}</dd></div>
        </dl>
      </div>
      {files.length > 1 && <label className="xn-cu-lora__file"><span>{l(`这一页有 ${files.length} 个文件，要哪个`, `This page has ${files.length} files; which one`)}</span><select value={key} onChange={(event) => { setKey(event.target.value); setFacts(null); }}>{!files.some((file) => file.key === key) && <option value={key}>{card!.name}</option>}{files.map((file) => <option key={file.key} value={file.key}>{file.name}</option>)}</select></label>}
      {shown?.summary && <section aria-label={l("作者的说明", "The author's words")}><p className="xn-cu-lora__words" tabIndex={0}>{shown.summary}</p></section>}
      {facts && facts.blocks.length > 0 && <LoraFigure facts={facts} />}
      {card && full.error ? <Notice tone="error" action={<Button onClick={full.reload}>{l("重试", "Retry")}</Button>}>{full.error}</Notice> : !loaded ? <p className="xn-cu-hint" role="status">{l("正在看它的页面…", "Reading its page…")}</p>
        : shown?.account ? site ? <NeedsAccount site={site} page={page} onReady={full.reload} /> : <Notice tone="warn">{l("这个要登录来源网站才能下载。请在它的网页下载后放进 LoRA 文件夹，再回来补一次审查。", "Its site only gives the file to signed-in accounts. Download it on its page, put it into the LoRA folder and have it reviewed here.")}</Notice>
        : shown && !shown.file ? <Notice tone="warn">{l("这一页没有能用的 LoRA 文件。", "This page has no LoRA file that can be used.")}</Notice>
        : <ReviewSteps key={key || record!.file} ask={card ? { key } : { file: record!.file }} target={target} record={mine} strength={shown?.strength ?? null} onReview={(review) => setFacts(review.facts)} onChanged={onChanged} onClose={onClose} onLocked={full.reload} />}
    </div>
  </Dialog>;
}
