/** Names and plain-word explanations that several views use. */
import type { JobState, ParamKey, Task } from "./api";
import type { Text } from "./i18n";
import type { SourceId } from "./loraApi";

const w = (zh: string, en: string): Text => ({ zh, en });

export const SOURCE_NAMES: Readonly<Record<SourceId, string>> = { civitai: "Civitai", huggingface: "Hugging Face", modelscope: "ModelScope" };

export const TASK_WORDS: Readonly<Record<Task, { name: Text; hint: Text }>> = {
  t2i: { name: w("画图", "Picture"), hint: w("从文字画一张图", "Draw a picture from text") },
  edit: { name: w("改图", "Edit"), hint: w("给一张图，说哪里要改，其余不动", "Give a picture and say what to change; the rest stays") },
  i2i: { name: w("重画", "Redraw"), hint: w("照着一张图的样子重画，适合换风格", "Draw a picture again in another style") },
  inpaint: { name: w("局部重画", "Repaint"), hint: w("涂出一块，只重画那里", "Paint over a part; only that is redrawn") },
  upscale: { name: w("放大", "Upscale"), hint: w("放大并修复细节", "Enlarge and restore detail") },
  t2v: { name: w("做视频", "Video"), hint: w("从文字做一段短视频", "Make a short video from text") },
  i2v: { name: w("图变视频", "Animate"), hint: w("让一张图动起来", "Bring a picture to life") },
  vupscale: { name: w("视频放大", "Upscale video"), hint: w("放大并修复一段视频", "Enlarge and restore a video") },
  custom: { name: w("自己的工作流", "Own workflow"), hint: w("打开的工作流或模板", "An opened workflow or template") },
};
export const VIDEO_TASKS: ReadonlySet<Task> = new Set<Task>(["t2v", "i2v", "vupscale"]);
export const NO_PROMPT: ReadonlySet<Task> = new Set<Task>(["upscale", "vupscale"]);

export const STATE_WORDS: Readonly<Record<JobState, Text>> = {
  waiting: w("正在送出", "Sending"), queued: w("排队中", "Waiting"), running: w("正在画", "Drawing"), done: w("完成", "Done"), failed: w("没成功", "Failed"), cancelled: w("已取消", "Cancelled"), lost: w("中断了", "Lost"),
};

