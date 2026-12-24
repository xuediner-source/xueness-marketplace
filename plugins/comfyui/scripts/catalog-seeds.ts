/**
 * What people decided for the model catalogue; everything else is read from its sources by build-catalog.ts.
 *
 * - `families`: name, maker, what a model is good at, how to write for it, and its licence as read on `READ_ON`.
 * - `memory`: the class ComfyUI loads it with. Its memory factor and latent grid come from ComfyUI's own source; a
 *   factor is written here only where ComfyUI works it out from the file.
 * - `quality`: Elo from blind votes. `board`: Artificial Analysis v2.1, read on `READ_ON` (1000 = FLUX.2 [dev] for
 *   pictures, Kling 3.0 Pro for video). `derived`: carried over from another public board, or from the hosted version
 *   of the same model; the reason stands next to it. A model on no board has no number.
 * - `picks`: the official template that is simplified into a recipe.
 */
import type { Family } from "../backend/src/families.ts";
import { text, type Task, type Text } from "../backend/src/types.ts";

export const READ_ON = "2026-12-24";
export const BOARDS = {
  t2i: "https://artificialanalysis.ai/image/leaderboard/text-to-image", edit: "https://artificialanalysis.ai/image/leaderboard/editing",
  t2v: "https://artificialanalysis.ai/video/leaderboard/text-to-video", i2v: "https://artificialanalysis.ai/video/leaderboard/image-to-video",
} as const;

export interface Quality { elo: number; basis: "board" | "derived"; from: Text }
/**
 * `patch`: pixels along one side of what the model counts as one token, where it is not 16. `time`: frames in one
 * step of the latent, where ComfyUI's latent format does not say it.
 */
export interface Memory { cls: string; factor?: number; patch?: number; time?: number }
export interface Pick {
  task: Task;
  template: string;
  /** Files of style LoRAs and the like that only the sample picture needs. */
  drop?: RegExp;
  /** The size to start from, where the template takes it from a selector. */
  size?: [number, number];
  multiple?: number;
  /** Clip lengths the model accepts, its frame rate, and the longest that makes sense. */
  clip?: { base: number; every: number; fps: number; seconds: number; max: number };
  /** The workflow draws at half size first and doubles it; the setting is the finished size. */
  half?: boolean;
  /** Nodes that take the size, where that cannot be seen from the workflow. */
  sizeAt?: string[];
  /** Values to set before anything else: "node.input". */
  set?: Record<string, unknown>;
}
type Seed = Omit<Family, "vram" | "ram" | "minComfy" | "licence"> & { licence: Family["licence"]; upstream: string; released: string; memory: Memory; quality?: Partial<Record<Task, Quality>>; picks: Pick[] };

