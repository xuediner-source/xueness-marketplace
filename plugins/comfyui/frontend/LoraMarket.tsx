/** LoRAs for the model the user has: what the community offers right now, and what already lies on this computer. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Files, Search, Trash2 } from "lucide-react";
import { Accounts } from "./AccountKey";
import { refusalText } from "./api";
import { gigabytes, useTr } from "./i18n";
import { Cover, licenceWords, LoraDetail } from "./LoraDetail";
import { loraApi, type LoraCard, type LoraRecord, type LoraSort, type SourceId, type Targets } from "./loraApi";
import { remember, showModels, useMemory, useStudio } from "./studio";
import { TargetPicker, targetInForce } from "./TargetPicker";
import { Button, Choice, IconButton, Notice, useAction, useLoad } from "./ui";
import { SOURCE_NAMES } from "./words";

export const count = (value: number, locale: "zh" | "en"): string => value < (locale === "zh" ? 10_000 : 1000) ? String(value) : locale === "zh" ? `${(value / 10_000).toFixed(1)} 万` : value < 1e6 ? `${(value / 1000).toFixed(1)}k` : `${(value / 1e6).toFixed(1)}M`;
/** Pages can overlap when the source's list moves; a card is shown once. */
export const joinCards = (before: readonly LoraCard[], more: readonly LoraCard[]): LoraCard[] => { const seen = new Set(before.map((row) => row.key)); return [...before, ...more.filter((row) => !seen.has(row.key) && !!seen.add(row.key))]; };

function useMarket(target: string | null, source: SourceId | null, q: string, sort: LoraSort) {
  const { locale } = useTr(), empty = { cards: [] as LoraCard[], next: null as string | null, hidden: 0, loading: true, error: null as string | null }, [state, setState] = useState(empty), abort = useRef<AbortController | null>(null), language = useRef(locale);
  language.current = locale;
  const read = useCallback(async (cursor: string | null): Promise<void> => {
    abort.current?.abort();
    if (!target || !source) return;
    const mine = abort.current = new AbortController();
    setState((now) => ({ ...now, loading: true, error: null, ...(cursor ? {} : { cards: [], next: null, hidden: 0 }) }));
    try {
      const page = await loraApi.market({ target, source, q, sort, ...(cursor ? { cursor } : {}) }, mine.signal);
      if (!mine.signal.aborted) setState((now) => ({ cards: joinCards(cursor ? now.cards : [], page.cards), next: page.next, hidden: (cursor ? now.hidden : 0) + page.hidden, loading: false, error: null }));
    } catch (cause) { if (!mine.signal.aborted) setState((now) => ({ ...now, loading: false, error: refusalText(cause, language.current) })); }
  }, [target, source, q, sort]);
  useEffect(() => { void read(null); return () => abort.current?.abort(); }, [read]);
  return { ...state, read };
}
/** What LoRAs can be looked for. The sites are asked by the backend; `refresh` has it ask again now. */
export function useTargets(deps: unknown[]) {
  const { locale } = useTr(), found = useLoad((signal) => loraApi.targets(false, signal), deps), [newer, setNewer] = useState<Targets | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => setNewer(null), [found.data]);
  const refresh = (): void => { setBusy(true); setError(null); loraApi.targets(true).then(setNewer, (cause) => setError(refusalText(cause, locale))).finally(() => setBusy(false)); };
  return { data: newer ?? found.data, error: error ?? found.error, loading: busy || found.loading, reload: found.reload, refresh };
}

function Card({ card, here, onOpen }: { card: LoraCard; here: boolean; onOpen(): void }) {
  const { l, locale } = useTr();
  return <button type="button" className="xn-cu-loracard" onClick={onOpen}>
    <Cover card={card} />
    <span><strong>{card.name}</strong><small>{card.author ? `${card.author} · ` : ""}{SOURCE_NAMES[card.source]}</small>
      <small>{l(`${count(card.downloads, locale)} 次下载`, `${count(card.downloads, locale)} downloads`)}{card.file && card.file.bytes > 0 ? ` · ${gigabytes(card.file.bytes)}` : ""}</small>
      <span className="xn-cu-marks">{here && <i data-tone="here">{l("已安装", "Installed")}</i>}{card.files.length > 1 && <i><Files size={11} aria-hidden="true" /> {l(`${card.files.length} 个文件`, `${card.files.length} files`)}</i>}<i>{licenceWords(card.licence, l)}</i>{card.account && <i data-tone="warn">{l("要登录下载", "Needs an account")}</i>}</span></span>
  </button>;
}

