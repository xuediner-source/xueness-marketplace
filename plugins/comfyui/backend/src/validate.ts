/**
 * Check a workflow before ComfyUI sees it: nodes exist, links fit, values are allowed, files are there. The rules
 * follow what ComfyUI itself refuses; here every problem is found at once and says what would fix it.
 */
import { linksOf, order, isLink, type Graph } from "./graph.ts";
import { activeInputs, isWidget, typesFit, type InputSpec, type NodeTable } from "./nodes.ts";
import { isDict, text, type Problem } from "./types.ts";

/** Inputs whose choices are model files, with the folder they come from. */
const MODEL_INPUTS: Readonly<Record<string, string>> = {
  ckpt_name: "checkpoints", unet_name: "diffusion_models", clip_name: "text_encoders", clip_name1: "text_encoders", clip_name2: "text_encoders", clip_name3: "text_encoders", clip_name4: "text_encoders", text_encoder: "text_encoders",
  vae_name: "vae", lora_name: "loras", control_net_name: "controlnet", style_model_name: "style_models", upscale_model: "upscale_models", audio_encoder_name: "audio_encoders",
};
const MODEL_FILE = /\.(?:safetensors|sft|ckpt|pt|pth|bin|gguf)$/iu;

/** The model folder an input reads from, or null when it is not a model file. */
export function modelFolder(classType: string, input: string, value: string): string | null {
  if (input === "model_name") return /latentupscale/iu.test(classType) ? "latent_upscale_models" : /upscale/iu.test(classType) ? "upscale_models" : MODEL_FILE.test(value) ? "" : null;
  const folder = MODEL_INPUTS[input];
  if (input === "clip_name" && /clipvision/iu.test(classType)) return "clip_vision";
  return folder ?? (MODEL_FILE.test(value) ? "" : null);
}

const same = (a: unknown, b: unknown): boolean => a === b || String(a).replaceAll("\\", "/") === String(b).replaceAll("\\", "/");

function checkValue(id: string, classType: string, spec: InputSpec, value: unknown): Problem | null {
  const at = { nodeId: id, classType, input: spec.name };
  if (spec.options) {
    const shown = String(value);
    // Files this plugin put there may be newer than the list; any other name is someone else's picture.
    if (spec.options.some((option) => same(option, value))) return null;
    if (spec.upload) return shown.startsWith("xueness/") ? null : { ...at, code: "need_file", value: shown, text: spec.upload === "video" ? text(`${classType} 还没有放视频（工作流里写的是「${shown}」）`, `${classType} has no video yet (the workflow names "${shown}")`) : text(`${classType} 还没有放图片（工作流里写的是「${shown}」）`, `${classType} has no picture yet (the workflow names "${shown}")`) };
    const folder = modelFolder(classType, spec.name, shown);
    // Some nodes fill their choices in the editor and report none here; ComfyUI checks those itself.
    if (folder === null && spec.options.length === 0) return null;
    if (folder !== null) return { ...at, code: "missing_model", value: shown, folder, choices: spec.options.slice(0, 12).map(String), advice: ["download_model"], text: text(`缺少模型文件「${shown}」`, `The model file "${shown}" is missing`) };
    return { ...at, code: "bad_value", value: shown, choices: spec.options.slice(0, 20).map(String), text: text(`${classType} 的 ${spec.name} 没有「${shown}」这个选项`, `${classType} has no "${shown}" for ${spec.name}`) };
  }
  if (spec.type === "INT" || spec.type === "FLOAT") {
    const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
    if (!Number.isFinite(number)) return { ...at, code: "bad_value", value: String(value).slice(0, 80), text: text(`${classType} 的 ${spec.name} 要填数字`, `${spec.name} of ${classType} needs a number`) };
    if (spec.min !== undefined && number < spec.min || spec.max !== undefined && number > spec.max) return { ...at, code: "out_of_range", value: String(number), text: text(`${classType} 的 ${spec.name} 超出范围（${spec.min ?? "不限"} 到 ${spec.max ?? "不限"}）`, `${spec.name} of ${classType} is out of range (${spec.min ?? "any"} to ${spec.max ?? "any"})`) };
    return null;
  }
  if (spec.type === "BOOLEAN" && typeof value !== "boolean" && value !== 0 && value !== 1) return { ...at, code: "bad_value", value: String(value).slice(0, 80), text: text(`${classType} 的 ${spec.name} 只能是开或关`, `${spec.name} of ${classType} must be on or off`) };
  return null;
}

export interface CheckOptions {
  /** Paid online nodes stay out unless the user's own workflow already had them. */
  allowPaid?: boolean;
}

