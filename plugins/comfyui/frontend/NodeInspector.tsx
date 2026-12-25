/** One node: its settings, what it is connected to, and other places to connect it. */
import { Trash2 } from "lucide-react";
import type { Graph, InputSpec, NodeSpec, Problem } from "./api";
import { FileValue } from "./NodeFinder";
import { beamColor, isLink } from "./graphLayout";
import { useTr } from "./i18n";
import { inputName, nodeTitle } from "./nodeWords";
import { IconButton, NumberInput, Switch } from "./ui";

const VALUES = new Set(["INT", "FLOAT", "STRING", "BOOLEAN", "COMBO", "COLOR"]);
const isValue = (spec: InputSpec): boolean => !spec.connectOnly && (!!spec.dynamic || !!spec.options || spec.default !== undefined || spec.type.split(",").every((type) => VALUES.has(type.trim())));
export const fits = (offered: string, wanted: string): boolean => offered === "*" || wanted === "*" || offered.split(",").some((type) => wanted.split(",").map((item) => item.trim()).includes(type.trim()));

/** The inputs in force: chosen variants bring their own, growing lists show what is used and one more. */
export function inputsOf(spec: NodeSpec, values: Record<string, unknown>): InputSpec[] {
  const expand = (list: readonly InputSpec[]): InputSpec[] => list.flatMap((input) => {
    if (input.dynamic) return [input, ...expand(input.dynamic.find((row) => row.key === (values[input.name] ?? input.default ?? input.dynamic![0]?.key))?.inputs ?? [])];
    if (!input.grows) return input.viewOnly ? [] : [input];
    const { names, prefix, max, type, min } = input.grows, all = names ?? Array.from({ length: max }, (_, index) => `${prefix}${index}`), used = all.filter((name) => `${input.name}.${name}` in values), next = all.find((name) => !used.includes(name));
    return [...used, ...(next ? [next] : [])].map((name, index) => ({ name: `${input.name}.${name}`, type, required: index < min }));
  });
  return expand(spec.inputs);
}

export function NodeInspector({ graph, id, specs, problems, onChange, onRemove }: { graph: Graph; id: string; specs: ReadonlyMap<string, NodeSpec>; problems: readonly Problem[]; onChange(next: Graph): void; onRemove(id: string): void }) {
  const { l, pick, locale } = useTr(), node = graph[id]!, spec = specs.get(node.class_type);
  const set = (name: string, value: unknown): void => { const inputs = { ...node.inputs }; if (value === undefined) delete inputs[name]; else inputs[name] = value; onChange({ ...graph, [id]: { ...node, inputs } }); };
  /** Outputs elsewhere that would fit, leaving out nodes that already wait for this one. */
  const sources = (wanted: string): { key: string; label: string }[] => {
    const after = new Set([id]);
    for (let grown = true; grown;) { grown = false; for (const [key, row] of Object.entries(graph)) if (!after.has(key) && Object.values(row.inputs).some((value) => isLink(value) && after.has(value[0]))) { after.add(key); grown = true; } }
    return Object.keys(graph).filter((key) => !after.has(key)).flatMap((key) => (specs.get(graph[key]!.class_type)?.outputs ?? []).flatMap((out, slot) => fits(out.type, wanted) ? [{ key: `${key}:${slot}`, label: `${nodeTitle(graph, key, specs, locale)} · ${out.name || out.type}  #${key}` }] : []));
  };
  return <section className="xn-cu-inspect" aria-label={l("节点", "Node")}>
    <header><div><h4>{nodeTitle(graph, id, specs, locale)}</h4><small><code>{node.class_type}</code> #{id}</small></div><IconButton label={l("删掉这个节点", "Delete this node")} onClick={() => onRemove(id)}><Trash2 size={15} aria-hidden="true" /></IconButton></header>
    {problems.filter((row) => row.nodeId === id).map((row, index) => <p key={index} className="xn-cu-inspect__bad" role="alert">{pick(row.text)}</p>)}
    {spec?.description && <p className="xn-cu-hint">{spec.description.split("\n")[0]}</p>}
    {!spec && <p className="xn-cu-hint">{l("ComfyUI 里没有这种节点，所以只能看，不能改。", "ComfyUI does not have this node, so it can only be viewed.")}</p>}
    {spec ? inputsOf(spec, node.inputs).map((input) => {
      const value = node.inputs[input.name], linked = isLink(value), field = `xn-cu-node-${id}-${input.name}`, plain = isValue(input), at = linked ? `${value[0]}:${value[1]}` : "";
      return <div key={input.name} className="xn-cu-inspect__row">
        <label htmlFor={field} title={input.tooltip}><i style={{ background: plain ? "var(--border-strong)" : beamColor(input.type) }} aria-hidden="true" />{inputName(input.name, locale)}{inputName(input.name, locale) !== input.name && <code>{input.name}</code>}{!input.required && <small>{l("可不接", "optional")}</small>}</label>
        {linked || !plain ? <select id={field} value={at} onChange={(event) => { const [key, slot] = event.target.value.split(/:(?=\d+$)/u); set(input.name, key ? [key, Number(slot)] : undefined); }}>
          <option value="">{plain ? l("不接，自己填", "Not connected, set by hand") : l("没有接", "Not connected")}</option>{linked && !sources(input.type).some((row) => row.key === at) && <option value={at}>#{at}</option>}{sources(input.type).map((row) => <option key={row.key} value={row.key}>{row.label}</option>)}</select>
          : input.upload === "image" || input.upload === "video" ? <FileValue id={field} value={String(value ?? "")} video={input.upload === "video"} onChange={(next) => set(input.name, next)} />
          : input.options ? <select id={field} value={String(value ?? input.default ?? "")} onChange={(event) => set(input.name, input.options!.find((option) => String(option) === event.target.value) ?? event.target.value)}>{value !== undefined && !input.options.some((option) => String(option) === String(value)) && <option value={String(value)}>{String(value)}</option>}{input.options.map((option) => <option key={String(option)}>{String(option)}</option>)}</select>
          : input.type === "BOOLEAN" ? <Switch checked={(value ?? input.default) === true} label={input.name} onChange={(next) => set(input.name, next)} />
          : input.type === "INT" || input.type === "FLOAT" ? <NumberInput id={field} value={Number(value ?? input.default ?? 0)} {...(input.min !== undefined ? { min: input.min } : {})} {...(input.max !== undefined ? { max: input.max } : {})} {...(input.step ? { step: input.step } : {})} onChange={(next) => set(input.name, input.type === "INT" ? Math.round(next) : next)} />
          : typeof (value ?? input.default) === "object" ? <code>{JSON.stringify(value ?? input.default).slice(0, 120)}</code>
          : <textarea id={field} rows={input.multiline ? 4 : 1} value={String(value ?? input.default ?? "")} onChange={(event) => set(input.name, event.target.value)} />}
      </div>;
    }) : <pre>{JSON.stringify(node.inputs, null, 1)}</pre>}
  </section>;
}
