/** All settings of the recipe, each with what it does in plain words. */
import { useState } from "react";
import { Dices, RotateCcw } from "lucide-react";
import { isNumberSpec, type ParamKey, type Params, type Recipe } from "./api";
import { useTr } from "./i18n";
import { remember, useMemory, useRecipe, useStudio } from "./studio";
import { Button, IconButton, NumberInput, Switch } from "./ui";
import { PARAM_WORDS } from "./words";

const GROUPS: readonly { zh: string; en: string; keys: readonly ParamKey[] }[] = [
  { zh: "画面", en: "Picture", keys: ["width", "height", "batch", "denoise", "scale", "grow"] },
  { zh: "视频", en: "Video", keys: ["seconds", "fps"] },
  { zh: "怎么画", en: "How it is drawn", keys: ["turbo", "steps", "cfg", "negative", "seed"] },
  { zh: "模型", en: "Model", keys: ["checkpoint", "lora", "loraStrength", "encoderOnCpu"] },
  { zh: "给懂的人", en: "For experts", keys: ["sampler", "scheduler", "shift"] },
];

/** Settings beside the recipe's own list: extras it allows. */
function offered(recipe: Recipe, params: Partial<Params>, key: ParamKey): boolean {
  if (key === "checkpoint") return recipe.takes.checkpoint;
  if (key === "lora") return recipe.takes.lora;
  if (key === "loraStrength") return recipe.takes.lora && !!params.lora;
  if (key === "encoderOnCpu") return !["seedvr2", "sdxl"].includes(recipe.family);
  if (key === "negative") return recipe.params.negative !== undefined || isNumberSpec(recipe.params.cfg);
  // With the fast option the recipe sets these itself.
  if ((key === "steps" || key === "cfg") && (params.turbo ?? recipe.defaults.turbo) && recipe.params.turbo) return false;
  return recipe.params[key] !== undefined;
}

function Setting({ recipe, name }: { recipe: Recipe; name: ParamKey }) {
  const { l, pick } = useTr(), { models } = useStudio(), { params } = useMemory(), spec = recipe.params[name], word = PARAM_WORDS[name]!, id = `xn-cu-set-${name}`, value = params[name] ?? recipe.defaults[name];
  const set = (next: unknown): void => remember((now) => ({ plan: null, params: { ...now.params, [name]: next } })), own = params[name] !== undefined && params[name] !== recipe.defaults[name];
  const list = name === "checkpoint" ? models?.checkpoints : name === "lora" ? models?.loras : null, idle = name === "negative" && isNumberSpec(recipe.params.cfg) && Number(params.cfg ?? recipe.defaults.cfg) <= 1;
  return <div className="xn-cu-setting" data-changed={own || undefined}>
    <label htmlFor={id}>{pick(word.name)}</label>
    <div className="xn-cu-setting__field">
      {name === "seed" ? <><input id={id} className="xn-cu-number" type="text" inputMode="numeric" placeholder={l("每次随机", "Random each time")} value={params.seed === undefined || params.seed < 0 ? "" : params.seed} onChange={(event) => { const digits = event.target.value.replace(/\D/gu, "").slice(0, 15); set(digits ? Number(digits) : undefined); }} /><IconButton label={l("掷一个种子并固定住", "Roll a seed and keep it")} onClick={() => set(Math.floor(Math.random() * 2 ** 32))}><Dices size={15} aria-hidden="true" /></IconButton></>
        : name === "negative" ? <textarea id={id} rows={2} value={String(value)} disabled={idle} onChange={(event) => set(event.target.value)} />
        : list ? <select id={id} value={String(value)} onChange={(event) => set(event.target.value)}><option value="">{name === "lora" ? l("不用", "None") : l("用推荐的 SDXL 1.0", "The recommended SDXL 1.0")}</option>{list.map((item) => <option key={item}>{item}</option>)}</select>
        : typeof recipe.defaults[name] === "boolean" ? <Switch checked={value === true} label={pick(word.name)} onChange={set} />
        : isNumberSpec(spec) || name === "loraStrength" ? (() => { const range = isNumberSpec(spec) ? spec : { min: 0, max: 2, step: 0.05 }; return <><input type="range" aria-label={pick(word.name)} min={range.min} max={range.max} step={range.step} value={Number(value)} onChange={(event) => set(Number(event.target.value))} /><NumberInput id={id} value={Number(value)} {...range} onChange={set} /></>; })()
        : spec && "options" in spec && spec.options ? <select id={id} value={String(value)} onChange={(event) => set(event.target.value)}>{spec.options.map((item) => <option key={item}>{item}</option>)}</select> : null}
      {own && name !== "seed" && <IconButton label={l("恢复默认", "Back to default")} onClick={() => set(undefined)}><RotateCcw size={13} aria-hidden="true" /></IconButton>}
    </div>
    <p>{pick(word.hint)}{idle ? l("。现在贴合度是 1，所以不起作用", ". Guidance is 1 now, so it has no effect") : ""}{name === "lora" && list && !list.length ? l("。loras 文件夹里还没有文件", ". The loras folder is still empty") : ""}</p>
  </div>;
}

export function SettingsDrawer() {
  const { l } = useTr(), { recipe } = useRecipe(), { params } = useMemory(), [expert, setExpert] = useState(false);
  if (!recipe) return <p className="xn-cu-hint">{l("正在读取可用的工作流…", "Reading the recipes…")}</p>;
  const kept = { images: params.images, mask: params.mask, video: params.video, lastImage: params.lastImage }, touched = Object.keys(params).some((key) => !(key in kept) && params[key as ParamKey] !== undefined);
  return <div className="xn-cu-settings">
    {GROUPS.map((group, index) => {
      const keys = group.keys.filter((key) => offered(recipe, params, key));
      if (!keys.length) return null;
      const last = index === GROUPS.length - 1, body = keys.map((key) => <Setting key={`${recipe.id}-${key}`} recipe={recipe} name={key} />);
      return last ? <details key={group.en} open={expert} onToggle={(event) => setExpert(event.currentTarget.open)}><summary>{l(group.zh, group.en)}</summary>{body}</details> : <fieldset key={group.en}><legend>{l(group.zh, group.en)}</legend>{body}</fieldset>;
    })}
    {touched && <Button kind="quiet" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={() => remember({ plan: null, params: Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined)) })}>{l("全部恢复默认", "Reset all settings")}</Button>}
  </div>;
}
