/** Workflows in plain words: what each stage is, what it does, what it costs, and how two of them differ. */
import type { Models, Recipe } from "./api";
import type { Difference, Goal, SettingKey, Stage, StepView, Value } from "./flowApi";
import type { Text, Tr } from "./i18n";
import { inputName } from "./nodeWords";

type L = Tr["l"];
const w = (zh: string, en: string): Text => ({ zh, en });
const ORDER_ZH = ["", "一", "二", "三", "四", "五", "六"], ORDER_EN = ["", "First", "Second", "Third", "Fourth", "Fifth", "Sixth"];
/** 一采、二采: what people call the samplings of a longer workflow. */
export const passName = (pass: number, l: L): string => l(`${ORDER_ZH[pass] ?? pass}采`, `${ORDER_EN[pass] ?? `${pass}th`} sampling`);
export const RESTORERS: ReadonlySet<string> = new Set(["seedvr2", "kandinskysr", "relayvsr"]);
/** A stage's sign: noise falls, a picture grows, a lens reads. */
export const MARKS: Readonly<Record<Stage["kind"], string>> = { source: "x₀", load: "Θ", text: "c", control: "⟂", sample: "σ", resize: "×", decode: "D", finish: "∂", look: "·", save: "⊢", other: "…" };

const number = (value: number, digits = 2): string => String(Math.round(value * 10 ** digits) / 10 ** digits);
export const valueOf = (stage: Stage, key: SettingKey): Value | undefined => stage.settings.find((row) => row.key === key)?.value;
export const growOf = (stage: Stage): number | null => stage.before?.width && stage.size?.width ? stage.size.width / stage.before.width : typeof valueOf(stage, "grow") === "number" ? Number(valueOf(stage, "grow")) : null;

export function stageTitle(stage: Stage, l: L, alone = false): string {
  if (stage.kind === "sample") return stage.family && RESTORERS.has(stage.family) ? l("修复放大", "Restore") : alone ? l("采样", "Sampling") : passName(stage.pass ?? 1, l);
  if (stage.kind === "resize") { const grow = growOf(stage); return grow && Math.abs(grow - 1) > 0.02 ? grow > 1 ? l(`放大 ×${number(grow, 1)}`, `Enlarge ×${number(grow, 1)}`) : l("缩小", "Reduce") : l("调整尺寸", "Fit the size"); }
  return ({ source: l("原图", "Source"), load: l("载入模型", "Load models"), text: l("读提示词", "Read the prompt"), control: l("参考和控制", "Reference and control"), decode: l("解码成画面", "Decode"), finish: l("收尾", "Finish"), look: l("看一眼", "A look"), save: l("保存", "Save"), other: l("其它节点", "Other nodes") } as Record<string, string>)[stage.kind]!;
}