/** Every setting in plain words: what it does, and what to do with it. */
export const PARAM_WORDS: Readonly<Partial<Record<ParamKey | "loras", { name: Text; hint: Text }>>> = {
  width: { name: w("宽", "Width"), hint: w("画面的宽，单位是像素。越大越慢，也越吃显存", "Width in pixels. Larger is slower and needs more video memory") },
  height: { name: w("高", "Height"), hint: w("画面的高，单位是像素", "Height in pixels") },
  steps: { name: w("步数", "Steps"), hint: w("把噪点一步步变成画面要走多少步。太少会糊，多到一定程度就没有区别，只是更慢", "How many steps turn noise into a picture. Too few looks rough; beyond a point more only takes longer") },
  cfg: { name: w("贴合度", "Guidance"), hint: w("听话的程度（CFG）。高了更照提示词来，但颜色会过火；快速模型固定用 1", "How closely the prompt is followed (CFG). High values obey more but burn the colours; fast models stay at 1") },
  seed: { name: w("种子", "Seed"), hint: w("决定起始噪点的数字。同样的种子和设置会得到同一张图；留空每次都不一样", "The number behind the starting noise. The same seed and settings give the same picture; empty means a new one each time") },
  batch: { name: w("一次几张", "At once"), hint: w("同一批一起画几张，比分开画快，但更吃显存", "How many pictures are drawn together. Faster than one by one, but needs more video memory") },
  denoise: { name: w("改动幅度", "Amount of change"), hint: w("0 是完全不变，1 是完全不管原图。换风格从 0.5 左右试起", "0 changes nothing, 1 ignores the source. For a new style start around 0.5") },
  sampler: { name: w("采样器", "Sampler"), hint: w("去噪用的算法。每个模型都有配好的，一般不用动", "The method that removes the noise. Each recipe comes with one that suits its model") },
  scheduler: { name: w("调度器", "Scheduler"), hint: w("每一步去掉多少噪点的安排，和采样器配套", "How much noise each step removes; it goes with the sampler") },
  shift: { name: w("噪声偏移", "Noise shift"), hint: w("把力气更多放在构图（大）还是细节（小）", "More effort on composition (high) or on detail (low)") },
  seconds: { name: w("时长", "Length"), hint: w("视频几秒。越长越慢，也越吃显存", "Seconds of video. Longer is slower and needs more video memory") },
  fps: { name: w("帧率", "Frame rate"), hint: w("每秒几张画面。跟着模型的默认值走最自然", "Frames per second. The model's own value looks most natural") },
  scale: { name: w("放大倍数", "Scale"), hint: w("2 就是长宽各变成两倍，像素是四倍", "2 doubles each side, which is four times the pixels") },
  turbo: { name: w("快速", "Fast"), hint: w("用加速 LoRA，几步就出结果，细节会少一点", "Uses an acceleration LoRA: a few steps instead of many, with slightly less detail") },
  grow: { name: w("扩边", "Grow the area"), hint: w("把你涂的地方往外扩几个像素，接缝更自然", "Widens the painted area by some pixels, so the seam blends in") },
  checkpoint: { name: w("用哪个模型文件", "Model file"), hint: w("换成你自己下载的 SD 1.5 或 SDXL 模型", "Use an SD 1.5 or SDXL model of your own") },
  lora: { name: w("LoRA", "LoRA"), hint: w("一个小的附加模型，加上特定的风格或人物。要和主模型同一系列", "A small add-on that brings a style or a character. It must belong to the same model family") },
  loraStrength: { name: w("LoRA 强度", "LoRA strength"), hint: w("加多少，1 是原样，0.6 到 0.9 比较自然", "How much of it: 1 is as made, 0.6 to 0.9 looks natural") },
  loras: { name: w("LoRA", "LoRA"), hint: w("加在主模型上的小文件，带来一种画风或一个人物，最多同时用 5 个。λ 是强度，1 是原样，0.6 到 0.9 比较自然", "Small files on top of the main model that bring a style or a character, up to 5 at once. λ is the strength: 1 is as made, 0.6 to 0.9 looks natural") },
  negative: { name: w("不想要的", "Avoid"), hint: w("写出不想看到的东西。只有贴合度大于 1 时才有作用", "What should not appear. It only works with guidance above 1") },
  encoderOnCpu: { name: w("省显存", "Save video memory"), hint: w("把读提示词的模型放到内存和处理器上，画图的模型就有更多显存。开头会慢几秒", "Reads the prompt on the processor, which leaves more video memory for drawing. The start takes a few seconds longer") },
};

export interface Shape { id: string; name: Text; ratio: number }
export const SHAPES: readonly Shape[] = [
  { id: "1:1", name: w("方形", "Square"), ratio: 1 }, { id: "4:3", name: w("横幅", "Landscape"), ratio: 4 / 3 }, { id: "3:2", name: w("相机横拍", "Photo"), ratio: 3 / 2 }, { id: "16:9", name: w("宽屏", "Widescreen"), ratio: 16 / 9 },
  { id: "3:4", name: w("竖幅", "Portrait"), ratio: 3 / 4 }, { id: "2:3", name: w("相机竖拍", "Upright photo"), ratio: 2 / 3 }, { id: "9:16", name: w("手机竖屏", "Phone"), ratio: 9 / 16 }, { id: "21:9", name: w("电影宽幅", "Cinema"), ratio: 21 / 9 },
];
/** Sides of a shape that keep the pixel count, on the model's grid. */
export function sides(ratio: number, pixels: number, multiple: number): { width: number; height: number } {
  const snap = (value: number): number => Math.max(multiple, Math.round(value / multiple) * multiple);
  return { width: snap(Math.sqrt(pixels * ratio)), height: snap(Math.sqrt(pixels / ratio)) };
}
/** The nearest named shape, allowing for sizes that were rounded to a model's grid. */
export function shapeOf(width: number, height: number): string | null {
  const off = (shape: Shape): number => Math.abs(Math.log(width / height / shape.ratio)), best = [...SHAPES].sort((a, b) => off(a) - off(b))[0]!;
  return off(best) < 0.05 ? best.id : null;
}
