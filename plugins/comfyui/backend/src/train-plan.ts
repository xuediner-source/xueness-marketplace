/**
 * The numbers a beginner should not have to choose, and what may be wrong with a collection. How often a picture is
 * seen, and training past that point with saves on the way, follow Civitai's Training Studio (Apache-2.0); see NOTICE.md.
 */
import { text } from "./types.ts";
import type { Purpose, TrainFinding, TrainPicture, TrainSet, Way } from "./train-types.ts";

/** How often every picture should be seen until the LoRA has learned it. */
const VIEWS: Readonly<Record<Purpose, number>> = { subject: 35, style: 50, concept: 50 };
/** Below this many a LoRA rarely turns out well. */
const FEW: Readonly<Record<Purpose, number>> = { subject: 10, style: 15, concept: 15 };
export const LEAST = 3, MOST = 200, SAVES = 10;
const FLOOR = 300, CAP = 2000, CAP_WITHOUT_SAVES = 1500, NEAR = 5, SMALL = 512, BLURRED = 25;

const tens = (value: number): number => Math.max(10, Math.round(value / 10) * 10);
/** Whole hundreds, so that the last of the saves on the way is not all but the finished one. */
const hundreds = (value: number): number => Math.round(value / 100) * 100;
/**
 * ai-toolkit saves on the way, so it trains twice as long as it should take and the best save is chosen by eye.
 * ComfyUI gives only the last state, so it stops where the LoRA should be ready.
 */
export function stepsFor(purpose: Purpose, pictures: number, way: Way): number {
  const target = VIEWS[purpose] * Math.max(1, pictures);
  return hundreds(way === "toolkit" ? Math.min(CAP, Math.max(FLOOR, 2 * target)) : Math.min(CAP_WITHOUT_SAVES, Math.max(FLOOR, target)));
}
export const stepsOf = (set: Pick<TrainSet, "purpose" | "pictures" | "steps">, way: Way): number => set.steps ?? stepsFor(set.purpose, set.pictures.length, way);
export const savesEvery = (steps: number): number => tens(steps / SAVES);
export const viewsOf = (steps: number, pictures: number): number => Math.round(steps / Math.max(1, pictures));

/** Sizes ai-toolkit trains at, by video memory in GB. Several at once teach it to draw at any of them. */
export const sizesFor = (vram: number | null): number[] => vram === null || vram >= 20 ? [512, 768, 1024] : vram >= 14 ? [512, 768] : [512];

/** ComfyUI trains wrongly on pictures of different sizes, so all are brought to one: the usual shape, a side for the memory. */
export function commonSize(pictures: readonly Pick<TrainPicture, "width" | "height">[], vram: number | null): { width: number; height: number } {
  const side = vram === null || vram >= 20 ? 1024 : vram >= 12 ? 768 : 512, ratios = pictures.map((row) => row.width / row.height).sort((a, b) => a - b), middle = ratios[Math.floor(ratios.length / 2)] ?? 1, ratio = Math.min(1.5, Math.max(1 / 1.5, middle));
  const snap = (value: number): number => Math.max(256, Math.round(value / 64) * 64);
  return { width: snap(side * Math.sqrt(ratio)), height: snap(side / Math.sqrt(ratio)) };
}

/** The words a trainer gets for a picture: the trigger first, unless it is in them already. */
export function captionLine(trigger: string, caption: string): string {
  const words = caption.replace(/\s+/gu, " ").trim(), mark = trigger.trim();
  return !mark ? words : !words ? mark : words.toLowerCase().includes(mark.toLowerCase()) ? words : `${mark}, ${words}`;
}

const SOUNDS = ["br", "dr", "fl", "gr", "kl", "kr", "pl", "sk", "st", "tr", "v", "z", "k", "m", "n", "r"], ENDS = ["x", "k", "m", "n", "v", "z", "sk", "lk"], VOWELS = ["a", "e", "i", "o", "u"];
/** A word no model knows yet: it then comes to mean only what the LoRA teaches. */
export function newTrigger(random: () => number = Math.random): string {
  const one = (from: readonly string[]): string => from[Math.floor(random() * from.length) % from.length]!;
  return one(SOUNDS) + one(VOWELS) + one(["l", "m", "n", "r", "v", "z"]) + one(VOWELS) + one(ENDS);
}