const SHORT_FILE = (file: string): string => file.replace(/^.*[\\/]/u, "").replace(/\.\w+$/u, "");
/** The numbers of a stage on one line. */
export function stageFacts(stage: Stage, l: L, locale: string): string {
  const size = stage.size ? `${stage.size.width}×${stage.size.height}` : "", value = (key: SettingKey): Value | undefined => valueOf(stage, key), rows: (string | false | undefined)[] = [];
  if (stage.kind === "sample") {
    const denoise = stage.noise?.from ?? 1, steps = value("steps"), runs = stage.runs ?? 0, cfg = value("cfg");
    rows.push(size, steps !== undefined && runs !== steps ? l(`${steps} 步里走 ${runs} 步`, `${runs} of ${steps} steps`) : runs ? l(`${runs} 步`, runs === 1 ? "1 step" : `${runs} steps`) : "", denoise < 0.995 && `denoise ${number(denoise)}`, typeof cfg === "number" && cfg !== 1 && `CFG ${number(cfg, 1)}`, [value("sampler"), value("scheduler")].filter(Boolean).join(" / "), stage.tiles ? l(`分 ${stage.tiles} 块`, `${stage.tiles} tiles`) : stage.tiles === 0 && l("分块画", "in tiles"), stage.models.length > 1 && `LoRA ${stage.models.slice(1, 3).map((row) => SHORT_FILE(row.file)).join(", ")}${stage.models.length > 3 ? ` +${stage.models.length - 3}` : ""}`);
  } else if (stage.kind === "resize") rows.push(size && l(`到 ${size}`, `to ${size}`), stage.models[0] && SHORT_FILE(stage.models[0].file), !stage.models.length && value("method") !== undefined && String(value("method")));
  else if (stage.kind === "load") rows.push(...stage.models.slice(0, 3).map((row) => SHORT_FILE(row.file)), stage.models.length > 3 && `+${stage.models.length - 3}`);
  else if (stage.kind === "text") rows.push(String(value("prompt") ?? "").trim().slice(0, 90) || l("还没写", "Nothing yet"));
  else if (stage.kind === "finish") rows.push(...stage.settings.slice(0, 2).map((row) => `${inputName(row.input, locale)} ${typeof row.value === "number" ? number(row.value) : String(row.value)}`));
  else if (stage.kind === "decode" || stage.kind === "save") rows.push(size);
  else if (stage.kind === "other") rows.push(l(`${stage.nodes.length} 个`, `${stage.nodes.length}`));
  return rows.filter(Boolean).join(" · ");
}

/** What it does, in a sentence or two. */
export function stageMeaning(stage: Stage, l: L): string {
  const from = stage.noise?.from ?? 1, part = Math.round(from * 100);
  switch (stage.kind) {
    case "source": return l("工作流从这里拿到你的图片或视频。", "This is where the workflow gets your picture or video.");
    case "load": return l("把模型文件读进来：画画的主模型、看懂文字的编码器，和把画面压小、还原的 VAE。第一次用要多等一会儿。", "Reads the model files: the one that draws, the encoder that understands words, and the VAE that packs and unpacks the picture. The first run takes longer.");
    case "text": return l("把你的话变成模型看得懂的条件。每个主模型都有自己的编码器，换模型时这里也跟着换。", "Turns your words into conditions the model understands. Every drawing model has its own encoder, so this changes along with the model.");
    case "control": return l("让画面跟着一张参考图走：它的内容、姿势或线条。强度越高跟得越紧。", "Holds the picture to a reference: its content, pose or lines. The higher the strength, the closer it follows.");
    case "sample":
      if (stage.family && RESTORERS.has(stage.family)) return l("照着放大后的画面一步修复细节，不看提示词，所以内容基本不变。", "Restores detail in the enlarged picture in one step. It reads no prompt, so the content hardly changes.");
      if ((stage.noise?.to ?? 0) > 0.01) return l("接力画法的前半段：只去掉大的噪点，定下构图和动作，剩下的交给下一段。", "The first half of a relay: it removes the coarse noise, settles layout and motion, and leaves the rest to the next stage.");
      if (from > 0.995) return l("从一片噪点开始，一步步变成画面。构图、人物和大的颜色都在这里定下来。步数多一点更细，也更慢。", "Starts from pure noise and turns it into a picture step by step. Composition, people and the main colours are settled here. More steps are finer and slower.");
      return l(`在上一张的基础上重新加 ${part}% 的噪点，再画一遍。大的构图留着，细节和质感换成这个模型的。数字越小越像上一张，越大改得越多。`, `Adds ${part}% noise to the picture before and draws it again. The layout stays; detail and texture become this model's. Lower stays closer to the picture before, higher changes more.`);
    case "resize": return stage.models.length ? l("用专门的放大模型拉大，边缘比直接拉清楚，但不会凭空多出内容。", "Enlarges with a model made for it. Edges stay cleaner than by stretching, but nothing new is drawn.") : l("只改变大小，几乎不花时间。真正的细节要靠后面再采一次。", "Only changes the size and takes almost no time. Real detail comes from sampling again afterwards.");
    case "decode": return l("模型是在压缩过的小画面上画的，这一步把它还原成看得见的图。大图在这里最吃显存。", "The model draws on a compressed picture; this unpacks it into one you can see. For large pictures this is where memory is tight.");
    case "finish": return l("对画好的图做一点处理，不经过模型。", "A small touch to the finished picture, without a model.");
    case "save": return l("存进 ComfyUI 的输出文件夹，也会出现在「作品」里。", "Saved into ComfyUI's output folder; it also shows under Works.");
    default: return l("画室没有归类的节点，在节点图里可以看到和修改。", "Nodes the studio does not sort into a stage. They can be seen and changed in the node graph.");
  }
}
/** What it costs here. */
export function costWords(stage: Stage, vram: number | null, l: L): string {
  if (!stage.cost) return stage.kind === "sample" ? l("不认识这个模型文件，估不出要多少显存和时间。", "This model file is not known, so memory and time can not be estimated.") : "";
  const { share, whole, least, fit } = stage.cost, time = l(`约占整次的 ${Math.max(1, Math.round(share * 100))}%`, `About ${Math.max(1, Math.round(share * 100))}% of the whole run`);
  const memory = fit === "good" ? l(`显存要 ${whole} GB，放得下`, `needs ${whole} GB of video memory, which fits`) : fit === "slow" ? l(`显存要 ${whole} GB，你有 ${vram?.toFixed(0) ?? "?"} GB，会借内存，慢一些`, `needs ${whole} GB; you have ${vram?.toFixed(0) ?? "?"} GB, so it borrows RAM and is slower`) : fit === "tight" ? l(`最少要 ${least} GB 显存，这台电脑可能跑不动`, `needs at least ${least} GB of video memory; this computer may not manage`) : l(`显存全放下要 ${whole} GB`, `${whole} GB of video memory to hold all of it`);
  return l(`${time}；${memory}（估算）`, `${time}; ${memory} (estimated)`);
}

