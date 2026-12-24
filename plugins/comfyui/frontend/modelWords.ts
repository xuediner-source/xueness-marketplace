/** Advice about models in plain sentences. Everything here is an estimate, except times this computer really took. */
import type { Advice, Machine, Models, Recipe, Task } from "./api";
import type { Text } from "./i18n";
import { shareOnCard } from "./modelChart";

type Say = (zh: string, en: string) => string;
const w = (zh: string, en: string): Text => ({ zh, en });

export type Role = "best" | "fast" | "strong";
export const ROLES: readonly { id: Role; mark: string; name: Text; hint: Text; none: Text }[] = [
  { id: "best", mark: "α", name: w("推荐", "Recommended"), hint: w("分数、速度和下载大小放在一起最划算", "The best balance of score, speed and download"), none: w("没有模型能做这件事", "No model does this") },
  { id: "fast", mark: "β", name: w("更快", "Faster"), hint: w("至少快一半，适合试想法", "At least half again as fast; good for trying ideas"), none: w("能跑的里面没有明显更快的", "Nothing that runs is clearly faster") },
  { id: "strong", mark: "γ", name: w("更强", "Stronger"), hint: w("盲测分数更高，但更慢或更大", "Scores higher in blind votes, but slower or larger"), none: w("能跑的里面没有分数更高的", "Nothing that runs scores higher") },
];
export const roleOf = (advice: Advice | undefined, id: string): Role | null => advice?.best === id ? "best" : advice?.fast === id ? "fast" : advice?.strong === id ? "strong" : null;

const size = (value: number): string => value >= 10 ? String(Math.round(value)) : value.toFixed(1);

/** Whether it runs here, and why. */
export function fitSentence(recipe: Recipe, machine: Machine, l: Say): string {
  const { needs } = recipe, vram = machine.vram ?? 0, ram = machine.ram ?? 0;
  if (recipe.lacks.length) return l(`你的 ComfyUI 太旧，还不认识它${recipe.minComfy ? `（要 ${recipe.minComfy} 以上）` : ""}`, `Your ComfyUI is too old for it${recipe.minComfy ? ` (${recipe.minComfy} or newer is needed)` : ""}`);
  if (recipe.fit === "unknown") return l(`整个放进显存要约 ${size(needs.whole)} GB；读不到你的显卡，没法判断`, `Fully on the card it takes about ${size(needs.whole)} GB; your graphics card could not be read, so there is no telling`);
  if (machine.cpuOnly) return l("没有能用的独立显卡，只能靠处理器，会非常慢", "No usable graphics card; the processor alone would be very slow");
  if (machine.shared) return recipe.fit === "good" ? l(`放得进共用内存，要约 ${size(needs.main + needs.text + needs.work + 1)} GB`, `Fits in the shared memory, about ${size(needs.main + needs.text + needs.work + 1)} GB`) : recipe.fit === "slow" ? l("共用内存放不下全部，两个模型要轮流读进来", "The shared memory cannot hold everything, so the models take turns") : l(`共用内存不够：最少约 ${size(Math.max(needs.main + needs.work, needs.text) + 1)} GB`, `Not enough shared memory: about ${size(Math.max(needs.main + needs.work, needs.text) + 1)} GB at least`);
  if (recipe.fit === "good") return l(`整个模型放得进显存：要约 ${size(needs.whole)} GB，你有 ${size(vram)} GB`, `The whole model fits on the card: about ${size(needs.whole)} GB of your ${size(vram)} GB`);
  if (recipe.fit === "slow") return shareOnCard(recipe, machine) >= 0.5 ? l(`显存差一点（要约 ${size(needs.whole)} GB，你有 ${size(vram)} GB），会借用内存，慢一些`, `Slightly short of video memory (about ${size(needs.whole)} GB, you have ${size(vram)} GB); it borrows RAM and is somewhat slower`) : l(`显存只放得下一小半（要约 ${size(needs.whole)} GB，你有 ${size(vram)} GB），大部分在内存里，会慢很多`, `Less than half fits on the card (about ${size(needs.whole)} GB, you have ${size(vram)} GB); most stays in RAM, much slower`);
  return ram + 1 < needs.ram ? l(`内存不够：要约 ${size(needs.ram)} GB，你有 ${size(ram)} GB`, `Not enough RAM: about ${size(needs.ram)} GB, you have ${size(ram)} GB`) : l(`显存不够：最少要约 ${size(needs.least)} GB，你有 ${size(vram)} GB`, `Not enough video memory: about ${size(needs.least)} GB at least, you have ${size(vram)} GB`);
}

/** Compared with the recommended one, because seconds would be a guess. */
export function speedWords(recipe: Recipe, best: Recipe | undefined, l: Say): string {
  if (recipe.seconds) return recipe.seconds < 90 ? l(`这台电脑上次用了约 ${Math.max(1, Math.round(recipe.seconds))} 秒`, `Took about ${Math.max(1, Math.round(recipe.seconds))} s here`) : l(`这台电脑上次用了约 ${Math.round(recipe.seconds / 60)} 分钟`, `Took about ${Math.round(recipe.seconds / 60)} min here`);
  if (!best || best.id === recipe.id) return "";
  const ratio = best.effort / recipe.effort, times = (value: number): string => value >= 9.5 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/u, "");
  return ratio >= 1.25 ? l(`约快 ${times(ratio)} 倍`, `About ${times(ratio)}× faster`) : ratio <= 0.8 ? l(`时间约 ${times(1 / ratio)} 倍`, `About ${times(1 / ratio)}× the time`) : l("差不多快", "About as fast");
}

export function scoreWords(recipe: Recipe, l: Say): string {
  if (!recipe.quality) return l("没有盲测成绩", "No blind-vote score");
  return recipe.quality.basis === "board" ? l(`盲测 ${recipe.quality.elo} 分`, `Scored ${recipe.quality.elo}`) : l(`约 ${recipe.quality.elo} 分`, `About ${recipe.quality.elo}`);
}
/** The board a task's scores come from; redrawing and repainting borrow the one for drawing. */
export const boardOf = (models: Models, task: Task): string | null => { const { boards } = models.catalogue; return task === "i2i" || task === "inpaint" ? boards.t2i : task === "edit" || task === "t2v" || task === "i2v" || task === "t2i" ? boards[task] : null; };

/** One precision of a model file, from its name. */
export function precisionOf(name: string): Text {
  const found = /(?:^|[-_.])(bf16|fp16|fp32|fp8|int8|w6a8|nvfp4|fp4)/iu.exec(name)?.[1]?.toLowerCase();
  return found === "bf16" || found === "fp16" || found === "fp32" ? w(`${found}，原始精度`, `${found}, full precision`) : found ? w(`${found}，压缩过，画质几乎一样`, `${found}, compressed, nearly the same quality`) : w("原始文件", "Original file");
}