const board = (elo: number, name: string): Quality => ({ elo, basis: "board", from: text(name, name) }), derived = (elo: number, zh: string, en: string): Quality => ({ elo, basis: "derived", from: text(zh, en) });
type Licence = Family["licence"];
const APACHE: Licence = { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", commercial: "yes", note: text("可以商用，保留版权声明即可", "Commercial use allowed; keep the copyright notice") };
const MIT: Licence = { name: "MIT", url: "https://opensource.org/license/mit", commercial: "yes", note: text("可以商用，保留版权声明即可", "Commercial use allowed; keep the copyright notice") };
const none = (name: string, url: string): Licence => ({ name, url, commercial: "no", note: text("只限非商业用途", "Non-commercial use only") });
const upTo = (name: string, url: string, zh: string, en: string): Licence => ({ name, url, commercial: "conditional", note: text(zh, en) });
const H3_AREAS = text("许可证不适用于欧盟、英国、韩国和美国，在这些地区使用要先另外取得授权", "The licence does not cover the EU, the UK, South Korea or the USA; use there needs separate permission");
const H3: Licence = { ...upTo("MiniMax H3 Community License", "https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE", "年营收 2000 万美元以下可以免费商用；商用产品的界面要标明 MiniMax H3；生成的内容不能拿去训练别的模型", "Free commercial use up to USD 20M yearly revenue; commercial products must show \"MiniMax H3\"; outputs may not train other models"), excluded: H3_AREAS };
const FLUX_NC = (repo: string): Licence => none("FLUX Non-Commercial License", `https://huggingface.co/black-forest-labs/${repo}/blob/main/LICENSE.md`);
const LTX2 = (file: string): Licence => upTo("LTX-2 Community License", `https://github.com/Lightricks/LTX-2/blob/main/${file}`, "年营收 1000 万美元以下可以免费商用", "Free commercial use up to USD 10M yearly revenue");

const DESCRIBE = "Natural-language description in English or Chinese, 40-150 words: subject, setting, composition, light, lens or medium, mood. Put exact lettering in double quotes.";
const NO_NEGATIVE = " A negative prompt has no effect: state what you want instead of what to avoid.", NEGATIVE = " A negative prompt works.";
const INSTRUCT = " For edits write one plain instruction naming what changes and what must stay the same.";
const H3_CLIP = { base: 5, every: 17, fps: 24, seconds: 5, max: 15 }, ltxClip = (fps: number, max: number) => ({ base: 1, every: 8, fps, seconds: 5, max });
const FILM = "80-150 words: subject and look, one clear motion that fits the clip length, setting, light, then one camera move. Describe motion in time order. For a picture start, describe only what moves and how the camera moves.";
const SOUND = " Then the sound: dialogue in quotes with the speaker, effects, ambience, music.";

export const FAMILY_SEEDS: readonly Seed[] = [
  // ---- pictures
  { id: "krea2", name: "Krea 2 Turbo", maker: "Krea", kind: "image", upstream: "krea/Krea-2-Turbo", released: "2026-06", memory: { cls: "Krea2" },
    licence: upTo("Krea 2 Community License", "https://krea.ai/krea-2-licensing", "全公司年营收 100 万美元以下可以免费商用", "Free commercial use while the whole company earns less than USD 1M a year"),
    summary: text("12B 图片模型，8 步出图，画面有质感、不塑料", "A 12B picture model that finishes in 8 steps, with texture instead of a plastic look"), promptGuide: DESCRIBE + NO_NEGATIVE,
    quality: { t2i: derived(1018, "同时发布的线上版 Krea 2 Medium Turbo", "the hosted Krea 2 Medium Turbo, released together") }, picks: [{ task: "t2i", template: "image_krea2_turbo_t2i_int8", drop: /krea2_darkbrush/u, size: [1024, 1024] }] },
  { id: "ming", name: "Ming-Image 0.2 Design", maker: "inclusionAI", kind: "image", upstream: "inclusionAI/Ming-Image-0.2-Design", released: "2026-11", memory: { cls: "MingImage" }, licence: MIT,
    summary: text("开放模型里盲测第一，最会做海报、排版和界面稿", "First among open models in blind votes; best at posters, layout and interface mock-ups"), promptGuide: `${DESCRIBE} For designs name every block of text and where it sits.${NO_NEGATIVE}`,
    quality: { t2i: board(1094, "Ming-Image-0.2-Design") }, picks: [{ task: "t2i", template: "image_ming_image_01_design_t2i", size: [1024, 1024] }, { task: "edit", template: "image_ming_image_01_design_image_edit" }] },
  { id: "h3image", name: "MiniMax H3 Image", maker: "MiniMax", kind: "image", upstream: "MiniMaxAI/MiniMax-H3-Image", released: "2026-11", memory: { cls: "MiniMaxH3Image" },
    licence: { ...upTo("MiniMax H3 Image Community License", "https://huggingface.co/MiniMaxAI/MiniMax-H3-Image/blob/main/LICENSE", "年营收 100 万美元以下可以免费商用，不能拿去对外提供托管服务", "Free commercial use up to USD 1M yearly revenue; not for a hosted service to others"), excluded: H3_AREAS },
    summary: text("改图盲测第一，画图也在前列。文本编码器有 32B，文件很大", "First at edits in blind votes and near the top at new pictures. Its 32B text encoder makes the files large"), promptGuide: `${DESCRIBE} For edits call the source <Picture 1> and give one instruction.${NO_NEGATIVE}`,
    quality: { t2i: board(1064, "H3-Image"), edit: board(1130, "H3-Image") }, picks: [{ task: "t2i", template: "image_minimax_h3_image_t2i", size: [1024, 1024] }, { task: "edit", template: "image_minimax_h3_image_edit" }] },
  { id: "flux3klein", name: "FLUX 3 Image Klein", maker: "Black Forest Labs", kind: "image", upstream: "black-forest-labs/flux-3-image-klein", released: "2026-10", memory: { cls: "Flux3", factor: 14.6 },
    licence: upTo("FLUX Kommunity License", "https://huggingface.co/black-forest-labs/flux-3-image-klein/blob/main/LICENSE.md", "年营收 500 万美元以下可以免费商用", "Free commercial use up to USD 5M yearly revenue"),
    summary: text("画图和改图都强，16 步，还能按布局摆放", "Strong at new pictures and edits, 16 steps, and follows a given layout"), promptGuide: DESCRIBE + INSTRUCT + NO_NEGATIVE,
    quality: { t2i: board(1037, "FLUX 3 Image Klein"), edit: board(1063, "FLUX 3 Image Klein") }, picks: [{ task: "t2i", template: "image_flux3_klein_distilled_t2i" }, { task: "edit", template: "image_flux3_klein_distilled_image_edit" }] },
  { id: "qwenturbo", name: "Qwen Image 2.1 Turbo", maker: "Alibaba Qwen", kind: "image", upstream: "Qwen/Qwen-Image-2.1-Turbo", released: "2026-10", memory: { cls: "QwenImage21" }, licence: none("Qwen Research License", "https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo/blob/main/LICENSE"),
    summary: text("Qwen Image 2.1 的快速版，排版和长段文字很强", "The fast version of Qwen Image 2.1; very strong at layout and long lettering"), promptGuide: `One detailed paragraph describing the finished picture, up to 200 words. Quote lettering exactly.${INSTRUCT}${NO_NEGATIVE}`,
    quality: { t2i: board(1025, "Qwen-Image-2.1-Turbo"), edit: board(1060, "Qwen-Image-2.1-Turbo") }, picks: [{ task: "t2i", template: "image_qwen_image_2_1_turbo_t2i", size: [1024, 1024] }, { task: "edit", template: "image_qwen_image_2_1_turbo_image_edit" }] },
  { id: "fibo2", name: "Fibo 2.0 Edit Turbo", maker: "Bria", kind: "image", upstream: "briaai/Fibo-2.0-edit-turbo", released: "2026-10", memory: { cls: "Fibo2" }, licence: none("CC BY-NC 4.0 (Bria Fibo)", "https://creativecommons.org/licenses/by-nc/4.0/"),
    summary: text("4 步改图，只用获得授权的素材训练", "Edits in 4 steps; trained on licensed material only"), promptGuide: `One plain English instruction naming what changes and what must stay the same.${NO_NEGATIVE}`,
    quality: { edit: derived(1088, "Fibo 2.0，它是那一个的 4 步版", "Fibo 2.0, whose 4-step version this is") }, picks: [{ task: "edit", template: "image_fibo2_edit_turbo_pe" }] },
  { id: "flux2dev", name: "FLUX.2 Dev", maker: "Black Forest Labs", kind: "image", upstream: "black-forest-labs/FLUX.2-dev", released: "2025-11", memory: { cls: "Flux2", factor: 29.3 }, licence: FLUX_NC("FLUX.2-dev"),
    summary: text("32B 大模型，细节和多图参考强，文件很大", "A 32B model, strong at detail and several reference pictures; very large files"), promptGuide: DESCRIBE + INSTRUCT + NO_NEGATIVE,
    quality: { t2i: board(1000, "FLUX.2 [dev]"), edit: board(1000, "FLUX.2 [dev]") }, picks: [{ task: "t2i", template: "image_flux2_text_to_image", size: [1024, 1024] }, { task: "edit", template: "image_flux2_fp8" }] },
  { id: "ernie", name: "ERNIE-Image Turbo", maker: "Baidu", kind: "image", upstream: "baidu/ERNIE-Image-Turbo", released: "2026-04", memory: { cls: "ErnieImage" }, licence: APACHE,
    summary: text("8 步出图，中文理解和中文字好", "Finishes in 8 steps; good at Chinese requests and Chinese lettering"), promptGuide: DESCRIBE + NO_NEGATIVE,
    quality: { t2i: derived(1000, "榜单旧版里 ERNIE Image 和 FLUX.2 [dev] Turbo 的差距", "ERNIE Image against FLUX.2 [dev] Turbo on the board's earlier scale") }, picks: [{ task: "t2i", template: "image_ernie_image_turbo" }] },
  { id: "ideogram46", name: "Ideogram 4.6 Dev", maker: "Ideogram", kind: "image", upstream: "ideogram-ai/Ideogram-4.6-dev", released: "2026-12", memory: { cls: "Ideogram46", factor: 11.6 },
    licence: none("Ideogram 4.6 Non-Commercial", "https://huggingface.co/ideogram-ai/Ideogram-4.6-dev/blob/main/model_licenses/LICENSE-IDEOGRAM-4-6-NON-COMMERCIAL"),
    summary: text("字体、海报和改图强", "Strong at type, posters and edits"), promptGuide: DESCRIBE + INSTRUCT + NO_NEGATIVE,
    quality: { t2i: derived(985, "线上版 Ideogram 4.6（High）", "the hosted Ideogram 4.6 (High)"), edit: derived(1088, "线上版 Ideogram 4.6（High）", "the hosted Ideogram 4.6 (High)") }, picks: [{ task: "t2i", template: "image_ideogram_4_6_text_to_image", size: [1024, 1024] }, { task: "edit", template: "image_ideogram_4_6_image_edit" }] },
  { id: "qwen2512", name: "Qwen-Image 2512", maker: "Alibaba Qwen", kind: "image", upstream: "Qwen/Qwen-Image-2512", released: "2025-12", memory: { cls: "QwenImage" }, licence: APACHE,
    summary: text("20B，可以商用的 Qwen 画图模型，人物和文字比初版好，配加速 LoRA 用 4 步", "20B; the Qwen picture model you may use commercially, better at people and lettering than the first one; 4 steps with its acceleration LoRA"), promptGuide: DESCRIBE + NO_NEGATIVE,
    quality: { t2i: derived(980, "Arena 榜上 Qwen Image Max 2512 排在 FLUX.2 [dev] 和 Z-Image 之间的位置", "Qwen Image Max 2512 between FLUX.2 [dev] and Z-Image on Arena") }, picks: [{ task: "t2i", template: "image_qwen_Image_2512", multiple: 16, set: { "238:229.value": true } }] },
  { id: "moss", name: "MOSS-Image", maker: "OpenMOSS", kind: "image", upstream: "OpenMOSS-Team/MOSS-Image-SFT", released: "2026-10", memory: { cls: "MOSSImage" }, licence: APACHE,
    summary: text("画图和改图同一套，提示词跟得紧，可以商用", "One model for pictures and edits that follows the prompt closely; commercial use allowed"), promptGuide: DESCRIBE + INSTRUCT + NEGATIVE,
    picks: [{ task: "t2i", template: "image_moss_image_t2i", size: [1024, 1024] }, { task: "edit", template: "image_moss_image_edit" }] },
  { id: "sensenova", name: "SenseNova U1.6 8B", maker: "SenseTime", kind: "image", upstream: "sensenova/SenseNova-U1.6-8B-MoT", released: "2026-11", memory: { cls: "SenseNovaU15", patch: 32 }, licence: APACHE,
    summary: text("一个文件包办，8 步，画图和改图都行", "A single file does everything: pictures and edits in 8 steps"), promptGuide: DESCRIBE + INSTRUCT + NO_NEGATIVE,
    picks: [{ task: "t2i", template: "image_sensenova_u16_t2i", size: [1024, 1024], set: { "34.value": true } }, { task: "edit", template: "image_sensenova_u16_image_edit", set: { "34.value": true, "75.value": false } }] },
  { id: "hidreamo1", name: "HiDream-O1-Image", maker: "HiDream", kind: "image", upstream: "HiDream-ai/HiDream-O1-Image", released: "2026-05", memory: { cls: "HiDreamO1", patch: 32 }, licence: MIT,
    summary: text("直接画 2048 像素，不用另外放大，步数多、慢", "Draws at 2048 pixels directly without upscaling; many steps and slow"), promptGuide: DESCRIBE + NEGATIVE,
    quality: { t2i: board(979, "HiDream-O1-Image") }, picks: [{ task: "t2i", template: "image_hidream_o1", set: { "230.sampler_name": "dpmpp_2m_sde" } }] },
  { id: "zimagebase", name: "Z-Image", maker: "Tongyi-MAI", kind: "image", upstream: "Tongyi-MAI/Z-Image", released: "2026-01", memory: { cls: "ZImage" }, licence: APACHE,
    summary: text("Z-Image 的完整版：变化更多，可以写「不想要的」，25 步", "The full Z-Image: more variety and a working negative prompt, 25 steps"), promptGuide: DESCRIBE + NEGATIVE, picks: [{ task: "t2i", template: "image_z_image_int8", size: [1024, 1024] }] },
  { id: "klein9b", name: "FLUX.2 Klein 9B", maker: "Black Forest Labs", kind: "image", upstream: "black-forest-labs/FLUX.2-klein-9B", released: "2026-01", memory: { cls: "Flux2", factor: 19.5 }, licence: FLUX_NC("FLUX.2-klein-9B"),
    summary: text("4 步改图，比 4B 版更准", "Edits in 4 steps, more precise than the 4B version"), promptGuide: DESCRIBE + INSTRUCT + NO_NEGATIVE,
    quality: { t2i: board(929, "FLUX.2 [klein] 9B"), edit: board(1009, "FLUX.2 [klein] 9B") }, picks: [{ task: "t2i", template: "image_flux2_text_to_image_9b", size: [1024, 1024] }, { task: "edit", template: "image_flux2_klein_image_edit_9b_distilled" }] },
  { id: "qwenedit", name: "Qwen-Image-Edit 2511", maker: "Alibaba Qwen", kind: "image", upstream: "Qwen/Qwen-Image-Edit-2511", released: "2025-12", memory: { cls: "QwenImage" }, licence: APACHE,
    summary: text("改图常用的模型，可以商用，LoRA 多，配加速 LoRA 用 4 步", "A widely used edit model; commercial use allowed, with many LoRAs, and 4 steps with its acceleration LoRA"), promptGuide: `One plain instruction in English or Chinese naming what changes and what must stay the same.${NO_NEGATIVE}`, picks: [{ task: "edit", template: "image_qwen_image_edit_2511_int8", set: { "170:168.value": true } }] },
  { id: "longcat", name: "LongCat-Image", maker: "Meituan LongCat", kind: "image", upstream: "meituan-longcat/LongCat-Image", released: "2025-12", memory: { cls: "LongCatImage" }, licence: APACHE,
    summary: text("6B，中文字准，可以商用", "6B, accurate Chinese lettering, commercial use allowed"), promptGuide: DESCRIBE + INSTRUCT + NEGATIVE, picks: [{ task: "t2i", template: "image_longcat_text_to_image", size: [1024, 1024] }, { task: "edit", template: "image_longcat_image_edit" }] },
  { id: "mageflow", name: "Mage-Flow Turbo", maker: "Microsoft", kind: "image", upstream: "Comfy-Org/Mage-Flow", released: "2026-07", memory: { cls: "MageFlow" }, licence: MIT,
    summary: text("4 步，文件小，画图和改图都有，适合显存少的电脑", "Four steps and small files, for pictures and edits; suits computers with little video memory"), promptGuide: DESCRIBE + INSTRUCT + NO_NEGATIVE,
    picks: [{ task: "t2i", template: "image_mage_flow_turbo_t2i_int8", size: [1024, 1024] }, { task: "edit", template: "image_mage_flow_edit_turbo_int8" }] },
  { id: "boogu", name: "Boogu-Image 0.1", maker: "Boogu", kind: "image", upstream: "Boogu/Boogu-Image-0.1-Turbo", released: "2026-06", memory: { cls: "Boogu" }, licence: APACHE,
    summary: text("4 步画图，改图版保留人物好", "Pictures in 4 steps; its edit version keeps characters well"), promptGuide: DESCRIBE + INSTRUCT, picks: [{ task: "t2i", template: "image_boogu_image_0_1_turbo_t2i", size: [1024, 1024] }, { task: "edit", template: "image_boogu_image_0_1_edit_int8" }] },
  { id: "joyai", name: "JoyAI-Image-Edit", maker: "JD", kind: "image", upstream: "jdopensource/JoyAI-Image-Edit", released: "2026-03", memory: { cls: "JoyImage" }, licence: APACHE,
    summary: text("改图，换背景和换视角好，40 步，慢", "Edits; good at new backgrounds and viewpoints. 40 steps, slow"), promptGuide: `One plain instruction naming what changes and what must stay the same.${NEGATIVE}`, picks: [{ task: "edit", template: "image_joyai_image_edit" }] },
  { id: "firered", name: "FireRed-Image-Edit 1.1", maker: "Xiaohongshu FireRed", kind: "image", upstream: "FireRedTeam/FireRed-Image-Edit-1.1", released: "2026-03", memory: { cls: "QwenImage" }, licence: APACHE,
    summary: text("改人像和穿搭好，8 步", "Good at portraits and outfits, 8 steps"), promptGuide: `One plain instruction naming what changes and what must stay the same.${NO_NEGATIVE}`, picks: [{ task: "edit", template: "image_firered_image_edit1_1", set: { "192:186.value": true } }] },
  { id: "hidream", name: "HiDream-I1 Fast / E1.1", maker: "HiDream", kind: "image", upstream: "HiDream-ai/HiDream-I1-Fast", released: "2025-04", memory: { cls: "HiDream", factor: 1.2 }, licence: MIT,
    summary: text("17B 的老一代模型，可以商用，画风多", "A 17B model of an earlier generation; commercial use allowed, many styles"), promptGuide: DESCRIBE + INSTRUCT + NEGATIVE, picks: [{ task: "t2i", template: "hidream_i1_fast" }, { task: "edit", template: "hidream_e1_1" }] },
  { id: "omnigen2", name: "OmniGen2", maker: "VectorSpaceLab", kind: "image", upstream: "OmniGen2/OmniGen2", released: "2025-06", memory: { cls: "Omnigen2" }, licence: APACHE,
    summary: text("画图和改图同一个文件，体积小", "One small file for pictures and edits"), promptGuide: DESCRIBE + INSTRUCT + NEGATIVE, picks: [{ task: "t2i", template: "image_omnigen2_t2i" }, { task: "edit", template: "image_omnigen2_image_edit" }] },
  { id: "ovis", name: "Ovis-Image 7B", maker: "AIDC-AI", kind: "image", upstream: "AIDC-AI/Ovis-Image-7B", released: "2025-11", memory: { cls: "Flux" }, licence: APACHE,
    summary: text("7B，专门练过画面里的文字", "7B, trained for lettering inside pictures"), promptGuide: DESCRIBE + NEGATIVE, picks: [{ task: "t2i", template: "image_ovis_text_to_image" }] },
  { id: "chroma", name: "Chroma1-HD", maker: "Lodestone Rock", kind: "image", upstream: "lodestones/Chroma1-HD", released: "2025-08", memory: { cls: "Chroma" }, licence: APACHE,
    summary: text("由 FLUX.1 Schnell 改来的 8.9B，画风自由，可以商用", "An 8.9B model made from FLUX.1 Schnell; free in style, commercial use allowed"), promptGuide: DESCRIBE + NEGATIVE, picks: [{ task: "t2i", template: "image_chroma_text_to_image" }] },
  { id: "anima", name: "Anima", maker: "CircleStone Labs", kind: "image", upstream: "circlestone-labs/Anima", released: "2026-01", memory: { cls: "Anima", factor: 1.33 }, licence: none("CircleStone Labs Non-Commercial License", "https://huggingface.co/circlestone-labs/Anima/blob/main/LICENSE.md"),
    summary: text("动漫和插画专用，2B，显存 6 GB 就能跑", "For anime and illustration; 2B, runs with 6 GB of video memory"), promptGuide: `Danbooru-style tags or plain sentences in English; put the character and the art style first.${NEGATIVE}`, picks: [{ task: "t2i", template: "image_anima_base_v1", size: [1024, 1024] }] },
  { id: "kandinsky5", name: "Kandinsky 5.0 Lite", maker: "Kandinsky Lab", kind: "image", upstream: "kandinskylab/Kandinsky-5.0-T2I-Lite", released: "2025-11", memory: { cls: "Kandinsky5Image" }, licence: MIT,
    summary: text("6B 图片模型，MIT 许可证，50 步", "A 6B picture model under the MIT licence, 50 steps"), promptGuide: DESCRIBE + NEGATIVE, picks: [{ task: "t2i", template: "image_kandinsky5_t2i" }] },
  { id: "schnell", name: "FLUX.1 Schnell", maker: "Black Forest Labs", kind: "image", upstream: "black-forest-labs/FLUX.1-schnell", released: "2024-07", memory: { cls: "FluxSchnell", factor: 3.1 }, licence: APACHE,
    summary: text("4 步的老牌快模型，LoRA 生态大，可以商用", "The established 4-step model with many LoRAs; commercial use allowed"), promptGuide: DESCRIBE + NO_NEGATIVE, quality: { t2i: board(743, "FLUX.1 [schnell]") }, picks: [{ task: "t2i", template: "flux_schnell_full_text_to_image" }] },
  { id: "flux1krea", name: "FLUX.1 Krea Dev", maker: "Black Forest Labs / Krea", kind: "image", upstream: "black-forest-labs/FLUX.1-Krea-dev", released: "2025-07", memory: { cls: "Flux" }, licence: FLUX_NC("FLUX.1-Krea-dev"),
    summary: text("FLUX.1 的写实调校版，能用 FLUX.1 的 LoRA", "FLUX.1 tuned for photographs; takes FLUX.1 LoRAs"), promptGuide: DESCRIBE + NO_NEGATIVE, picks: [{ task: "t2i", template: "flux1_krea_dev" }] },
  { id: "sd35", name: "Stable Diffusion 3.5 Large", maker: "Stability AI", kind: "image", upstream: "stabilityai/stable-diffusion-3.5-large", released: "2024-10", memory: { cls: "SD3" },
    licence: upTo("Stability AI Community License", "https://huggingface.co/stabilityai/stable-diffusion-3.5-large/blob/main/LICENSE.md", "年营收 100 万美元以下可以免费商用", "Free commercial use up to USD 1M yearly revenue"),
    summary: text("8B，一个文件，风格多样", "8B, a single file, varied styles"), promptGuide: DESCRIBE + NEGATIVE, picks: [{ task: "t2i", template: "sd3.5_simple_example" }] },
  { id: "pixeldit", name: "PixelDiT 1.3B", maker: "NVIDIA", kind: "image", upstream: "nvidia/PixelDiT-1300M-1024px", released: "2026-03", memory: { cls: "PixelDiTT2I" }, licence: none("NVIDIA Source Code License", "https://huggingface.co/nvidia/PixelDiT-1300M-1024px/blob/main/LICENSE"),
    summary: text("只有 1.3B，不用 VAE，显存 4 GB 也能试", "Only 1.3B and no VAE; worth trying with 4 GB of video memory"), promptGuide: DESCRIBE + NEGATIVE, picks: [{ task: "t2i", template: "image_pixeldit_t2i", size: [1024, 1024] }] },
  { id: "kontext", name: "FLUX.1 Kontext Dev", maker: "Black Forest Labs", kind: "image", upstream: "black-forest-labs/FLUX.1-Kontext-dev", released: "2025-05", memory: { cls: "Flux" }, licence: FLUX_NC("FLUX.1-Kontext-dev"),
    summary: text("改图模型的老前辈，保持人物一致好", "The earlier edit model; keeps a character consistent"), promptGuide: `One plain English instruction naming what changes and what must stay the same.${NO_NEGATIVE}`, picks: [{ task: "edit", template: "flux_kontext_dev_basic" }] },
  { id: "fluxfill", name: "FLUX.1 Fill Dev", maker: "Black Forest Labs", kind: "image", upstream: "black-forest-labs/FLUX.1-Fill-dev", released: "2024-11", memory: { cls: "FluxInpaint", factor: 3.1 }, licence: FLUX_NC("FLUX.1-Fill-dev"),
    summary: text("专门补画涂掉的地方，接缝自然", "Made for filling a painted area, with natural seams"), promptGuide: `Describe what the painted part should show, in English.${NO_NEGATIVE}`, picks: [{ task: "inpaint", template: "flux_fill_inpaint_example" }] },
  { id: "kandinskysr", name: "Kandinsky ImageSR 2.0", maker: "Kandinsky Lab", kind: "image", upstream: "kandinskylab/Kandinsky-ImageSR-2.0", released: "2026-11", memory: { cls: "KandinskyImageSR", factor: 1.25 }, licence: MIT,
    summary: text("专门放大图片，MIT 许可证", "Made for enlarging pictures, under the MIT licence"), promptGuide: "It takes no prompt.", picks: [{ task: "upscale", template: "utility_kandinsky_imagesr_2_0_upscale_image" }] },
  // ---- video
  { id: "pikah3", name: "Pika H3 Flex", maker: "Pika", kind: "video", upstream: "Pika-Labs/Pika-H3-Flex", released: "2026-10", memory: { cls: "MiniMaxH3", patch: 32 }, licence: H3,
    summary: text("H3 加上 Pika 的加速 LoRA，步数少很多，有声音", "H3 with Pika's acceleration LoRA: far fewer steps, with sound"), promptGuide: FILM + SOUND + NO_NEGATIVE,
    quality: { t2v: board(1119, "Pika H3 Flex"), i2v: board(1112, "Pika H3 Flex") }, picks: [{ task: "t2v", template: "video_pika_h3_flex_t2v", size: [864, 480], multiple: 32, clip: H3_CLIP }, { task: "i2v", template: "video_pika_h3_flex_fl2va", size: [864, 480], multiple: 32, clip: H3_CLIP }] },
  { id: "fasth3", name: "FastH3 8-step", maker: "FastVideo", kind: "video", upstream: "FastVideo/FastVideo-FastH3-Comfy", released: "2026-09", memory: { cls: "MiniMaxH3", patch: 32 }, licence: H3,
    summary: text("H3 的 8 步蒸馏版，文件比原版小，有声音", "An 8-step distilled H3 with smaller files and sound"), promptGuide: FILM + SOUND + NO_NEGATIVE,
    picks: [{ task: "t2v", template: "video_fastvideo_fasth3_t2v", size: [864, 480], multiple: 32, clip: H3_CLIP }, { task: "i2v", template: "video_fastvideo_fasth3_i2v", size: [864, 480], multiple: 32, clip: H3_CLIP }] },
  { id: "ltx25", name: "LTX-2.5", maker: "Lightricks", kind: "video", upstream: "Lightricks/LTX-2.5", released: "2026-08", memory: { cls: "LTXAV", factor: 0.077, patch: 32 }, licence: LTX2("LICENSE-2_x"),
    summary: text("22B，出片快，有声音，最高 1080p", "22B, quick, with sound, up to 1080p"), promptGuide: FILM + SOUND, quality: { t2v: board(933, "LTX-2.5 Fast"), i2v: board(912, "LTX-2.5 Fast") }, picks: [{ task: "t2v", template: "video_ltx2_5_t2v", size: [1280, 704], half: true, multiple: 64, clip: ltxClip(24, 20) }, { task: "i2v", template: "video_ltx2_5_i2v", size: [1280, 704], half: true, multiple: 64, clip: ltxClip(24, 20) }] },
  { id: "ltx23", name: "LTX-2.3", maker: "Lightricks", kind: "video", upstream: "Lightricks/LTX-2.3", released: "2026-03", memory: { cls: "LTXAV", factor: 0.077, patch: 32 }, licence: LTX2("LICENSE-2"),
    summary: text("22B，出片快，有声音，不用登录就能下载", "22B, quick, with sound, and free to download without an account"), promptGuide: FILM + SOUND, quality: { t2v: board(828, "LTX-2.3 Fast"), i2v: board(826, "LTX-2.3 Fast") }, picks: [{ task: "t2v", template: "video_ltx2_3_t2v", half: true, multiple: 64, clip: ltxClip(25, 10) }, { task: "i2v", template: "video_ltx2_3_i2v", half: true, multiple: 64, clip: ltxClip(25, 10) }] },
  { id: "ltx2", name: "LTX-2 Distilled", maker: "Lightricks", kind: "video", upstream: "Lightricks/LTX-2", released: "2026-01", memory: { cls: "LTXAV", factor: 0.077, patch: 32 }, licence: LTX2("LICENSE-2"),
    summary: text("19B 的上一代，有声音", "The previous 19B generation, with sound"), promptGuide: FILM + SOUND, quality: { t2v: derived(853, "Arena 榜上的 LTX-2 19B", "LTX-2 19B on Arena"), i2v: derived(789, "Arena 榜上的 LTX-2 Pro", "LTX-2 Pro on Arena") }, picks: [{ task: "t2v", template: "video_ltx2_t2v_distilled", sizeAt: ["177:131"], multiple: 64, clip: ltxClip(24, 10) }, { task: "i2v", template: "video_ltx2_i2v_distilled", sizeAt: ["102"], multiple: 64, clip: ltxClip(25, 10) }] },
  { id: "hunyuan15", name: "HunyuanVideo 1.5", maker: "Tencent", kind: "video", upstream: "tencent/HunyuanVideo-1.5", released: "2025-11", memory: { cls: "HunyuanVideo15" },
    licence: { ...upTo("Tencent Hunyuan Community License", "https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5/blob/master/LICENSE", "月活 1 亿以下可以免费商用", "Free commercial use up to 100 million monthly users"), excluded: text("许可证不适用于欧盟、英国和韩国", "The licence does not cover the EU, the UK or South Korea") },
    summary: text("8.3B，720p，动作稳", "8.3B, 720p, steady motion"), promptGuide: FILM + NEGATIVE, quality: { i2v: derived(821, "Arena 榜上的 HunyuanVideo-1.5", "HunyuanVideo-1.5 on Arena") },
    picks: [{ task: "t2v", template: "video_hunyuan_video_1.5_720p_t2v", multiple: 16, clip: { base: 1, every: 4, fps: 24, seconds: 5, max: 10 } }, { task: "i2v", template: "video_hunyuan_video_1.5_720p_i2v", multiple: 16, clip: { base: 1, every: 4, fps: 24, seconds: 5, max: 10 } }] },
  { id: "wan21s", name: "Wan 2.1 1.3B", maker: "Alibaba Wan", kind: "video", upstream: "Wan-AI/Wan2.1-T2V-1.3B", released: "2025-02", memory: { cls: "WAN21_T2V", factor: 0.69 }, licence: APACHE,
    summary: text("最小的视频模型，480p，显存 6 GB 能试", "The smallest video model: 480p, worth trying with 6 GB of video memory"), promptGuide: FILM + NEGATIVE, picks: [{ task: "t2v", template: "text_to_video_wan", multiple: 16, clip: { base: 1, every: 4, fps: 16, seconds: 3, max: 5 } }] },
  { id: "kandinsky5v", name: "Kandinsky 5.0 Video Lite", maker: "Kandinsky Lab", kind: "video", upstream: "kandinskylab/Kandinsky-5.0-T2V-Lite-sft-5s", released: "2025-09", memory: { cls: "Kandinsky5" }, licence: MIT,
    summary: text("2B，MIT 许可证，文件小", "2B, MIT licence, small files"), promptGuide: FILM + NEGATIVE, picks: [{ task: "t2v", template: "video_kandinsky5_t2v", multiple: 16, clip: { base: 1, every: 4, fps: 24, seconds: 5, max: 10 } }, { task: "i2v", template: "video_kandinsky5_i2v", clip: { base: 1, every: 4, fps: 24, seconds: 5, max: 10 } }] },
  { id: "relayvsr", name: "RelayVSR", maker: "lightx2v", kind: "video", upstream: "Comfy-Org/RelayVSR", released: "2026-11", memory: { cls: "WAN22_RelayVSR", factor: 1.38 }, licence: APACHE,
    summary: text("一步把视频放大四倍", "Enlarges a video four times in one step"), promptGuide: "It takes no prompt.", picks: [{ task: "vupscale", template: "utility_relayvsr_video_x4_upscale" }] },
];

/** The same facts for the families whose recipes are written by hand. */
export const BUILT_IN: Readonly<Record<string, { memory: Memory; released: string; quality?: Partial<Record<Task, Quality>> }>> = {
  zimage: { memory: { cls: "ZImage" }, released: "2025-11", quality: { t2i: board(935, "Z-Image Turbo") } },
  klein: { memory: { cls: "Flux2", factor: 14.6 }, released: "2026-01", quality: { t2i: board(835, "FLUX.2 [klein] 4B"), edit: board(935, "FLUX.2 [klein] 4B") } },
  qwen: { memory: { cls: "QwenImage21" }, released: "2026-09", quality: { t2i: board(1046, "Qwen-Image-2.1"), edit: board(1084, "Qwen-Image-2.1") } },
  sdxl: { memory: { cls: "SDXL" }, released: "2023-07" },
  seedvr2: { memory: { cls: "SeedVR2", time: 4 }, released: "2025-06" },
  wan5b: { memory: { cls: "WAN22_T2V", factor: 1.38, patch: 32 }, released: "2025-07" },
  wan14b: { memory: { cls: "WAN21_T2V", factor: 2.3 }, released: "2025-07", quality: { t2v: derived(833, "Arena 榜上的 Wan 2.2 T2V 14B", "Wan 2.2 T2V 14B on Arena"), i2v: derived(798, "Arena 榜上的 Wan 2.2 A14B", "Wan 2.2 A14B on Arena") } },
  h3: { memory: { cls: "MiniMaxH3", patch: 32 }, released: "2026-07", quality: { t2v: board(1162, "MiniMax H3 (768p)"), i2v: board(1131, "MiniMax H3 (768p)") } },
};