/** Finds every problem; required settings that were left out are filled with the node's own default on the way. */
export function validateGraph(graph: Graph, table: NodeTable, options: CheckOptions = {}): Problem[] {
  const problems: Problem[] = [];
  let saves = false;
  for (const [id, node] of Object.entries(graph)) {
    const spec = table.get(node.class_type);
    if (!spec) {
      problems.push({ code: "missing_node", nodeId: id, classType: node.class_type, value: node.class_type, advice: ["install_node", "update_comfyui"], text: text(`ComfyUI 里没有「${node.class_type}」这个节点`, `ComfyUI has no node called "${node.class_type}"`) });
      continue;
    }
    if (spec.output) saves = true;
    if (spec.paid && !options.allowPaid) problems.push({ code: "paid_node", nodeId: id, classType: node.class_type, text: text(`「${spec.title}」会调用收费的在线服务，不在本机运行`, `"${spec.title}" calls a paid online service instead of running here`) });
    const inputs = activeInputs(spec, node.inputs);
    for (const input of inputs) {
      const value = node.inputs[input.name];
      if (value === undefined || value === null) {
        if (input.required && !(isWidget(input) && input.default !== undefined && !input.dynamic) && !input.viewOnly) {
          problems.push({ code: "missing_input", nodeId: id, classType: node.class_type, input: input.name, value: input.type, text: text(`${spec.title} 的「${input.name}」还没有${isWidget(input) ? "填" : `接上（需要 ${input.type}）`}`, `"${input.name}" of ${spec.title} is not ${isWidget(input) ? "filled in" : `connected (needs ${input.type})`}`) });
        } else if (input.required) node.inputs[input.name] = structuredClone(input.default);
        continue;
      }
      if (isLink(value)) {
        const from = graph[value[0]], source = from ? table.get(from.class_type) : undefined;
        if (!from) { problems.push({ code: "bad_link", nodeId: id, classType: node.class_type, input: input.name, value: value[0], text: text(`${spec.title} 的「${input.name}」接到了不存在的节点 ${value[0]}`, `"${input.name}" of ${spec.title} is connected to node ${value[0]}, which does not exist`) }); continue; }
        if (!source) continue;
        const offered = source.outputs[value[1]];
        if (!offered) problems.push({ code: "bad_link", nodeId: id, classType: node.class_type, input: input.name, value: `${value[0]}:${value[1]}`, text: text(`${source.title} 没有第 ${value[1] + 1} 个输出`, `${source.title} has no output ${value[1] + 1}`) });
        else if (!typesFit(offered.type, input.type)) problems.push({ code: "type_mismatch", nodeId: id, classType: node.class_type, input: input.name, value: offered.type, choices: [input.type], text: text(`${source.title} 输出的是 ${offered.type}，接不进 ${spec.title} 的「${input.name}」（需要 ${input.type}）`, `${source.title} gives ${offered.type}, which does not fit "${input.name}" of ${spec.title} (needs ${input.type})`) });
        continue;
      }
      if (!isWidget(input)) { if (input.required && !isDict(value)) problems.push({ code: "missing_input", nodeId: id, classType: node.class_type, input: input.name, value: input.type, text: text(`${spec.title} 的「${input.name}」要接上别的节点（需要 ${input.type}）`, `"${input.name}" of ${spec.title} must be connected (needs ${input.type})`) }); continue; }
      const problem = checkValue(id, node.class_type, input, value);
      if (problem) problems.push(problem);
    }
    const known = new Set(inputs.map((input) => input.name));
    for (const { input } of linksOf(node)) if (!known.has(input)) problems.push({ code: "unknown_input", nodeId: id, classType: node.class_type, input, choices: inputs.map((item) => item.name), text: text(`${spec.title} 没有「${input}」这个输入`, `${spec.title} has no input called "${input}"`) });
  }
  const { cycle } = order(graph);
  if (cycle.length) problems.push({ code: "cycle", nodeId: cycle[0]!, value: cycle.join(" → "), text: text(`节点互相等待，形成了环：${cycle.slice(0, 6).join("、")}`, `These nodes wait for each other: ${cycle.slice(0, 6).join(", ")}`) });
  if (!saves && !problems.some((problem) => problem.code === "missing_node")) problems.push({ code: "no_output", text: text("没有保存结果的节点（例如 SaveImage 或 SaveVideo）", "No node saves the result (for example SaveImage or SaveVideo)") });
  return problems;
}

/** Problems a text model can fix by changing the workflow; the others need a file, a plugin or the user. */
export const FIXABLE: ReadonlySet<string> = new Set(["missing_input", "bad_link", "type_mismatch", "bad_value", "out_of_range", "unknown_input", "cycle", "no_output", "missing_node", "paid_node", "rejected"]);
