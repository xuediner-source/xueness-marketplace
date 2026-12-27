/** Making a bot: from a starting point or from nothing. Everything can be changed before it exists, and after. */
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { api, type Bot, type Look, type Rights, type Skill, type Template, type View } from "./api";
import { LookPicker, ModelPicker, RightsPicker } from "./Parts";
import { Face } from "./Face";
import type { L } from "./words";

const FIRST: Rights = { files: "ask", commands: "ask", web: "free", browser: "never", computer: "never", connectors: "ask", helpers: "never" };
/** The starting points, asked for once. */
let known: Promise<Template[]> | null = null;
export function useTemplates(): Template[] {
  const [rows, setRows] = useState<Template[]>([]);
  useEffect(() => { let here = true; (known ??= api.templates().then((reply) => reply.templates).catch((error) => { known = null; throw error; })).then((next) => { if (here) setRows(next); }, () => undefined); return () => { here = false; }; }, []);
  return rows;
}
export function TemplateGrid({ templates, english, l, pick }: { templates: Template[]; english: boolean; l: L; pick(template: Template | null): void }) {
  return <ul className="xn-ens-templates">{templates.map((row) => <li key={row.id}><button type="button" onClick={() => pick(row)}><Face look={row.look} size={52} /><strong>{english ? row.nameEn : row.name}</strong><span>{english ? row.summaryEn : row.summary}</span></button></li>)}
    <li><button type="button" onClick={() => pick(null)}><span className="xn-ens-blank" aria-hidden="true"><Plus size={20} /></span><strong>{l("从空白开始", "Start from nothing")}</strong><span>{l("自己写它管什么、怎么做。", "Write its job and how it works yourself.")}</span></button></li></ul>;
}

export function NewBot({ template, view, english, l, back, made, fail }: { template: Template | null; view: View; english: boolean; l: L; back(): void; made(id: string): void; fail(error: unknown): void }) {
  const free = (wanted: string): string => { let name = wanted; for (let at = 2; view.bots.some((bot) => bot.name === name); at += 1) name = `${wanted} ${at}`; return name; };
  const [name, setName] = useState(() => template ? free(english ? template.nameEn : template.name) : ""), [summary, setSummary] = useState(template ? english ? template.summaryEn : template.summary : ""), [instructions, setInstructions] = useState(template?.instructions ?? ""), [look, setLook] = useState<Look>(template?.look ?? { field: (view.bots.length * 3) % 5, line: (4 + view.bots.length * 3) % 7 }), [model, setModel] = useState<Bot["model"]>(null), [rights, setRights] = useState<Rights>({ ...FIRST, ...template?.rights }), [busy, setBusy] = useState(false);
  const skills: Skill[] = (template?.skills ?? []).map((row) => ({ slug: row.slug, title: english ? row.titleEn : row.title, summary: english ? row.summaryEn : row.summary, instructions: row.instructions }));
  const make = (event: FormEvent): void => { event.preventDefault(); setBusy(true); api.add({ name, summary, instructions, look, model, rights, skills }).then(({ id }) => made(id), (error) => { fail(error); setBusy(false); }); };
  return <div className="xn-ens-bot"><button type="button" className="xn-ens-back" onClick={back}><ArrowLeft size={15} aria-hidden="true" />{l("返回", "Back")}</button>
    <header><Face look={look} size={88} mood={busy ? "working" : "resting"} /><div className="xn-ens-grow"><h2>{name || l("新机器人", "A new bot")}</h2><p>{template ? english ? template.needsEn : template.needs : l("给它起名字，写清楚它管什么。以后随时能改。", "Name it and say what its job is. You can change it at any time.")}</p></div></header>
    {template && <div className="xn-ens-examples"><span>{l("做好以后可以这样说：", "Once it exists you can say:")}</span><ul>{(english ? template.examplesEn : template.examples).map((example) => <li key={example}>{example}</li>)}</ul></div>}
    <form className="xn-ens-form" onSubmit={make}>
      <label><span>{l("名字", "Name")}</span><input required autoFocus maxLength={40} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label><span>{l("一句话介绍", "In one sentence")}</span><input maxLength={200} value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
      <label><span>{l("说明：它管什么、怎么做、不做什么", "Instructions: its job, how it works, what it leaves alone")}</span><textarea className="xn-ens-long" rows={5} maxLength={12_000} value={instructions} placeholder={l("比如：你管家里的账单。每个月把 PDF 账单里的金额抄进表格，和上个月比，涨得多的告诉我。", "For example: you keep the household bills. Each month copy the amounts from the PDF bills into the table, compare them with last month and tell me what rose.")} onChange={(event) => setInstructions(event.target.value)} /></label>
      {template && skills.length > 0 && <p className="xn-ens-note">{l(`自带技能：${skills.map((row) => row.title).join("、")}。`, `It brings the skills ${skills.map((row) => row.title).join(" and ")}.`)}{l("模板的说明是英文写的，回答还是用你的语言。", " Answers come in your language.")}</p>}
      <label><span>{l("模型", "Model")}</span><ModelPicker value={model} models={view.models} l={l} change={setModel} /></label>
      <div className="xn-ens-field"><span>{l("样子", "Look")}</span><LookPicker look={look} l={l} change={setLook} /></div>
      <div className="xn-ens-field"><span>{l("能做什么", "What it may do")}</span><RightsPicker rights={rights} l={l} change={(next) => setRights({ ...rights, ...next })} /></div>
      <div className="xn-ens-row xn-ens-row--end"><button type="button" className="xn-ens-btn" onClick={back}>{l("取消", "Cancel")}</button><button type="submit" className="xn-ens-btn xn-ens-btn--main" disabled={busy || !name.trim()}>{l("做好了", "Make it")}</button></div>
    </form></div>;
}
