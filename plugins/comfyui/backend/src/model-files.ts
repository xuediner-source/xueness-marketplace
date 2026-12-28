import { CATALOGUE, type CatalogueFile } from "./catalogue.ts";

/**
 * Model files the recipes use. Those listed here belong to the recipes written by hand; the rest come from the
 * generated catalogue. Each says where they come from, their size and SHA-256 (Hugging Face metadata,
 * 2026-12-24). Nothing is downloaded until the user confirms it in the panel.
 */
export interface ModelFile {
  readonly id: string;
  /** ComfyUI's model folder. */
  readonly folder: string;
  readonly name: string;
  readonly repo: string;
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
  /** Hugging Face gives it only to accounts that accepted its terms. */
  readonly gated?: boolean;
}
const file = (folder: string, repo: string, path: string, bytes: number, sha256: string): Omit<ModelFile, "id"> =>
  ({ folder, repo, name: path.slice(path.lastIndexOf("/") + 1), url: `https://huggingface.co/${repo}/resolve/main/${path}`, bytes, sha256 });

const FILES = {
  zimage_int8: file("diffusion_models", "Comfy-Org/z_image_turbo", "split_files/diffusion_models/z_image_turbo_int8_convrot.safetensors", 6201001296, "be517ebd47c912a5626a588e1aeea43e6be4a43c0cdcd2b48a2a780d9f358635"),
  zimage_bf16: file("diffusion_models", "Comfy-Org/z_image_turbo", "split_files/diffusion_models/z_image_turbo_bf16.safetensors", 12309866400, "2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6"),
  qwen3_4b_fp8: file("text_encoders", "Comfy-Org/z_image_turbo", "split_files/text_encoders/qwen_3_4b_fp8_mixed.safetensors", 5631994051, "72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15"),
  qwen3_4b: file("text_encoders", "Comfy-Org/z_image_turbo", "split_files/text_encoders/qwen_3_4b.safetensors", 8044982048, "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a"),
  flux_vae: file("vae", "Comfy-Org/z_image_turbo", "split_files/vae/ae.safetensors", 335304388, "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38"),
  klein_4b: file("diffusion_models", "Comfy-Org/flux2-klein-4B", "split_files/diffusion_models/flux-2-klein-4b.safetensors", 7751105712, "ec3d4e733a771f61c052fb4856c48b336c55eaf2c65487c2a1faeb9bbda7a343"),
  flux2_vae: file("vae", "Comfy-Org/flux2-klein-4B", "split_files/vae/flux2-vae.safetensors", 336211292, "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3"),
  sdxl_base: file("checkpoints", "stabilityai/stable-diffusion-xl-base-1.0", "sd_xl_base_1.0.safetensors", 6938078334, "31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b"),
  seedvr2_3b: file("diffusion_models", "Comfy-Org/SeedVR2", "diffusion_models/seedvr2_3b_int8_convrot.safetensors", 3458259704, "c3dec8bcc5916843a8a858572970597462e1f2dc598d6dfd818f6cd40f53a157"),
  seedvr2_7b: file("diffusion_models", "Comfy-Org/SeedVR2", "diffusion_models/seedvr2_7b_int8_convrot.safetensors", 8334897976, "5aa0d25fc9d35e449b659d0c9a5dcb22e2a4fa04032101b95a39da42b32c1be6"),
  seedvr2_vae: file("vae", "Comfy-Org/SeedVR2", "vae/seedvr2_ema_vae_fp16.safetensors", 501324814, "20678548f420d98d26f11442d3528f8b8c94e57ee046ef93dbb7633da8612ca1"),
  wan22_5b: file("diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors", 9999658848, "456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e"),
  wan22_vae: file("vae", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/vae/wan2.2_vae.safetensors", 1409400960, "e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156"),
  wan21_vae: file("vae", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/vae/wan_2.1_vae.safetensors", 253815318, "2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b"),
  umt5_fp8: file("text_encoders", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors", 6735906897, "c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68"),
  wan22_t2v_high: file("diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors", 14293923632, "cad711ae211c8b23455ec68cd6a190a33a3d874234a77eb57266d73f8f0e6c9f"),
  wan22_t2v_low: file("diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors", 14293923632, "e71b96d7c82e638694c5e7fb98fac4bfb0e4ddc5fbbb4b1df40da8f0f1278a97"),
  wan22_i2v_high: file("diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors", 14294742832, "6122e79d55e0f235698d11d657f3b196c5273c830da00b2b013c5a048d5e6a42"),
  wan22_i2v_low: file("diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors", 14294742832, "5471a457b6ac404202a5fbe6c11595a3d5641fc766b00f38763f72303fffc21e"),
  wan22_t2v_fast_high: file("loras", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors", 1226977424, "698321cb86bd30c4af06c9b84e656a1048c8cb54e06d50694536fb5de37fde41"),
  wan22_t2v_fast_low: file("loras", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors", 1226977424, "ec95216e614b3c132c11bfb387b11feedf62163150ccc9068bca8a189771e75a"),
  wan22_i2v_fast_high: file("loras", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors", 1226977424, "d176c808d6fc461999b68e321efcb7501b20b8c3797523ed0df14f7d1deff11e"),
  wan22_i2v_fast_low: file("loras", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors", 1226977424, "024f21de095bc8fad9809ded3e9e49a2e170dcf27075da8145ba7d60d8aab7f9"),
  h3_w6a8: file("diffusion_models", "Comfy-Org/MiniMax-H3", "diffusion_models/minimax_h3_fl2va_pruned_w6a8.safetensors", 15983746636, "ac746a2e41628ab25afd44d2b22a7fab8d7e66cd07a01bf89ed9d74b0d3f0c35"),
  h3_int8: file("diffusion_models", "Comfy-Org/MiniMax-H3", "diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors", 20970379616, "e889202c41dafb67b10d67b97f0d8541508036a6090af23425a5c2615d03c47a"),
  h3_text: file("text_encoders", "Comfy-Org/MiniMax-H3", "text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", 15687142551, "35a88d51044231fe332301d7a62aa81e3f2cba62febeb446e2c1e3e0ef76f2c6"),
  h3_video_vae: file("vae", "Comfy-Org/MiniMax-H3", "vae/minimax_h3_video_vae_int8_convrot.safetensors", 2811065184, "52a2c8c73583c86e4f41cdcce3a6ad0ea562987bc0bf3d60a0cef5f5c8e60c0e"),
  h3_audio_vae: file("vae", "Comfy-Org/MiniMax-H3", "vae/minimax_h3_audio_vae_fp32.safetensors", 605254808, "8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48"),
  h3_fast: file("loras", "Comfy-Org/MiniMax-H3", "loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors", 1956193000, "2339acdf19bfe123f46b971ea35d367a84adb85de43627e1eceafa5a5b2b111e"),
  qwen21_int8: file("diffusion_models", "Comfy-Org/Qwen-Image-2.1", "diffusion_models/qwen_image_2.1_int8_convrot.safetensors", 7256783064, "cb74113cb03faecd79611b01fd7fd642f0aa60d6f0b95086abee214d75eaa57d"),
  qwen3vl_8b: file("text_encoders", "Comfy-Org/Qwen-Image-2.1", "text_encoders/qwen3vl_8b_int8_convrot.safetensors", 9350798360, "8bfd0f6e12abf2d2d697ecc888e5e90b0d6741d6708f05799f53afa560452e8f"),
  // Real-ESRGAN, BSD-3-Clause; read on 2026-12-27.
  esrgan_x4: file("upscale_models", "Comfy-Org/Real-ESRGAN_repackaged", "RealESRGAN_x4plus.safetensors", 66857836, "37f9a931c215f040aa6d50f711f2cb115f713c46df1d0d6469a8bd7bfe9a60bb"),
  qwen21_vae: file("vae", "Comfy-Org/Qwen-Image-2.1", "vae/qwen_image_2.1_vae_bf16.safetensors", 675509688, "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9"),
} as const satisfies Record<string, Omit<ModelFile, "id">>;

export type FileId = string;
const same = new Map(Object.entries(FILES).map(([id, row]) => [`${row.folder}/${row.name}`, id]));
/** The catalogue names files by folder; one that is listed above keeps its own name, and its open address. */
export const canonicalFile = (id: string): FileId => same.get(id) ?? id;
const ALL: Record<FileId, ModelFile> = Object.fromEntries([
  ...Object.entries(FILES).map(([id, row]) => [id, { id, ...row }] as const), ...CATALOGUE.files.filter((row) => !same.has(row.id)).map((row) => [row.id, row] as const),
]);
/** Grows with models that came out later, and follows what Hugging Face says about a file when it is downloaded. */
export const MODEL_FILES: Readonly<Record<FileId, ModelFile>> = ALL;
export function addFile(row: CatalogueFile): void { if (!ALL[canonicalFile(row.id)]) ALL[row.id] = row; }
/** The file was uploaded again, or moved: what counts is what is there now. */
export function refreshFile(id: FileId, now: Partial<Pick<ModelFile, "url" | "repo" | "bytes" | "sha256" | "gated">>): void { if (ALL[id]) ALL[id] = { ...ALL[id], ...now }; }
export const isFileId = (id: unknown): id is FileId => typeof id === "string" && Object.hasOwn(MODEL_FILES, id);
