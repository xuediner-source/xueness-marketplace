/** For which base model: the ones here, the ones the studio draws with, and whatever the community makes LoRAs for right now. */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { ago, useTr } from "./i18n";
import type { SiteNews, SourceId, Target } from "./loraApi";
import { SOURCE_NAMES } from "./words";

const flat = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** "krea2" finds "Krea 2 Turbo"; every word has to be there. */
export const findTargets = (targets: readonly Target[], words: string): Target[] => { const wanted = words.trim().split(/\s+/u).map(flat).filter(Boolean); return targets.filter((row) => { const text = flat(`${row.name} ${row.file ?? ""}`); return wanted.every((word) => text.includes(word)); }); };
/** The one the user chose, else the first one on this computer, else the first. */
export const targetInForce = (targets: readonly Target[], chosen: string | null): Target | null => targets.find((row) => row.id === chosen) ?? targets.find((row) => row.group === "here") ?? targets[0] ?? null;

const GROUPS = [
  { id: "here", of: (row: Target) => row.group === "here", zh: "这台电脑上有的", en: "On this computer" }, { id: "studio", of: (row: Target) => row.group === "studio", zh: "画室能直接用的", en: "The studio can draw with these" },
  { id: "busy", of: (row: Target) => row.group === "community" && row.busy > 0, zh: "社区里正热的其他底模", en: "Other base models people are busy with" }, { id: "rest", of: (row: Target) => row.group === "community" && row.busy === 0, zh: "社区里的其他底模", en: "Other base models" },
] as const;

/** How new each site's list is, in one line. */
export function NewsLine({ news }: { news: Record<SourceId, SiteNews> }) {
  const { l } = useTr(), rows = (["civitai", "huggingface"] as const).map((id) => ({ id, ...news[id] }));
  return <>{rows.map((row) => row.at === null ? l(`${SOURCE_NAMES[row.id]} 连不上`, `${SOURCE_NAMES[row.id]} is away`) : row.live ? `${SOURCE_NAMES[row.id]} ${ago(row.at, l)}` : l(`${SOURCE_NAMES[row.id]} 连不上，用的是${ago(row.at, l)}的`, `${SOURCE_NAMES[row.id]} is away; this is from ${ago(row.at, l)}`)).join(" · ")}</>;
}

export function TargetPicker({ targets, value, news, loading, onChange, onRefresh }: { targets: readonly Target[]; value: Target; news: Record<SourceId, SiteNews>; loading: boolean; onChange(id: string): void; onRefresh(): void }) {
  const { l } = useTr(), id = useId(), box = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), opener = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false), [words, setWords] = useState(""), [at, setAt] = useState(0);
  const groups = useMemo(() => { const found = findTargets(targets, words); return GROUPS.map((group) => ({ ...group, rows: found.filter(group.of) })).filter((group) => group.rows.length); }, [targets, words]), rows = groups.flatMap((group) => group.rows), active = rows[Math.min(at, rows.length - 1)];
  const close = (back: boolean): void => { setOpen(false); setWords(""); if (back) opener.current?.focus(); }, take = (row: Target): void => { onChange(row.id); close(true); };
  useEffect(() => { if (open) { field.current?.focus(); setAt(Math.max(0, targets.findIndex((row) => row.id === value.id))); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- only when it opens
  useEffect(() => { if (open && active) document.getElementById(`${id}-${active.id}`)?.scrollIntoView({ block: "nearest" }); }, [open, active, id]);
  const key = (event: KeyboardEvent): void => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && rows.length) { event.preventDefault(); setAt((now) => (Math.min(now, rows.length - 1) + step + rows.length) % rows.length); }
    else if (event.key === "Enter" && active && !event.nativeEvent.isComposing) { event.preventDefault(); take(active); }
    else if (event.key === "Escape") { event.stopPropagation(); close(true); }
  };
  return <div ref={box} className="xn-cu-target" onBlur={(event) => { if (!box.current?.contains(event.relatedTarget as Node | null)) close(false); }}>
    <button ref={opener} type="button" className="xn-cu-target__open" aria-haspopup="listbox" aria-expanded={open} aria-label={l(`给哪个模型找 LoRA：${value.name}`, `For which model: ${value.name}`)} onClick={() => open ? close(true) : setOpen(true)}><span>{value.name}</span><ChevronDown size={14} aria-hidden="true" /></button>
    {open && <div className="xn-cu-target__list">
      <input ref={field} type="search" role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={active ? `${id}-${active.id}` : undefined} aria-label={l("搜底模", "Search base models")} placeholder={l("搜底模名字，比如 Illustrious", "Search, such as Illustrious")} value={words} onChange={(event) => { setWords(event.target.value); setAt(0); }} onKeyDown={key} />
      <div id={`${id}-list`} role="listbox" aria-label={l("底模", "Base models")} tabIndex={-1}>
        {groups.map((group) => <div key={group.id} role="group" aria-labelledby={`${id}-${group.id}-name`}><h4 id={`${id}-${group.id}-name`}>{l(group.zh, group.en)}</h4>
          {group.rows.map((row) => <button key={row.id} id={`${id}-${row.id}`} type="button" role="option" tabIndex={-1} aria-selected={row.id === value.id} data-active={row === active || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => take(row)}><span>{row.name}</span><small>{row.file ? l(`你的 ${row.file}`, `Your ${row.file}`) : row.group === "community" ? SOURCE_NAMES[row.sources[0]!] : ""}</small></button>)}</div>)}
        {!rows.length && <p className="xn-cu-hint">{l("没有这个名字的底模。换个写法试试。", "No base model goes by this name. Try another spelling.")}</p>}
      </div>
      <footer><small><NewsLine news={news} /></small><button type="button" className="xn-cu-icon" aria-label={l("现在重新问一次", "Ask again now")} title={l("现在重新问一次", "Ask again now")} disabled={loading} onClick={onRefresh}><RefreshCw size={14} className={loading ? "xn-cu-spin" : undefined} aria-hidden="true" /></button></footer>
    </div>}
  </div>;
}
