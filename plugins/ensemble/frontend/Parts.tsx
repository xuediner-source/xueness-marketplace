/** The smaller parts of a bot's page: what it remembers, its skills, what it may do, and the choices about itself. */
import { useEffect, useState, type FormEvent } from "react";
import { Pencil, Pin, Plus, Trash2 } from "lucide-react";
import { LINES, MODES } from "../backend/src/drop";
import { api, type Bot, type BotPatch, type Look, type Memory, type Model, type Rights, type Skill, type View } from "./api";
import { Face } from "./Face";
import { AREAS, areaWords, LEVELS, type L, moment, rightWords } from "./words";

type Fail = (error: unknown) => void;
export function Memories({ bot, l, open, fail }: { bot: Bot; l: L; open(talk: string): void; fail: Fail }) {
  const [rows, setRows] = useState<Memory[] | null>(null), [text, setText] = useState(""), [editing, setEditing] = useState<Memory | null>(null), take = (work: Promise<{ memories: Memory[] }>): Promise<void> => work.then((next) => setRows(next.memories), fail);
  useEffect(() => { void take(api.memory(bot.id)); }, [bot.id, bot.memories]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (event: FormEvent): void => { event.preventDefault(); if (text.trim()) void take(api.remember(bot.id, { text })).then(() => setText("")); };
  return <section className="xn-ens-part"><p className="xn-ens-note">{l("它为这件工作记住的事，每次对话都带着。写错的可以改，不要的可以删；钉住的一定会带上。", "What it remembers for this job, carried into every conversation. Correct what is wrong, delete what you do not want; pinned ones always come along.")}</p>
    <form className="xn-ens-row" onSubmit={add}><input className="xn-ens-grow" maxLength={600} value={text} aria-label={l("要它记住什么", "Something to remember")} placeholder={l("告诉它一件要记住的事", "Tell it something to remember")} onChange={(event) => setText(event.target.value)} /><button type="submit" className="xn-ens-btn" disabled={!text.trim()}>{l("记住", "Remember")}</button></form>
    <ul className="xn-ens-list">{[...(rows ?? [])].reverse().sort((a, b) => Number(b.pinned) - Number(a.pinned)).map((row) => <li key={row.id} className="xn-ens-memory" data-pinned={row.pinned || undefined}>{editing?.id === row.id
      ? <form className="xn-ens-row" onSubmit={(event) => { event.preventDefault(); void take(api.remember(bot.id, { id: row.id, text: editing.text })).then(() => setEditing(null)); }}><input className="xn-ens-grow" autoFocus maxLength={600} value={editing.text} aria-label={l("修改这条记忆", "Edit this memory")} onChange={(event) => setEditing({ ...editing, text: event.target.value })} onKeyDown={(event) => { if (event.key === "Escape") setEditing(null); }} /><button type="submit" className="xn-ens-btn">{l("保存", "Save")}</button></form>
      : <div className="xn-ens-row"><p className="xn-ens-grow">{row.text}<small>{row.by === "bot" ? l("它自己记的", "noted by itself") : l("你告诉它的", "told by you")} · {moment(row.updatedAt, l)}{row.talk && <button type="button" className="xn-ens-link" onClick={() => open(row.talk!)}>{l("看当时的对话", "Open the conversation")}</button>}</small></p>
        <button type="button" className="xn-ens-icon" aria-pressed={row.pinned} title={row.pinned ? l("取消钉住", "Unpin") : l("钉住", "Pin")} aria-label={row.pinned ? l("取消钉住", "Unpin") : l("钉住", "Pin")} onClick={() => void take(api.remember(bot.id, { id: row.id, text: row.text, pinned: !row.pinned }))}><Pin size={14} aria-hidden="true" /></button>
        <button type="button" className="xn-ens-icon" title={l("修改", "Edit")} aria-label={l("修改", "Edit")} onClick={() => setEditing(row)}><Pencil size={14} aria-hidden="true" /></button>
        <button type="button" className="xn-ens-icon" title={l("删除", "Delete")} aria-label={l("删除", "Delete")} onClick={() => void take(api.forget(bot.id, row.id))}><Trash2 size={14} aria-hidden="true" /></button></div>}</li>)}</ul>
    {rows?.length === 0 && <p className="xn-ens-note">{l("还没有记忆。", "Nothing remembered yet.")}</p>}
  </section>;
}

const EMPTY: Skill = { slug: "", title: "", summary: "", instructions: "" };
export function Skills({ bot, l, save }: { bot: Bot; l: L; save(patch: BotPatch): Promise<boolean> }) {
  const [editing, setEditing] = useState<{ at: number; skill: Skill } | null>(null), put = (skill: Partial<Skill>): void => setEditing(editing && { ...editing, skill: { ...editing.skill, ...skill } });
  const keep = (event: FormEvent): void => { event.preventDefault(); if (!editing) return; const next = [...bot.skills]; next[editing.at] = editing.skill; void save({ skills: next }).then((done) => { if (done) setEditing(null); }); };
  const form = editing && <form className="xn-ens-form xn-ens-card" onSubmit={keep}>
    <label><span>{l("名字", "Name")}</span><input required maxLength={60} autoFocus value={editing.skill.title} onChange={(event) => put({ title: event.target.value })} /></label>
    {editing.skill.slug && <label><span>{l("短名：对话里叫它用的名字", "Short name: what it is called by in a conversation")}</span><input maxLength={40} value={editing.skill.slug} onChange={(event) => put({ slug: event.target.value })} /></label>}
    <label><span>{l("什么时候用", "When to use it")}</span><input maxLength={300} value={editing.skill.summary} placeholder={l("一句话，它靠这句判断要不要用", "One sentence; it decides by this")} onChange={(event) => put({ summary: event.target.value })} /></label>
    <label><span>{l("怎么做", "What to do")}</span><textarea required rows={8} maxLength={6000} value={editing.skill.instructions} onChange={(event) => put({ instructions: event.target.value })} /></label>
    <div className="xn-ens-row xn-ens-row--end"><button type="button" className="xn-ens-btn" onClick={() => setEditing(null)}>{l("取消", "Cancel")}</button><button type="submit" className="xn-ens-btn xn-ens-btn--main">{l("保存", "Save")}</button></div></form>;
  return <section className="xn-ens-part"><p className="xn-ens-note">{l("它自己的技能：把一件事的做法写下来，合适的时候它会先读再做。Xueness 里装的技能它也能用。", "Skills of its own: write down how something is done, and it reads that before doing it. The skills installed in Xueness work too.")}</p>
    <ul className="xn-ens-list">{bot.skills.map((skill, at) => <li key={skill.slug}>{editing?.at === at ? form : <div className="xn-ens-card xn-ens-row"><div className="xn-ens-grow"><h4>{skill.title}{skill.slug !== skill.title.toLowerCase() && <code>{skill.slug}</code>}</h4><p>{skill.summary}</p></div>
      <button type="button" className="xn-ens-icon" title={l("修改", "Edit")} aria-label={l(`修改「${skill.title}」`, `Edit “${skill.title}”`)} onClick={() => setEditing({ at, skill })}><Pencil size={15} aria-hidden="true" /></button>
      <button type="button" className="xn-ens-icon" title={l("删除", "Delete")} aria-label={l(`删除「${skill.title}」`, `Delete “${skill.title}”`)} onClick={() => { if (globalThis.confirm(l(`删除技能「${skill.title}」？`, `Delete the skill “${skill.title}”?`))) void save({ skills: bot.skills.filter((row) => row !== skill) }); }}><Trash2 size={15} aria-hidden="true" /></button></div>}</li>)}</ul>
    {editing && editing.at === bot.skills.length ? form : <button type="button" className="xn-ens-btn xn-ens-add" onClick={() => setEditing({ at: bot.skills.length, skill: EMPTY })}><Plus size={15} aria-hidden="true" />{l("写一个技能", "Write a skill")}</button>}
  </section>;
}

export function RightsPicker({ rights, l, change }: { rights: Rights; l: L; change(rights: Partial<Rights>): void }) {
  return <ul className="xn-ens-rights">{AREAS.map((area) => { const [name, about] = areaWords(area, l); return <li key={area}><div><strong>{name}</strong><p>{about}</p></div>
    <div className="xn-ens-choice" role="radiogroup" aria-label={name}>{LEVELS[area].map((right) => <button key={right} type="button" role="radio" aria-checked={rights[area] === right} data-right={right} onClick={() => change({ [area]: right })}>{rightWords(right, l)}</button>)}</div></li>; })}</ul>;
}
export function RightsPart({ bot, view, l, save }: { bot: Bot; view: View; l: L; save(patch: BotPatch): Promise<boolean> }) {
  const all = bot.servers === null, given = (id: string): boolean => all || bot.servers!.includes(id);
  return <section className="xn-ens-part"><RightsPicker rights={bot.rights} l={l} change={(rights) => void save({ rights: rights as Rights })} />
    <label className="xn-ens-allow"><span><strong>{l("允许这个机器人使用测地线", "Let this bot use Geodesic")}</strong><small>{l("它可以在你眼前的窗口里替你点和输入，包括你自己的浏览器。付款、发送、删除、登录仍先问你，密码仍由你自己输；运行命令照上面的设置，不会因此放开。没有人在跟它说话时（定时任务、别的机器人问它），动手前也先问你。", "It may click and type for you in the window in front of you, your own browser included. Paying, sending, deleting and signing in still ask you first, and passwords stay yours to type; commands stay as set above. When nobody is talking with it (a routine, or another bot asking), it asks before it starts.")}{!view.geodesic && <em>{l("测地线现在用不了：要在 Xueness 桌面版里，并且在插件管理里打开「测地线」。", "Geodesic cannot be used now: it needs the Xueness desktop app, and has to be on in the plugin manager.")}</em>}</small></span>
      <input type="checkbox" role="switch" checked={bot.geodesic} disabled={!view.geodesic && !bot.geodesic} onChange={(event) => void save({ geodesic: event.target.checked })} /></label>
    <p className="xn-ens-note">{l("「先问我」按 Xueness 平常的规矩来：会改东西的才停下来问，你可以只允许一次，也可以以后都允许。「不许」在任何权限模式下都不许。", "“Ask me first” follows Xueness's usual rules: it stops only before changing something, and you can allow that once or always. “Never” holds under every permission mode.")}</p>
    {bot.rights.connectors !== "never" && (view.servers.length ? <fieldset className="xn-ens-servers"><legend>{l("能用哪些连接器", "Connectors it may use")}</legend>{view.servers.map((server) => <label key={server.id} className="xn-ens-tick"><input type="checkbox" checked={given(server.id)} onChange={(event) => { const next = view.servers.map((row) => row.id).filter((id) => id === server.id ? event.target.checked : given(id)); void save({ servers: next.length === view.servers.length ? null : next }); }} /><span>{server.name}</span></label>)}</fieldset>
      : <p className="xn-ens-note">{l("现在没有能用的连接器。先在「连接器」里添加 MCP 服务，再到「设置 → Agent 访问」打开 MCP。", "No connector is available now. Add an MCP service under Connectors and switch MCP on in Settings → Agent access.")}</p>)}
  </section>;
}

const keyOf = (model: Pick<Model, "providerId" | "model">): string => JSON.stringify([model.providerId, model.model]);
export function ModelPicker({ value, models, l, change }: { value: Bot["model"]; models: Model[]; l: L; change(model: Bot["model"]): void }) {
  return <select value={value ? keyOf(value) : ""} onChange={(event) => { if (!event.target.value) { change(null); return; } const [providerId, model] = JSON.parse(event.target.value) as [string, string | null]; change({ providerId, model }); }}>
    <option value="">{l("跟着默认模型", "The default model")}{models[0] ? ` (${models[0].name})` : ""}</option>{models.map((row) => <option key={keyOf(row)} value={keyOf(row)}>{row.name}</option>)}</select>;
}
export function LookPicker({ look, l, change }: { look: Look; l: L; change(look: Look): void }) {
  return <div className="xn-ens-looks"><div role="radiogroup" aria-label={l("形状", "Shape")}>{MODES.map((mode, at) => <button key={mode.en} type="button" role="radio" aria-checked={look.field === at} title={l(mode.zh, mode.en)} aria-label={l(mode.zh, mode.en)} onClick={() => change({ ...look, field: at })}><Face look={{ field: at, line: look.line }} size={44} /></button>)}</div>
    <div role="radiogroup" aria-label={l("谱线颜色", "Spectral line")} className="xn-ens-lines">{LINES.map((line, at) => <button key={line.nm} type="button" role="radio" aria-checked={look.line === at} title={l(line.zh, line.en)} aria-label={l(line.zh, line.en)} style={{ ["--line" as string]: line.color }} onClick={() => change({ ...look, line: at })} />)}</div></div>;
}