const bits = (hex: string): bigint => { try { return /^[\da-f]{16}$/iu.test(hex) ? BigInt(`0x${hex}`) : 0n; } catch { return 0n; } };
const apart = (a: bigint, b: bigint): number => { let count = 0; for (let rest = a ^ b; rest; rest &= rest - 1n) count += 1; return count; };
/** Pictures that are nearly the same as an earlier one. */
export function copies(pictures: readonly TrainPicture[]): string[] {
  const seen: bigint[] = [], out: string[] = [];
  for (const row of pictures) { const hash = bits(row.hash); if (!hash) continue; if (seen.some((other) => apart(hash, other) <= NEAR)) out.push(row.id); else seen.push(hash); }
  return out;
}

/** What stands in the way of training, and what will show in the result. */
export function look(set: TrainSet, consentVersion: string): TrainFinding[] {
  const rows: TrainFinding[] = [], count = set.pictures.length, of = (test: (row: TrainPicture) => boolean): string[] => set.pictures.filter(test).map((row) => row.id), add = (code: string, level: TrainFinding["level"], zh: string, en: string, pictures?: string[]): void => { rows.push({ code, level, text: text(zh, en), ...(pictures ? { pictures } : {}) }); };
  const refused = of((row) => row.refused), bare = of((row) => !row.caption.trim()), small = of((row) => Math.min(row.width, row.height) < SMALL), twice = copies(set.pictures), blurred = of((row) => row.sharp !== null && row.sharp < BLURRED), marked = of((row) => row.marked);
  if (!set.target) add("no_target", "stop", "先选给哪个模型用", "Choose first which model it is for");
  if (count < LEAST) add("too_few", "stop", `至少要 ${LEAST} 张图，20 张左右最合适`, `At least ${LEAST} pictures are needed; about 20 is best`);
  else if (count < FEW[set.purpose]) add("few", "care", `${count} 张有点少，容易学得死板；补到 ${FEW[set.purpose]} 张以上会好很多`, `${count} pictures are few and make a stiff LoRA; ${FEW[set.purpose]} or more work much better`);
  if (refused.length) add("refused", "stop", `有 ${refused.length} 张图不能拿来练，请拿掉`, `Pictures that may not be used: ${refused.length}. Take them out`, refused);
  if (set.purpose !== "style" && !set.trigger.trim()) add("no_trigger", "stop", "要有一个触发词，画图时靠它叫出你教的东西", "A trigger word is needed: it calls up what you taught");
  if (bare.length) add("no_caption", "care", `有 ${bare.length} 张还没写说明。写清楚图里有什么，模型才分得出哪些是你要教的`, `Pictures without a caption: ${bare.length}. Captions tell the model what is not part of what you teach`, bare);
  if (twice.length) add("copies", "care", `有 ${twice.length} 张和别的图几乎一样，会让它只记住那一张`, `Near copies of another picture: ${twice.length}. They make the model remember just that one`, twice);
  if (small.length) add("small", "care", `有 ${small.length} 张太小（短边不到 ${SMALL} 像素），细节会糊`, `Small pictures (under ${SMALL} pixels on the short side): ${small.length}. Details will blur`, small);
  if (blurred.length) add("blurred", "care", `有 ${blurred.length} 张看起来不清楚，它会连模糊一起学`, `Pictures that look blurred: ${blurred.length}. The blur is learned as well`, blurred);
  if (marked.length) add("marked", "care", `有 ${marked.length} 张带水印、签名或标志，画出来也会有`, `Pictures with a watermark, signature or logo: ${marked.length}. It will show in the results`, marked);
  if (set.consent?.version !== consentVersion) add("no_consent", "stop", "请先确认你有权使用这些图片", "Please confirm that you may use these pictures");
  return rows;
}
