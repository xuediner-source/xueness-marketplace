/** Rules, then a text model, then the installation. Only a pass installs; where nobody judged, the user may sign for it. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Download, PenLine, ScanSearch } from "lucide-react";
import type { Download as Item, Models, Recipe, TextModel } from "./api";
import { toForm } from "./bench";
import { useTr } from "./i18n";
import { loraApi, type Finding, type LoraRecord, type LoraReview, type LoraUse, type Target } from "./loraApi";
import { modelKey } from "./modelKey";
import { currentMemory, remember, useMemory, useStudio } from "./studio";
import { ThoughtPanel } from "./ThoughtPanel";
import { thoughtApi, useOutcome, useThinking } from "./thoughts";
import { Button, Notice, useAction, useLoad } from "./ui";
import { DownloadRow } from "./ModelsView";

/** What may follow a review. A stop finding or a rejection never leads to signing, whatever the answer says. */
export function nextStep(review: Pick<LoraReview, "outcome" | "findings" | "signable">): "install" | "blocked" | "another" | "sign" {
  if (review.findings.some((row) => row.level === "stop")) return "blocked";
  return review.outcome === "pass" ? "install" : review.outcome === "none" && review.signable ? "sign" : "another";
}
/** Put a LoRA into the settings for the next picture; the ones already on stay when the model stays. */
export function withUse(recipe: Recipe | null, sameFamily: boolean, uses: readonly LoraUse[], use: LoraUse): LoraUse[] {
  return [...(sameFamily || !recipe ? uses.filter((row) => row.name !== use.name) : []).slice(-4), use];
}
/** Switches it on and goes to the Create page, with a recipe it fits: the one in use if that will do. `homes`: the families it is for. */
export function switchOn(models: Models | null, file: string, strength: number, homes: readonly string[]): void {
  const memory = currentMemory(), fits = (models?.recipes ?? []).filter((row) => row.takes.lora && row.kin.some((id) => homes.includes(id))), was = models?.recipes.find((row) => row.id === memory.recipe), pictures = fits.filter((row) => row.task === "t2i"), best = (rows: readonly Recipe[]): Recipe | undefined => rows.find((row) => row.id === models?.best[row.task]) ?? rows.find((row) => row.ready) ?? rows[0];
  // Drawing from words is what most people want to try it with.
  const recipe = fits.find((row) => row.id === memory.recipe) ?? best(pictures) ?? best(fits) ?? null;
  toForm({ view: "create", ...(recipe ? { task: recipe.task, recipe: recipe.id } : {}), params: { ...memory.params, loras: withUse(recipe, !!was?.kin.some((id) => homes.includes(id)), memory.params.loras ?? [], { name: file, strength }) } });
}
const baseName = (path: string): string => path.split(/[\\/]/u).at(-1)!;
/** The download this installation started, not an older one of the same name. */
export const downloadOf = (rows: readonly Item[], file: string, before: ReadonlySet<string>): Item | null => rows.findLast((row) => /(?:^|[\\/])loras(?:$|[\\/])/u.test(row.folder) && baseName(row.name) === baseName(file) && !before.has(row.id)) ?? null;

function Findings({ rows }: { rows: Finding[] }) {
  const { l, pick } = useTr(), words = { stop: l("不能装", "Stop"), care: l("要留意", "Take care"), fine: l("没问题", "Fine") }, order = ["stop", "care", "fine"];
  return <ul className="xn-cu-findings">{rows.toSorted((a, b) => order.indexOf(a.level) - order.indexOf(b.level)).map((row, index) => <li key={`${row.code} ${index}`} data-level={row.level}><b>{words[row.level]}</b><span>{pick(row.text)}</span></li>)}</ul>;
}

function Sign({ busy, onSign }: { busy: boolean; onSign(agreement: { version: string; name: string; accepted: boolean }): void }) {
  const { l, pick } = useTr(), { data, error, reload } = useLoad((signal) => loraApi.agreement(signal), []), [accepted, setAccepted] = useState(false), [name, setName] = useState(""), title = useId();
  if (!data) return error ? <Notice tone="error" action={<Button onClick={reload}>{l("重试", "Retry")}</Button>}>{error}</Notice> : <p className="xn-cu-hint" role="status">{l("正在拿协议…", "Fetching the agreement…")}</p>;
  return <form className="xn-cu-sign" aria-labelledby={title} onSubmit={(event) => { event.preventDefault(); if (accepted && name.trim() && !busy) onSign({ version: data.version, name: name.trim(), accepted }); }}>
    <h4 id={title}>{pick(data.title)}</h4>
    <ol>{data.points.map((point, index) => <li key={index}>{pick(point)}</li>)}</ol>
    <label><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /><span>{l("我看完了，风险我自己承担", "I have read this and take the risk myself")}</span></label>
    <label><span>{l("签名", "Your name")}</span><input value={name} maxLength={80} autoComplete="off" onChange={(event) => setName(event.target.value)} placeholder={l("写下你的名字", "Write your name")} /></label>
    <Button type="submit" kind="danger" busy={busy} disabled={!accepted || !name.trim()} icon={<PenLine size={14} aria-hidden="true" />}>{l("签字，自己承担风险安装", "Sign and install at my own risk")}</Button>
  </form>;
}