function Have({ record, onOpen, onRemoved }: { record: LoraRecord; onOpen(): void; onRemoved(): void }) {
  const { l } = useTr(), { models } = useStudio(), act = useAction(), [sure, setSure] = useState(false), nameOf = (id: string): string => models?.families.find((row) => row.id === id)?.name ?? id;
  const trust = record.trust === "reviewed" ? l("安全检查通过", "Passed safety check") : record.trust === "signed" ? l("自己承担风险安装", "Self-installed") : record.trust === "own" ? l("你自己练的", "Your own") : l("未做安全检查", "Not checked"), made = record.families.length ? record.families.map(nameOf).join(l("、", ", ")) : record.base;
  return <li>
    <div><strong>{record.name || record.file}</strong><small>{[made && l(`给 ${made}`, `For ${made}`), l(`强度 ${record.strength}`, `Strength ${record.strength}`), record.bytes > 0 && gigabytes(record.bytes), record.triggers.length > 0 && l(`触发词：${record.triggers.join("、")}`, `Trigger words: ${record.triggers.join(", ")}`)].filter(Boolean).join(" · ")}</small>
      <span className="xn-cu-marks"><i data-tone={record.trust === "reviewed" || record.trust === "own" ? undefined : "warn"} title={record.review ? `${record.review.model}: ${record.review.summary}` : record.signed ? record.signed.name : undefined}>{trust}</i></span>
      {act.error && <small role="alert">{act.error}</small>}</div>
    <div className="xn-cu-row">
      {sure ? <><span>{l("文件会被删掉，要移除吗？", "The file is deleted. Remove it?")}</span><Button kind="danger" busy={act.busy === "remove"} onClick={() => { void act.run("remove", async () => { await loraApi.remove(record.file); onRemoved(); }); }}>{l("移除", "Remove")}</Button><Button autoFocus onClick={() => setSure(false)}>{l("留着", "Keep it")}</Button></>
        : <><Button onClick={onOpen}>{record.trust === "unchecked" ? l("检查安全性", "Check safety") : l("查看", "Details")}</Button>{record.source !== "local" && <IconButton label={l(`移除 ${record.name || record.file}`, `Remove ${record.name || record.file}`)} onClick={() => setSure(true)}><Trash2 size={14} aria-hidden="true" /></IconButton>}</>}
    </div>
  </li>;
}

