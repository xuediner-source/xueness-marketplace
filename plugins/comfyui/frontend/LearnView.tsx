/** Lessons, examples, the settings in plain words, and common errors. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import type { Making, ParamKey } from "./api";
import { grains, sigma } from "./diffusion";
import { applyExample, EXAMPLES, type Example } from "./examples";
import { useTr } from "./i18n";
import { LESSON_GROUPS, LESSONS, type Block } from "./lessons";
import { fitSentence } from "./modelWords";
import { remember, showModels, useMemory, useStudio } from "./studio";
import { TROUBLES } from "./troubles";
import { Button } from "./ui";
import { PARAM_WORDS, TASK_WORDS } from "./words";

const READ = "xueness.comfyui.lessons-read.v1";
const readLessons = (): string[] => { try { const value: unknown = JSON.parse(localStorage.getItem(READ) ?? "[]"); return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; } catch { return []; } };

/** An example's own cloud, half settled: no sample pictures, because none were made with it. */
function Cloud({ name }: { name: string }) {
  const path = useMemo(() => { const noise = sigma(0.72), keep = Math.sqrt(1 - noise * noise); return grains(name, 260).map((grain) => `M${(60 + (keep * grain.x * 30 + noise * grain.nx * 26)).toFixed(1)} ${(34 + (keep * grain.y * 26 + noise * grain.ny * 14)).toFixed(1)}h.01`).join(""); }, [name]);
  return <svg className="xn-cu-cloud xn-ph-dark" viewBox="0 0 120 68" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d={path} /></svg>;
}
export function ExampleCard({ example }: { example: Example }) {
  const { l, pick, locale } = useTr();
  return <button type="button" className="xn-cu-example" onClick={() => applyExample(example, locale)}><Cloud name={example.id} /><strong>{pick(example.title)}</strong><span>{pick(example.request) || pick(example.note)}</span><small>{pick(TASK_WORDS[example.task].name)}{pick(example.request) ? ` · ${pick(example.note)}` : ""}</small><em>{l("套用", "Use it")}<ArrowRight size={12} aria-hidden="true" /></em></button>;
}

/** The recommendation for each task on this very computer, instead of a table that ages. */
function Suits({ tasks }: { tasks: readonly Making[] }) {
  const { l, pick } = useTr(), { models } = useStudio();
  if (!models) return <p className="xn-cu-hint">{l("正在看这台电脑…", "Looking at this computer…")}</p>;
  return <div className="xn-cu-table"><table><thead><tr><th scope="col">{l("要做什么", "To make")}</th><th scope="col">{l("推荐", "Recommended")}</th><th scope="col">{l("在你的电脑上", "On your computer")}</th></tr></thead><tbody>{tasks.map((task) => { const row = models.recipes.find((item) => item.id === models.advice[task].best); return <tr key={task}><th scope="row">{pick(TASK_WORDS[task].name)}</th><td>{row ? <button type="button" className="xn-cu-textlink" onClick={() => showModels(task)}>{models.families.find((item) => item.id === row.family)?.name}</button> : l("没有", "None")}</td><td>{row && fitSentence(row, models.machine, l)}</td></tr>; })}</tbody></table></div>;
}

function View({ block }: { block: Block }) {
  const { pick } = useTr();
  if ("h" in block) return <h4>{pick(block.h)}</h4>;
  if ("p" in block) return <p>{pick(block.p)}</p>;
  if ("tip" in block) return <p className="xn-cu-tip">{pick(block.tip)}</p>;
  if ("steps" in block) return <ol>{block.steps.map((step) => <li key={step.en}>{pick(step)}</li>)}</ol>;
  if ("pairs" in block) return <dl>{block.pairs.map(([name, text]) => <div key={name.en}><dt>{pick(name)}</dt><dd>{pick(text)}</dd></div>)}</dl>;
  if ("suits" in block) return <Suits tasks={block.suits} />;
  if ("examples" in block) return <div className="xn-cu-examples">{EXAMPLES.filter((row) => block.examples.includes(row.id)).map((row) => <ExampleCard key={row.id} example={row} />)}</div>;
  if ("go" in block) return <Button kind="plain" onClick={() => remember({ view: block.go.view ?? "create", ...(block.go.view === "loras" ? { loraTab: block.go.train ? "train" as const : "market" as const, trainSet: null } : {}), ...(block.go.drawer === "settings" ? { settings: true } : block.go.drawer ? { board: "draft" as const, stage: null, bench: block.go.drawer } : {}) })}>{pick(block.go.label)}</Button>;
  return <div className="xn-cu-table"><table><thead><tr>{block.table.head.map((cell) => <th key={cell.en} scope="col">{pick(cell)}</th>)}</tr></thead><tbody>{block.table.rows.map((row) => <tr key={row[0]!.en}>{row.map((cell, index) => index ? <td key={cell.en + index}>{pick(cell)}</td> : <th key={cell.en} scope="row">{pick(cell)}</th>)}</tr>)}</tbody></table></div>;
}

