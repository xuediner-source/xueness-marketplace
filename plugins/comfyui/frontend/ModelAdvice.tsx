/** Which model to take for a task on this computer: a chart, three picks, and everything else that runs or does not. */
import { useMemo } from "react";
import { Check } from "lucide-react";
import { api, type Making, type Models, type Recipe } from "./api";
import { gigabytes, useTr } from "./i18n";
import { ModelDetail } from "./ModelDetail";
import { CHART, chartOf, filled, spreadLabels } from "./modelChart";
import { fitSentence, roleOf, ROLES, scoreWords, speedWords } from "./modelWords";
import { remember, useMemory, useStudio } from "./studio";
import { Choice, Notice, Switch, useAction } from "./ui";
import { TASK_WORDS } from "./words";

export const TASKS: readonly Making[] = ["t2i", "edit", "i2i", "inpaint", "upscale", "t2v", "i2v", "vupscale"];

function Chart({ rows, models, selected, onSelect }: { rows: Recipe[]; models: Models; selected: string | null; onSelect(id: string): void }) {
  const { l, pick } = useTr(), chart = useMemo(() => chartOf(rows, models.machine), [rows, models.machine]), task = rows[0]?.task ?? "t2i", advice = models.advice[task], name = (id: string): string => models.families.find((family) => family.id === rows.find((row) => row.id === id)?.family)?.name ?? id;
  const marked = chart.stars.map((star) => ({ star, role: roleOf(advice, star.id) })), told = marked.filter(({ star, role }) => role || star.id === selected).sort((a, b) => Number(b.star.id === selected) - Number(a.star.id === selected)), labels = spreadLabels(told.map(({ star }) => star)), { width, height, left, right, bottom } = CHART;
  return <figure className="xn-cu-chart">
    {/* The lists below hold the same models as buttons, so the chart is for the eye and the mouse. */}
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={l(`${rows.length} 个能用的模型：越高分数越高，越靠右越快，圆越大越吃显存`, `${rows.length} models that run: higher is a better score, further right is faster, larger needs more memory`)}>
      {chart.ticks.map((tick) => <g key={tick.value} className="xn-cu-chart__tick"><path d={`M${left} ${tick.y}H${width - right}`} /><text x={left - 8} y={tick.y + 4} textAnchor="end">{tick.value}</text></g>)}
      {chart.ticks.length > 0 && <text className="xn-cu-chart__axis" x={left} y={13}>{l("盲测分数", "Blind-vote score")}</text>}
      {chart.band !== null && <><path className="xn-cu-chart__band" d={`M${left} ${chart.band}H${width - right}`} /><text className="xn-cu-chart__axis" x={left} y={height - bottom + 1}>{l("没有盲测成绩", "No score")}</text></>}
      <text className="xn-cu-chart__axis" x={width - right} y={height - 8} textAnchor="end">{l("更快", "Faster")} →</text><text className="xn-cu-chart__axis" x={left} y={height - 8}>← {l("更慢", "Slower")}</text>
      {chart.front && <path className="xn-cu-chart__front" d={chart.front} />}
      {marked.map(({ star, role }) => <g key={star.id} className="xn-cu-star" data-active={star.id === selected || undefined} data-role={role ?? undefined} onClick={() => onSelect(star.id)}>
        <title>{`${name(star.id)} · ${scoreWords(rows.find((row) => row.id === star.id)!, l)}`}</title><circle className="xn-cu-star__hit" cx={star.x} cy={star.y} r={Math.max(12, star.r + 3)} />
        {star.id === selected && <circle className="xn-cu-star__orbit" cx={star.x} cy={star.y} r={star.r + 5} />}<circle className="xn-cu-star__edge" cx={star.x} cy={star.y} r={star.r} /><path className="xn-cu-star__fill" d={filled(star.x, star.y, star.r, star.share)} />
      </g>)}
      {told.map(({ star, role }) => { const at = labels.get(star.id)!; return <text key={star.id} className="xn-cu-star__name" data-active={star.id === selected || undefined} x={at.x} y={at.y} textAnchor={at.anchor}>{role ? `${ROLES.find((row) => row.id === role)!.mark} ` : ""}{name(star.id)}</text>; })}
    </svg>
    <figcaption><span><i data-key="full" />{l("实心：放得进显存的部分", "Solid: the part that fits in video memory")}</span>{chart.front && <span><i data-key="front" />{l("连线：再快就要牺牲分数", "Line: anything faster scores lower")}</span>}<span>{pick(TASK_WORDS[task].hint)}</span></figcaption>
  </figure>;
}