export function LoraMarket() {
  const { l } = useTr(), { status, reloadModels } = useStudio(), { loraTarget, loraSource, loraSearch } = useMemory(), [sort, setSort] = useState<LoraSort>("downloads"), [draft, setDraft] = useState(loraSearch), [opened, setOpened] = useState<{ card: LoraCard | null; file: string | null } | null>(null);
  const finished = status.downloads.filter((row) => row.state === "done").length, found = useTargets([status.engine.state, finished]), installed = useLoad((signal) => loraApi.installed(signal), [status.engine.state, status.installation?.root, finished]);
  const targets = found.data?.targets ?? [], target = targetInForce(targets, loraTarget), source = target ? target.sources.find((id) => id === loraSource) ?? target.sources[0] ?? null : null, market = useMarket(target?.id ?? null, source, loraSearch, sort), have = installed.data?.loras ?? [];
  useEffect(() => { const timer = setTimeout(() => { if (draft.trim() !== loraSearch) remember({ loraSearch: draft.trim() }); }, 450); return () => clearTimeout(timer); }, [draft, loraSearch]);
  const changed = (): void => { installed.reload(); reloadModels(); };
  if (!found.data) return found.error ? <Notice tone="error" action={<Button onClick={found.reload}>{l("重试", "Retry")}</Button>}>{found.error}</Notice> : <p className="xn-cu-hint" role="status">{l("正在问社区现在有哪些底模…", "Asking the community which base models there are…")}</p>;
  if (!target) return <Notice action={<Button onClick={() => showModels("t2i")}>{l("去挑模型", "Choose a model")}</Button>}>{l("现在没有能配 LoRA 的模型。", "There is no model yet that takes LoRAs.")}</Notice>;
  const record = opened ? have.find((row) => opened.card ? row.key === opened.card.key || opened.card.files.some((file) => file.key === row.key) : row.file === opened.file) ?? null : null;
  // A file is checked against the model it is for; one nobody knows against the model chosen above.
  const wanted = record && !opened?.card ? targets.find((row) => record.families.includes(row.id) && row.id === target.id) ?? targets.find((row) => record.families.includes(row.id)) ?? target : target;
  return <div className="xn-cu-loras">
    <p className="xn-cu-hint">{l("LoRA 是给画图模型加的小文件，让它学会一种画风、一个角色或一样东西。这里实时连着社区，不限题材，安装前只做病毒与代码注入检查。", "A LoRA is a small file that teaches a picture model a style, a character or a thing. Live from the community with no topic limits; installation only runs virus and injection checks.")}</p>
    <div className="xn-cu-loras__bar">
      <div><span>{l("给哪个模型找", "For which model")}</span><TargetPicker targets={targets} value={target} news={found.data.news} loading={found.loading} onChange={(id) => remember({ loraTarget: id })} onRefresh={found.refresh} /></div>
      {source && target.sources.length > 1 && <Choice label={l("来源", "Source")} value={source} options={target.sources.map((id) => ({ id, label: SOURCE_NAMES[id] }))} onChange={(id) => remember({ loraSource: id })} />}
      <input type="search" value={draft} maxLength={100} aria-label={l("搜索 LoRA", "Search LoRAs")} placeholder={l("搜画风、角色、物件，英文更好找", "Search a style, a character or a thing")} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") remember({ loraSearch: draft.trim() }); }} />
      <label><span>{l("排序", "Sort")}</span><select value={sort} onChange={(event) => setSort(event.target.value as LoraSort)}><option value="downloads">{l("下载最多", "Most downloaded")}</option><option value="likes">{l("最受喜欢", "Most liked")}</option><option value="newest">{l("最新", "Newest")}</option></select></label>
    </div>
    {found.error && <Notice tone="error">{found.error}</Notice>}
    {target.group === "studio" && <Notice action={<Button onClick={() => showModels("t2i")}>{l("去下载模型", "Get the model")}</Button>}>{l(`${target.name} 还没下载，装了 LoRA 也要先有它才能用。`, `${target.name} is not on this computer yet; its LoRAs need it.`)}</Notice>}
    {target.group === "community" && <Notice>{l(`「${target.name}」是社区的底模，这台电脑上没有叫这个名字的文件。可以先逛；要用的话，把底模放进 ComfyUI 的模型文件夹。`, `"${target.name}" is a base model of the community, and no file here goes by that name. You can look around; to use its LoRAs put the base model into ComfyUI's model folder.`)}</Notice>}
    <section aria-labelledby="xn-cu-loras-market"><h3 id="xn-cu-loras-market">{l("市场", "Market")}</h3>
      {market.hidden > 0 && <p className="xn-cu-hint">{l(`有 ${market.hidden} 个成人内容没有列出来。`, `${market.hidden} for adults were left out.`)}</p>}
      {market.cards.length > 0 && <ul className="xn-cu-loras__grid" aria-busy={market.loading}>{market.cards.map((card) => <li key={card.key}><Card card={card} here={have.some((row) => row.key === card.key || card.files.some((file) => file.key === row.key))} onOpen={() => setOpened({ card, file: null })} /></li>)}</ul>}
      {market.error ? <Notice tone="error" action={<Button onClick={() => { void market.read(market.cards.length ? market.next : null); }}>{l("重试", "Retry")}</Button>}>{market.error}</Notice>
        : market.loading ? <p className="xn-cu-hint" role="status">{l("正在找…", "Searching…")}</p>
        : !market.cards.length && <p className="xn-cu-hint" role="status"><Search size={13} aria-hidden="true" /> {loraSearch ? l("没找到。换个词，或换个来源试试。", "Nothing found. Try another word or another source.") : l("这个来源还没有给这个模型的 LoRA。", "This source has no LoRA for this model yet.")}</p>}
      {market.next && !market.error && <Button busy={market.loading} onClick={() => { void market.read(market.next); }}>{l("再看一些", "Show more")}</Button>}
    </section>
    <section aria-labelledby="xn-cu-loras-have"><h3 id="xn-cu-loras-have">{l("本机已有", "On this computer")}</h3>
      {installed.error && <Notice tone="error" action={<Button onClick={installed.reload}>{l("重试", "Retry")}</Button>}>{installed.error}</Notice>}
      {have.length ? <ul className="xn-cu-lorahave">{have.map((row) => <Have key={row.file} record={row} onOpen={() => setOpened({ card: null, file: row.file })} onRemoved={changed} />)}</ul> : !installed.error && <p className="xn-cu-hint">{installed.loading ? l("正在看…", "Looking…") : l("还没有 LoRA。", "No LoRA yet.")}</p>}
      {installed.data?.place && <p className="xn-cu-hint">{l("文件放在 ", "The files are in ")}<code>{installed.data.place}</code></p>}
      <Accounts />
    </section>
    {opened && (opened.card || record) && <LoraDetail card={opened.card} record={record} target={wanted} onChanged={changed} onClose={() => setOpened(null)} />}
  </div>;
}