export function LearnView() {
  const { l, pick } = useTr(), { lesson } = useMemory(), [read, setRead] = useState(readLessons), top = useRef<HTMLHeadingElement>(null), open = LESSONS.find((row) => row.id === lesson), at = open ? LESSONS.indexOf(open) : -1;
  const go = (id: string | null): void => remember({ lesson: id });
  useEffect(() => { if (lesson) { top.current?.focus(); top.current?.scrollIntoView({ block: "start" }); } }, [lesson]);
  const done = (id: string): void => { const next = [...new Set([...read, id])]; setRead(next); try { localStorage.setItem(READ, JSON.stringify(next)); } catch { /* it holds for this visit */ } };
  const pages = [["examples", l("示例", "Examples"), l(`${EXAMPLES.length} 个，点一下就能套用`, `${EXAMPLES.length} to use with one click`)], ["settings", l("设置说明", "Settings explained"), l("每个参数的大白话解释", "Every setting in plain words")], ["troubles", l("出错了怎么办", "Troubleshooting"), l(`${TROUBLES.length} 种常见问题`, `${TROUBLES.length} common problems`)]] as const, page = open || pages.some(([id]) => id === lesson);
  const back = <button type="button" className="xn-cu-back" onClick={() => go(null)}><ArrowLeft size={14} aria-hidden="true" />{l("全部教程", "All lessons")}</button>;

  const examples = <article className="xn-cu-lesson xn-cu-lesson--wide">{back}<header><h3 ref={lesson === "examples" ? top : undefined} tabIndex={-1}>{l("示例", "Examples")}</h3><p>{l("点一下就填进创作台，不会马上开始画。", "One click fills the form; nothing is drawn yet.")}</p></header><div className="xn-cu-examples">{EXAMPLES.map((row) => <ExampleCard key={row.id} example={row} />)}</div></article>;
  const content = open ? <article className="xn-cu-lesson">{back}<header><h3 ref={top} tabIndex={-1}>{pick(open.title)}</h3><p>{pick(open.lead)}</p></header>{open.blocks.map((block, index) => <View key={index} block={block} />)}
    <footer>{LESSONS[at - 1] ? <Button icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={() => go(LESSONS[at - 1]!.id)}>{pick(LESSONS[at - 1]!.title)}</Button> : <span />}{LESSONS[at + 1] ? <Button kind="main" onClick={() => { done(open.id); go(LESSONS[at + 1]!.id); }}>{l("下一课：", "Next: ")}{pick(LESSONS[at + 1]!.title)}</Button> : <Button kind="main" onClick={() => { done(open.id); remember({ view: "create", lesson: null }); }}>{l("去画一张", "Make something")}</Button>}</footer></article>
    : lesson === "settings" ? <article className="xn-cu-lesson">{back}<header><h3 ref={top} tabIndex={-1}>{l("每个设置是什么意思", "What every setting means")}</h3><p>{l("默认值都是配好的。想知道某一项有什么用，就固定种子，只改它。", "The defaults suit each model. To see what one does, keep the seed and change only that.")}</p></header>
    <dl>{(Object.entries(PARAM_WORDS) as [ParamKey, (typeof PARAM_WORDS)[ParamKey]][]).map(([key, word]) => <div key={key}><dt>{pick(word!.name)}</dt><dd>{pick(word!.hint)}</dd></div>)}</dl></article>
    : lesson === "troubles" ? <article className="xn-cu-lesson">{back}<header><h3 ref={top} tabIndex={-1}>{l("出错了怎么办", "When something goes wrong")}</h3><p>{l("先看它像哪一种。大多数问题只要一两步。", "Find the one it looks like. Most take a step or two.")}</p></header>
    {TROUBLES.map((row) => <details key={row.id} className="xn-cu-trouble"><summary><strong>{pick(row.title)}</strong><small>{pick(row.looks)}</small></summary><p>{pick(row.why)}</p><ol>{row.fix.map((step) => <li key={step.en}>{pick(step)}</li>)}</ol></details>)}</article> : examples;

  // With room the list stays beside the page, which then opens on the examples; without, one replaces the other.
  return <div className="xn-cu-learn" data-page={page || undefined}><nav className="xn-cu-learn__list" aria-label={l("全部教程", "All lessons")}>
    <ul className="xn-cu-learn__quick">{pages.map(([id, name, text]) => <li key={id}><button type="button" aria-current={lesson === id || !page && id === "examples" ? "page" : undefined} onClick={() => go(id)}><strong>{name}</strong><span>{text}</span></button></li>)}</ul>
    {LESSON_GROUPS.map((group) => <section key={group.id}><h3>{pick(group.name)}</h3><ol className="xn-cu-lessons">{LESSONS.filter((row) => row.group === group.id).map((row) => <li key={row.id}><button type="button" aria-current={lesson === row.id ? "page" : undefined} onClick={() => go(row.id)}><i className="xn-ph-formula" aria-hidden="true">{LESSONS.indexOf(row) + 1}</i><span><strong>{pick(row.title)}</strong><small>{pick(row.lead)}</small></span>{read.includes(row.id) ? <em><Check size={13} aria-hidden="true" />{l("看过", "Read")}</em> : <em>{l(`${row.minutes} 分钟`, `${row.minutes} min`)}</em>}</button></li>)}</ol></section>)}
  </nav><div className="xn-cu-learn__page">{content}</div></div>;
}