export const GOAL_WORDS: Readonly<Record<Goal, { name: Text; mark: string }>> = {
  detail: { name: w("细节更多", "More detail"), mark: "∇" }, large: { name: w("大图、打印", "Large prints"), mark: "×" }, text: { name: w("文字和海报", "Lettering"), mark: "A" }, people: { name: w("人像自然", "Natural people"), mark: "ψ" },
  fast: { name: w("先求快", "Speed first"), mark: "δt" }, control: { name: w("照着参考画", "Follow a reference"), mark: "⟂" }, keep: { name: w("内容别变", "Keep it the same"), mark: "≡" }, video: { name: w("动起来", "Motion"), mark: "ẋ" },
};
/** "MOSS-Image → Krea 2 Turbo 0.42" */
export const chainWords = (steps: readonly StepView[], l: L): string => steps.map((step) => step.do === "given" ? l("你的图", "Your picture") : step.do === "enlarge" ? l(`放大 ×${step.grow ?? 2}`, `Enlarge ×${step.grow ?? 2}`) : step.do === "sharpen" ? l("锐化", "Sharpen") : `${step.name ?? "?"}${step.denoise !== null ? ` ${number(step.denoise)}` : ""}${step.do === "through" && step.grow ? ` ×${step.grow}` : ""}`).join(" → ");