const Step = ({ mark, title, now = false, done = false, children }: { mark: number; title: string; now?: boolean; done?: boolean; children: ReactNode }) => <li data-now={now || undefined} data-done={done || undefined} aria-current={now ? "step" : undefined}><i aria-hidden="true">{mark}</i><div><h4>{title}</h4>{children}</div></li>;

/** `ask.key` comes from the market; `ask.file` already lies in the folder and only gets its review. `onLocked`: the site wants an account after all. */
export function ReviewSteps({ ask, target, record, strength, onReview, onChanged, onClose, onLocked }: { ask: { key: string } | { file: string }; target: Target; record: LoraRecord | null; strength: number | null; onReview(review: LoraReview): void; onChanged(): void; onClose(): void; onLocked(): void }) {
  const { l, pick, locale } = useTr(), { status, models, openModels } = useStudio(), { loraReviewer } = useMemory(), put = useAction(), local = "file" in ask, name = local ? ask.file : ask.key;
  // The review belongs to the service: closing this page stops nothing, and what came out is here when it is opened again.
  const look = useThinking(status, `review:${target.id}:${name}`.slice(0, 300)), found = useOutcome<{ review: LoraReview }>(look.thought), review = look.busy ? null : found?.result.review ?? null, [refused, setRefused] = useState<string[]>([]), [signing, setSigning] = useState(false), [started, setStarted] = useState<{ file: string; before: Set<string>; there: boolean } | null>(null);
  const known = status.textModels, chosenModel = known.find((row) => modelKey(row) === loraReviewer) ?? known.find((row) => modelKey(row) === modelKey(status.settings.textModel)) ?? known[0] ?? null;
  // After a rejection only a text model that has not rejected it yet can be asked.
  const open = known.filter((row) => !refused.includes(modelKey(row))), asked = refused.length ? open.find((row) => row === chosenModel) ?? open[0] ?? null : loraReviewer === "" ? null : chosenModel;
  const step = review ? nextStep(review) : null, verdict = useRef<HTMLDivElement>(null), picker = useRef<HTMLSelectElement>(null);
  const item = started ? downloadOf(status.downloads, started.file, started.before) : null, done = !!started && (started.there || item?.state === "done"), changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => { if (done) changed.current(); }, [done]);
  useEffect(() => { if (review) verdict.current?.scrollIntoView({ block: "nearest" }); }, [review]);

  const start = (): void => {
    setSigning(false); setStarted(null); put.clear();
    void look.start("review", record?.name || name.split(/[\\/:]/u).at(-1)!, { ...ask, target: target.id, textModel: asked && { providerId: asked.providerId, model: asked.model }, language: locale });
  };
  const told = useRef({ onReview, onLocked });
  told.current = { onReview, onLocked };
  useEffect(() => {
    if (!found) return;
    const by = found.ask.textModel as TextModel | null;
    if (found.result.review.outcome === "reject" && by) setRefused((now) => [...new Set([...now, modelKey(by)])]);
    told.current.onReview(found.result.review);
    if (local) changed.current();
  }, [found?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- one answer counts once
  const failed = look.thought?.state === "failed" ? look.thought : null;
  useEffect(() => {
    // Turned down in an earlier visit: those models are out here as well.
    const by = (failed?.error as { refusedBy?: TextModel[] } | null | undefined)?.refusedBy;
    if (by) setRefused((now) => [...new Set([...now, ...by.map((row) => modelKey(row))])]);
    if (failed?.open && failed.error?.code === "needs_account") told.current.onLocked();
  }, [failed?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- one failure counts once
  const install = (agreement?: { version: string; name: string; accepted: boolean }): void => {
    if (!review) return;
    const before = new Set(status.downloads.filter((row) => ["done", "failed", "cancelled"].includes(row.state)).map((row) => row.id));
    void put.run("install", async () => { const next = await loraApi.install({ review: review.id, ...(agreement ? { agreement } : {}) }); setSigning(false); if (look.thought) void thoughtApi.settle(look.thought.id).catch(() => undefined); setStarted({ file: next.file, before, there: next.started === 0 && !["waiting", "running", "checking"].includes(downloadOf(status.downloads, next.file, before)?.state ?? "") }); changed.current(); });
  };
  const file = record?.file ?? started?.file ?? (local ? ask.file : ""), ready = review?.outcome !== "reject" && (done || local && step === "install" || (!!record && record.trust !== "unchecked"));
  const use = (): void => { switchOn(models, file, record?.strength ?? strength ?? 1, record?.families.length ? record.families : [target.id]); onClose(); };
  const useButton = <Button kind="main" onClick={use}>{l("去创作页用它", "Use it on the Create page")}</Button>;
  const another = (): void => { setSigning(false); picker.current?.focus(); };

  return <ol className="xn-cu-steps">
    <Step mark={1} title={l("规则检查", "Rule check")} done={!!review} now={!review}>
      {review ? <Findings rows={review.findings} /> : <p className="xn-cu-hint">{l("看文件里有没有不该有的东西、和你的模型合不合。开始审查时一起做。", "Looks for things that do not belong in the file, and whether it fits your model. It runs when the review starts.")}</p>}
    </Step>
    <Step mark={2} title={l("文本模型审查", "Review by a text model")} done={review?.outcome === "pass"} now={!!review && step !== "install"}>
      <p className="xn-cu-hint">{l("选一个文本模型，让它看这个 LoRA 的说明和文件信息，通过了才能装。", "Pick a text model to read this LoRA's description and file facts. It has to pass before it can be installed.")}</p>
      <div className="xn-cu-row">
        <select ref={picker} aria-label={l("用哪个文本模型审查", "Text model for the review")} value={asked ? modelKey(asked) : ""} disabled={look.busy || (refused.length > 0 && !open.length)} onChange={(event) => remember({ loraReviewer: event.target.value })}>
          {known.map((row) => <option key={modelKey(row)} value={modelKey(row)} disabled={refused.includes(modelKey(row))}>{row.name}{refused.includes(modelKey(row)) ? l("（没让它通过）", " (rejected it)") : ""}</option>)}
          {!refused.length ? <option value="">{l("不用文本模型", "No text model")}</option> : !open.length && <option value="">{l("没有别的文本模型了", "No other text model")}</option>}
        </select>
        {!look.busy && <Button kind={step === "install" || step === "blocked" ? "plain" : "main"} icon={<ScanSearch size={14} aria-hidden="true" />} disabled={step === "blocked" || !!put.busy || (!!started && !done && item?.state !== "failed" && item?.state !== "cancelled") || (refused.length > 0 && !asked)} onClick={start}>{refused.length ? l("换这个文本模型再审", "Ask this one instead") : review ? l("再审一次", "Review again") : l("开始审查", "Start the review")}</Button>}
      </div>
      {look.busy && !look.thought?.turns && <p className="xn-cu-hint" role="status">{l("正在做规则检查…", "Checking the rules…")}</p>}
      {look.thought && (look.busy ? look.thought.state === "running" : look.thought.turns > 0) && <ThoughtPanel key={look.busy ? "now" : look.thought.id} thought={look.thought} compact />}
      {!look.busy && look.error && <Notice tone="error" onClose={look.clear}>{look.error}</Notice>}
      {(refused.length > 0 && !open.length || !known.length) && openModels && <Button kind="quiet" onClick={openModels}>{l("去添加文本模型", "Add a text model")}</Button>}
      <div ref={verdict} aria-live="polite">{review && <Notice tone={step === "install" ? "ok" : step === "sign" ? "warn" : "error"}>
        <strong>{step === "blocked" ? l("规则不允许装这个，签字也不行", "The rules do not allow this one; signing does not change that") : review.outcome === "pass" ? l("审查通过", "It passed") : review.outcome === "reject" ? l("没有通过，不能装", "It did not pass and can not be installed") : review.signable ? l("还没有人审过它", "Nobody has judged it yet") : l("这一个不能靠签字放行，要有文本模型审查通过", "A signature will not do for this one; a text model has to pass it")}{review.model ? ` · ${review.model}` : ""}</strong>
        {review.cause && <span>{pick(review.cause.text)}</span>}{review.summary && <span>{review.summary}</span>}
        {review.reasons.length > 0 && <ul className="xn-cu-reasons">{review.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
      </Notice>}</div>
      {step === "another" && <div className="xn-cu-row"><Button disabled={!open.length} onClick={another}>{l("换一个文本模型再审", "Ask another text model")}</Button></div>}
      {step === "sign" && !started && <div className="xn-cu-row"><Button onClick={another} disabled={!known.length}>{l("换一个文本模型", "Pick another text model")}</Button><Button aria-expanded={signing} onClick={() => setSigning((now) => !now)}>{local ? l("自己签字，继续用", "Sign for it myself and keep it") : l("自己签字安装", "Sign and install it myself")}</Button></div>}
      {signing && step === "sign" && !started && <Sign busy={put.busy === "install"} onSign={install} />}
    </Step>
    <Step mark={3} title={local ? l("使用", "Use it") : l("安装", "Install")} done={ready} now={step === "install" && !ready}>
      {put.error && <Notice tone="error" onClose={put.clear}>{put.error}</Notice>}
      {item && !done && <ul className="xn-cu-downloads"><DownloadRow item={item} /></ul>}
      {started && !item && !done && <p className="xn-cu-hint" role="status">{l("正在准备下载…", "Preparing the download…")}</p>}
      {ready ? <><p>{l("已经装好了。", "It is installed.")}</p>{useButton}</> : step === "install" && (!started || item?.state === "failed" || item?.state === "cancelled") ? <Button kind="main" busy={put.busy === "install"} icon={<Download size={14} aria-hidden="true" />} onClick={() => install()}>{l("安装", "Install")}</Button> : !started && <p className="xn-cu-hint">{local ? l("文件已经在这台电脑上，建议先审查再用。", "The file is already on this computer. Have it reviewed before you use it.") : l("审查通过以后才能安装。", "It can be installed once it has passed.")}</p>}
    </Step>
  </ol>;
}