export function ModelAdvice({ models }: { models: Models }) {
  const { l, pick } = useTr(), { status, accept, reloadModels } = useStudio(), { modelTask: task, model: chosen } = useMemory(), act = useAction(), advice = models.advice[task];
  const at = (id: string | null): Recipe | undefined => id === null ? undefined : models.recipes.find((row) => row.id === id), best = at(advice.best), family = (row: Recipe) => models.families.find((item) => item.id === row.family)!;
  const more = advice.more.map(at).filter((row) => row !== undefined), beyond = advice.beyond.map(at).filter((row) => row !== undefined), able = [best, at(advice.fast), at(advice.strong), ...more].filter((row) => row !== undefined);
  const selected = [...able, ...beyond].find((row) => row.id === chosen) ?? best ?? null, select = (id: string): void => remember({ model: id }), none = able.every((row) => row.fit === "tight");
  const facts = (row: Recipe): string => [scoreWords(row, l), row.ready ? l("已下载", "Downloaded") : l(`下载 ${gigabytes(row.missingBytes)}`, `${gigabytes(row.missingBytes)} to get`), speedWords(row, best, l)].filter(Boolean).join(" · ");
  const list = (rows: Recipe[], away: boolean) => <ul className="xn-cu-models__list" data-away={away || undefined}>{rows.map((row) => <li key={row.id}><button type="button" aria-pressed={row.id === selected?.id} onClick={() => select(row.id)}>
    <strong>{family(row).name}{row.ready && <Check size={13} aria-label={l("已下载", "Downloaded")} />}</strong><span>{away ? fitSentence(row, models.machine, l) : pick(family(row).summary)}</span>
    <small>{[scoreWords(row, l), l(`要 ${Math.round(row.needs.whole)} GB 显存`, `${Math.round(row.needs.whole)} GB on the card`), gigabytes(row.bytes), away ? "" : speedWords(row, best, l), family(row).licence.commercial === "no" ? l("不可商用", "Non-commercial") : "", row.gated ? l("要登录下载", "Account needed") : ""].filter(Boolean).join(" · ")}</small></button></li>)}</ul>;
  return <section className="xn-cu-suit" aria-label={l("推荐的模型", "Recommended models")}>
    <div className="xn-cu-suit__bar"><Choice label={l("要做什么", "What to make")} value={task} onChange={(next) => remember({ modelTask: next, model: null })} options={TASKS.map((id) => ({ id, label: pick(TASK_WORDS[id].name), hint: pick(TASK_WORDS[id].hint) }))} />
      <label className="xn-cu-suit__only"><span>{l("只推荐可以商用的", "Only for commercial use")}</span><Switch checked={status.settings.commercialOnly} label={l("只推荐许可证允许商用的模型", "Recommend only models whose licence allows commercial use")} disabled={act.busy !== null} onChange={(value) => { void act.run("only", async () => { accept(await api.settings({ commercialOnly: value })); reloadModels(); }); }} /></label></div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {none && best && <Notice tone="warn">{models.machine.cpuOnly ? l("没有能用来画图的独立显卡，下面从最轻的排起。只靠处理器，一张图可能要十几分钟，视频基本做不了。", "There is no graphics card to draw with, so the lightest come first. The processor alone may need a quarter of an hour for one picture, and video is out of reach.") : l("这件事要的显存或内存，现有的模型都超过了这台电脑。下面从最轻的排起，可以试，但可能失败。", "Every model for this needs more memory than this computer has. The lightest come first; you can try, but it may fail.")}</Notice>}
    <div className="xn-cu-suit__field">
      <Chart rows={able} models={models} selected={selected?.id ?? null} onSelect={select} />
      <div className="xn-cu-picks" role="group" aria-label={l("三个选择", "Three choices")}>{ROLES.map((role) => { const row = at(advice[role.id]); return row ? <button key={role.id} type="button" className="xn-cu-pick" aria-pressed={row.id === selected?.id} onClick={() => select(row.id)}>
        <i className="xn-ph-formula" aria-hidden="true">{role.mark}</i><span><small>{pick(role.name)} · {none ? l("最轻的一个，可以先试", "The lightest one, worth a try") : pick(role.hint)}</small><strong>{family(row).name}</strong><span>{facts(row)}</span><span data-fit={row.fit}>{fitSentence(row, models.machine, l)}</span></span></button>
        : <p key={role.id} className="xn-cu-pick" data-none><i className="xn-ph-formula" aria-hidden="true">{role.mark}</i><span><small>{pick(role.name)}</small>{none && role.id !== "best" ? l("先看能不能跑起来", "First see whether it runs at all") : pick(role.none)}</span></p>; })}</div>
    </div>
    {selected && <ModelDetail key={selected.id} recipe={selected} best={best} models={models} role={roleOf(advice, selected.id)} />}
    {more.length > 0 && <details open={more.length <= 8}><summary><h3>{l(`也能跑（${more.length}）`, `Also runs (${more.length})`)}</h3></summary>{list(more, false)}</details>}
    {beyond.length > 0 && <details><summary><h3>{l(`视界之外（${beyond.length}）`, `Beyond the horizon (${beyond.length})`)}</h3></summary><p className="xn-cu-hint">{l("这台电脑现在跑不动的，和跑不动的原因。", "What this computer cannot run now, and why.")}</p>{list(beyond, true)}</details>}
  </section>;
}