const KEY_WORDS: Readonly<Partial<Record<SettingKey, Text>>> = { width: w("宽", "Width"), height: w("高", "Height"), steps: w("步数", "Steps"), cfg: w("贴合度 CFG", "Guidance CFG"), sampler: w("采样器", "Sampler"), scheduler: w("调度器", "Scheduler"), denoise: w("重画多少 denoise", "Redrawn, denoise"), seed: w("种子", "Seed"), start: w("从第几步开始", "Starts at step"), end: w("到第几步为止", "Ends at step"), batch: w("一次几张", "At once"), length: w("帧数", "Frames"), grow: w("放大倍数", "Times"), method: w("方法", "Method"), strength: w("强度", "Strength"), amount: w("程度", "Amount"), prompt: w("提示词", "Prompt"), negative: w("不想要的", "Avoid"), file: w("文件", "File") };
export const keyName = (key: SettingKey, pick: Tr["pick"]): string => KEY_WORDS[key] ? pick(KEY_WORDS[key]) : key;
const HINTS: Readonly<Partial<Record<SettingKey, Text>>> = {
  steps: w("多了更细更慢；快速模型只要几步，多了没有好处", "More is finer and slower; fast models need only a few and gain nothing from more"), cfg: w("高了更听提示词，颜色也更重；快速模型保持 1", "Higher follows the prompt more and burns colours; fast models stay at 1"),
  denoise: w("0 完全不动，1 从头画。二采常用 0.3 到 0.5，超过 0.4 左右脸可能变样", "0 changes nothing, 1 draws from scratch. Second samplings mostly use 0.3 to 0.5; above about 0.4 faces may change"), sampler: w("去噪的算法，每个模型有配好的", "How noise is removed; each model comes with one that suits it"), scheduler: w("每一步去掉多少噪点", "How much noise each step removes"),
  seed: w("起始噪点的编号，同一个编号画同一张", "The number of the starting noise; the same number draws the same picture"), batch: w("一起画几张，更吃显存", "How many are drawn together; needs more memory"), strength: w("1 是原样，0 等于没有", "1 is as made, 0 is as if it were not there"),
};
export const keyHint = (key: SettingKey, pick: Tr["pick"]): string => HINTS[key] ? pick(HINTS[key]) : "";

const plainValue = (value: Value | undefined): string => typeof value === "number" ? number(value) : String(value ?? "");
/** One difference between two workflows, as a sentence. */
export function differenceWords(row: Difference, l: L, pick: Tr["pick"]): string {
  const place = row.kind === "sample" ? passName(row.pass ?? 1, l) : row.kind === "resize" ? l("放大", "Enlarging") : row.kind === "finish" ? l("收尾", "Finish") : row.kind === "control" ? l("参考", "Reference") : row.pass ? passName(row.pass, l) : l("工作流", "The workflow"), file = row.name ? SHORT_FILE(row.name) : "";
  if (row.what === "nodes") return l("节点有改动，但每一段的设置都一样", "Some nodes differ, but the settings of every stage are the same");
  if (row.kind === "load") return row.what === "added" ? l(`${place}加了 LoRA「${file}」`, `${place}: LoRA "${file}" added`) : l(`${place}去掉了 LoRA「${file}」`, `${place}: LoRA "${file}" removed`);
  if (row.what === "added") return l(`多了${place}${file ? `（${file}）` : ""}`, `${place} added${file ? ` (${file})` : ""}`);
  if (row.what === "removed") return l(`少了${place}${file ? `（${file}）` : ""}`, `${place} left out${file ? ` (${file})` : ""}`);
  if (row.what === "model") return l(`${place}换了模型：${SHORT_FILE(String(row.from))} → ${SHORT_FILE(String(row.to))}`, `${place} uses another model: ${SHORT_FILE(String(row.from))} → ${SHORT_FILE(String(row.to))}`);
  return `${place} · ${keyName(row.key!, pick)}${l("：", ": ")}${plainValue(row.from)} → ${plainValue(row.to)}`;
}

/** Recipes for a list to choose from: what is here first, then what fits the card, then the better ones. */
const FIT = { good: 0, unknown: 1, slow: 2, tight: 3 } as const;
export const byUse = (models: Models | null, test: (recipe: Recipe) => boolean): Recipe[] => (models?.recipes ?? []).filter((row) => test(row) && !row.lacks.length).sort((a, b) => Number(b.ready) - Number(a.ready) || FIT[a.fit] - FIT[b.fit] || (b.quality?.elo ?? 0) - (a.quality?.elo ?? 0) || a.missingBytes - b.missingBytes);
export const familyName = (models: Models | null, recipe: Recipe): string => models?.families.find((row) => row.id === recipe.family)?.name ?? recipe.family;
