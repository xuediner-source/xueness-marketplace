/**
 * The model families: licence, what they are good at, and how their prompts are written. The first eight have recipes
 * written by hand; the rest come from the generated catalogue. Licences were read from the model pages on 2026-12-24.
 */
import { CATALOGUE, type CatalogueFamily, type Licence, type Memory, type Qualities } from "./catalogue.ts";
import type { FileId } from "./model-files.ts";
import { text, type Text } from "./types.ts";

export interface Family {
  id: string;
  name: string;
  maker: string;
  kind: "image" | "video";
  summary: Text;
  licence: Licence;
  /** How to write for it; given to the text model. */
  promptGuide: string;
  /** Oldest ComfyUI that runs it; empty when each recipe says so itself. */
  minComfy: string;
  /** The day the studio took it in by itself, from an official template that came out later. */
  learned?: string;
}

const APACHE = { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", commercial: "yes", note: text("可以商用，保留版权声明即可", "Commercial use allowed; keep the copyright notice") } as const;

const BUILT_IN = {
  zimage: {
    id: "zimage", name: "Z-Image Turbo", maker: "Tongyi-MAI", kind: "image", licence: APACHE, minComfy: "0.11.0",
    summary: text("6B 图片模型，8 步出图，写实和中英文字都稳。文件小，适合先试手", "A 6B picture model that finishes in 8 steps; good at realism and at Chinese and English lettering. Small files, good for a first try"),
    promptGuide: "Natural-language description in English or Chinese, 40-120 words: subject, setting, composition, light, lens or medium, mood. Put exact lettering in double quotes. It runs at CFG 1, so a negative prompt has no effect: state what you want instead of what to avoid.",
  },
  klein: {
    id: "klein", name: "FLUX.2 Klein 4B", maker: "Black Forest Labs", kind: "image", licence: APACHE, minComfy: "0.12.0",
    summary: text("4 步出图，最擅长「照一句话改图」，最多参考两张图", "Four steps; best at changing a picture from one sentence, with up to two reference pictures"),
    promptGuide: "For edits write one plain instruction naming what changes and what must stay the same (\"Change the bag to blue leather, keep the woman, pose and background unchanged\"). Refer to references as image 1 and image 2. For new pictures write a natural description. CFG is 1, so a negative prompt has no effect.",
  },
  qwen: {
    id: "qwen", name: "Qwen Image 2.1", maker: "Alibaba Qwen", kind: "image", minComfy: "0.44.0",
    licence: { name: "Qwen Research License", url: "https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE", commercial: "no", note: text("只限研究和非商业用途", "Research and non-commercial use only") },
    summary: text("排版、长段文字和多图编辑很强。许可证不允许商用", "Very strong at layout, long lettering and multi-picture edits. Its licence does not allow commercial use"),
    promptGuide: "One detailed English paragraph describing the finished picture, up to 200 words. Quote lettering exactly. For edits give an instruction and name the references as image 1, image 2. Runs at CFG 1.",
  },
  sdxl: {
    id: "sdxl", name: "SDXL 1.0", maker: "Stability AI", kind: "image", minComfy: "0.3.0",
    licence: { name: "CreativeML Open RAIL++-M", url: "https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/blob/main/LICENSE.md", commercial: "yes", note: text("可以商用，但要遵守使用限制条款", "Commercial use allowed within its use restrictions") },
    summary: text("老牌模型，LoRA 和社区模型最多，可以换成你自己的 checkpoint", "The established model with the most LoRAs and community versions; you can swap in your own checkpoint"),
    promptGuide: "Comma-separated phrases in English, most important first, 20-60 words, then style and quality words. A negative prompt works: list defects to avoid (blurry, extra fingers, watermark, text).",
  },
  seedvr2: {
    id: "seedvr2", name: "SeedVR2", maker: "ByteDance Seed", kind: "image", licence: APACHE, minComfy: "0.20.0",
    summary: text("一步放大并修复细节，图片和视频都能用", "One-step upscaling that restores detail, for pictures and video"),
    promptGuide: "It takes no prompt.",
  },
  wan5b: {
    id: "wan5b", name: "Wan 2.2 5B", maker: "Alibaba Wan", kind: "video", licence: APACHE, minComfy: "0.3.46",
    summary: text("720p 24 帧的入门视频模型，文生视频和图生视频共用一个文件", "The entry video model: 720p at 24 fps, one file for text and picture starts"),
    promptGuide: "80-120 words in English or Chinese: subject and look, one clear motion that fits the clip length, setting, light, then one camera move (slow push-in, pan left, tracking shot, static). Describe motion in time order. For a picture start, describe only what moves and how the camera moves, not what is already visible. A negative prompt works.",
  },
  wan14b: {
    id: "wan14b", name: "Wan 2.2 14B", maker: "Alibaba Wan", kind: "video", licence: APACHE, minComfy: "0.3.46",
    summary: text("画面和动作都更好，两个 14B 模型接力。打开「快速」只要 4 步", "Better picture and motion, two 14B models in turn. \"Fast\" needs only 4 steps"),
    promptGuide: "80-120 words in English or Chinese: subject and look, one clear motion that fits the clip length, setting, light, then one camera move. Describe motion in time order. For a picture start, describe only what moves and how the camera moves. With the fast option CFG is 1 and a negative prompt has no effect.",
  },
  h3: {
    id: "h3", name: "MiniMax H3", maker: "MiniMax", kind: "video", minComfy: "0.38.0",
    licence: {
      name: "MiniMax H3 Community License", url: "https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE", commercial: "conditional",
      note: text("年营收 2000 万美元以下可以免费商用；商用产品的界面要标明 MiniMax H3；生成的内容不能拿去训练别的模型", "Free commercial use up to USD 20M yearly revenue; commercial products must show \"MiniMax H3\"; outputs may not train other models"),
      excluded: text("许可证不适用于欧盟、英国、韩国和美国，在这些地区使用要先另外取得授权", "The licence does not cover the EU, the UK, South Korea or the USA; use there needs separate permission"),
    },
    summary: text("画面和声音一起生成，最长约 15 秒，盲测第一。文件大", "Makes picture and sound together, up to about 15 seconds; first in blind votes. Large files"),
    promptGuide: "Write a short director's brief: overall look first, then a timeline with seconds in brackets ([0s-2s] ..., [2s-5s] ...), one camera move per beat, then sound: dialogue in quotes with the speaker, effects, ambience, music. Keep the timeline inside the clip length. For a picture start call it <Picture 1> and describe what happens next. No negative prompt.",
  },
} as const satisfies Record<string, Family>;

export type FamilyId = string;
const toFamily = ({ id, name, maker, kind, summary, licence, promptGuide, learned }: CatalogueFamily): Family => ({ id, name, maker, kind, summary, licence, promptGuide, minComfy: "", ...(learned ? { learned } : {}) });
const ALL: Record<FamilyId, Family> = { ...BUILT_IN, ...Object.fromEntries(CATALOGUE.families.map((row) => [row.id, toFamily(row)])) };
/** Grows when the studio takes in a model that came out later (learned.ts). */
export const FAMILIES: Readonly<Record<FamilyId, Family>> = ALL;
export function addFamily(row: CatalogueFamily): void { ALL[row.id] = toFamily(row); CATALOGUE.families.push(row); }
export function dropFamily(id: FamilyId): void { delete ALL[id]; const at = CATALOGUE.families.findIndex((row) => row.id === id); if (at >= 0) CATALOGUE.families.splice(at, 1); }
export const family = (id: FamilyId): Family => FAMILIES[id]!;

/** The numbers behind a family: what ComfyUI expects it to need, its scores, and when it came out. */
export interface Facts { memory: Memory; quality?: Qualities; released: string }
export const facts = (id: FamilyId): Facts => CATALOGUE.builtIn[id] ?? CATALOGUE.families.find((row) => row.id === id)!;

/** A part a recipe loads; the first file is what gets downloaded, any of them will do when already there. */
export type Part = readonly FileId[];
