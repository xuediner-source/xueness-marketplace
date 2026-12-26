/**
 * Chinese names for the nodes of the recipes, ComfyUI's own usual ones among them, and for the inputs people change most. The workflow itself keeps
 * its English names, because ComfyUI's own editor shows them too; anything not listed here is shown as it is.
 */
import type { Graph, NodeSpec } from "./api";

const TITLES: Readonly<Record<string, string>> = {
  "Audio VAE": "声音 VAE", Canvas: "画布", Checkpoint: "模型文件", Condition: "画面条件", Decode: "解码成图", "Decode picture": "解码画面", "Decode sound": "解码声音", Denoise: "去噪", Enlarge: "放大", 
  "Fit the frame": "对齐尺寸", "Frames and sound": "画面和声音", "Grow mask": "扩边", "Mask as picture": "遮罩转成图片", "Fade the rim": "边缘渐变", "Soft mask": "柔和的遮罩", Guidance: "引导", "Join frames": "拼成视频", "Join picture and sound": "合并画面和声音", "Join stretches": "接起分段", "Keep the colours": "保持颜色", "Keep the rest": "保留其余部分", "Last frame": "最后一帧",
  Mask: "遮罩", "Negative prompt": "不想要的", "No negative": "不用反向提示", Noise: "起始噪点", "Noise schedule": "去噪安排", "Noise shift": "噪声偏移", "Only the painted part": "只重画涂到的地方", "Painted area": "涂出的区域", "Picture model": "图片模型", Prepare: "预处理",
  Prompt: "提示词", "Prompt and canvas": "提示词和画布", "Read picture": "读入图片", "Restoration model": "修复模型", Restore: "修复", "Same size as the picture": "和图片一样大", Sampler: "采样", "Sampler, noisy half": "采样（前半）", "Sampler, clean half": "采样（后半）", Save: "保存", "Soft edge": "柔化边缘",
  "Source picture": "原图", "Source video": "原视频", "Split into stretches": "分段", "Start from the picture": "从图片开始", "Text encoder": "文本编码器", "Video model": "视频模型", "Video model, clean half": "视频模型（后半）", "Video model, noisy half": "视频模型（前半）", "Video VAE": "视频 VAE", "Working size": "工作尺寸",
  // ComfyUI's own names, as the recipes made from its templates carry them.
  "Load Diffusion Model": "主模型", "Load CLIP": "文本编码器", "Load CLIP (Dual)": "文本编码器（两个）", "Load CLIP (Quadruple)": "文本编码器（四个）", "Load VAE": "VAE", "Load Checkpoint": "模型文件", "Load LoRA": "LoRA", "Load Image": "读入图片", "Load Video": "读入视频", "Load First Frame": "第一帧", "First frame": "第一帧",
  "CLIP Text Encode (Prompt)": "提示词", "CLIP Text Encode (Positive Prompt)": "提示词", "CLIP Text Encode (Negative Prompt)": "不想要的", "Positive Prompt": "提示词", "Negative Prompt": "不想要的", "Conditioning Zero Out": "不用反向提示", "Set Reference Latent": "参考图", "Set Reference Multi Latent": "参考图",
  "Empty Latent Image": "画布", EmptySD3LatentImage: "画布", "Empty Flux 2 Latent": "画布", "Empty LTXV Latent Video": "画布", "Empty LTXV Latent Audio": "空白声音", "Empty Hunyuan Video 1.5 Latent": "画布", "Empty HiDream-O1 Latent Image": "画布", "Empty Image": "空白图片",
  KSampler: "采样", KSamplerSelect: "采样器", SamplerCustomAdvanced: "去噪", RandomNoise: "起始噪点", "Random Noise": "起始噪点", "CFG Guider": "引导", "Basic Guider": "引导", FluxGuidance: "引导强度", BasicScheduler: "去噪安排", Flux2Scheduler: "去噪安排", ManualSigmas: "去噪安排", ModelSamplingSD3: "噪声偏移", ModelSamplingAuraFlow: "噪声偏移", ModelSamplingFlux: "噪声偏移",
  "VAE Decode": "解码成图", "VAE Decode (Tiled)": "分块解码", "VAE Decode Audio": "解码声音", "LTXV Audio VAE Decode": "解码声音", "VAE Encode": "读入图片", "Save Image": "保存", "Save Image (Advanced)": "保存", "Save Video": "保存", "Create Video": "拼成视频", "Get Image Size": "图片尺寸", "Resize Image/Mask": "调整尺寸",
  "Scale Image to Total Pixels": "工作尺寸", "Upscale Image By": "放大", "Load Latent Upscale Model": "放大模型", LTXVLatentUpsampler: "放大两倍", "Concat AV Latent": "合并画面和声音", "Separate AV Latent": "分开画面和声音", "Load LTXV Audio VAE": "声音 VAE", "Load LTXV Audio Text Encoder": "文本编码器", "MiniMax H3 Image to Video": "提示词和画布", "Split Image into List of Tiles": "切成小块", "Merge List of Tiles to Image": "拼回整张", "Transfer Color": "保持颜色",
};
const INPUTS: Readonly<Record<string, string>> = {
  text: "文字", prompt: "提示词", width: "宽", height: "高", steps: "步数", cfg: "贴合度", seed: "种子", noise_seed: "种子", denoise: "改动幅度", batch_size: "一次几张", length: "帧数", fps: "帧率", image: "图片", video: "视频", file: "文件",
  strength_model: "强度", scale_by: "倍数", megapixels: "百万像素", sampler_name: "采样器", scheduler: "调度器", shift: "偏移", filename_prefix: "文件名", ckpt_name: "模型文件", unet_name: "模型文件", lora_name: "LoRA", vae_name: "VAE",
};

/** What a node is called: its own name in this workflow, else the installation's title. */
export function nodeTitle(graph: Graph, id: string, specs: ReadonlyMap<string, NodeSpec>, locale: string): string {
  const node = graph[id], title = node?._meta?.title ?? specs.get(node?.class_type ?? "")?.title ?? node?.class_type ?? id;
  return named(title, locale);
}
export const named = (title: string, locale: string): string => locale === "zh" ? TITLES[title] ?? title : title;
export const inputName = (name: string, locale: string): string => locale === "zh" ? INPUTS[name] ?? name : name;
export const KNOWN_TITLES: ReadonlySet<string> = new Set(Object.keys(TITLES));
