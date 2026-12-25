/**
 * What went wrong, in plain words. ComfyUI answers a refused workflow with per-node errors and a failed run with a
 * Python exception; both become `Problem`s with advice codes. The advice texts live in the panel (lessons/troubles).
 */
import { modelFolder } from "./validate.ts";
import { isDict, text, type Problem, type Text } from "./types.ts";
import type { Graph } from "./graph.ts";

/** The answer of `POST /prompt` with status 400. */
export function readRejection(body: unknown, graph: Graph): Problem[] {
  if (!isDict(body)) return [{ code: "rejected", raw: String(body).slice(0, 2000), text: text("ComfyUI 没有接受这个工作流", "ComfyUI did not accept this workflow") }];
  const problems: Problem[] = [];
  for (const [nodeId, row] of Object.entries(isDict(body.node_errors) ? body.node_errors : {})) {
    if (!isDict(row) || !Array.isArray(row.errors)) continue;
    const classType = typeof row.class_type === "string" ? row.class_type : graph[nodeId]?.class_type ?? "";
    for (const error of row.errors.filter(isDict)) {
      const info = isDict(error.extra_info) ? error.extra_info : {}, input = typeof info.input_name === "string" ? info.input_name : undefined;
      const value = info.received_value === undefined ? undefined : String(info.received_value).slice(0, 300), raw = `${String(error.message ?? "")}: ${String(error.details ?? "")}`.slice(0, 1200);
      const at = { nodeId, classType, ...(input ? { input } : {}), ...(value !== undefined ? { value } : {}), raw };
      if (error.type === "value_not_in_list" && input && value !== undefined) {
        const folder = modelFolder(classType, input, value);
        if (folder !== null) { problems.push({ ...at, code: "missing_model", folder, advice: ["download_model"], text: text(`缺少模型文件「${value}」`, `The model file "${value}" is missing`) }); continue; }
      }
      const named = REJECTIONS[String(error.type)];
      problems.push({ ...at, code: named?.code ?? "rejected", text: named ? named.say(classType, input ?? "", value ?? "") : text(`${classType || "节点"} 报错：${raw}`, `${classType || "A node"} reported: ${raw}`) });
    }
  }
  if (problems.length > 0) return problems;
  const top = isDict(body.error) ? body.error : null, info = top && isDict(top.extra_info) ? top.extra_info : {};
  const raw = top ? `${String(top.message ?? "")} ${String(top.details ?? "")}`.trim() : typeof body.error === "string" ? body.error : JSON.stringify(body).slice(0, 1200);
  if (top?.type === "missing_node_type") {
    const classType = String(info.class_type ?? ""), nodeId = String(info.node_id ?? "");
    return [{ code: "missing_node", classType, value: classType, raw, ...(nodeId ? { nodeId } : {}), advice: ["install_node", "update_comfyui"], text: text(`ComfyUI 里没有「${classType}」这个节点`, `ComfyUI has no node called "${classType}"`) }];
  }
  return [{ code: top?.type === "prompt_no_outputs" ? "no_output" : "rejected", raw, text: top?.type === "prompt_no_outputs" ? text("没有保存结果的节点", "No node saves the result") : text(`ComfyUI 没有接受这个工作流：${raw}`, `ComfyUI did not accept this workflow: ${raw}`) }];
}

const REJECTIONS: Readonly<Record<string, { code: string; say(type: string, input: string, value: string): Text }>> = {
  required_input_missing: { code: "missing_input", say: (type, input) => text(`${type} 的「${input}」没有填或没有接上`, `"${input}" of ${type} is missing`) },
  return_type_mismatch: { code: "type_mismatch", say: (type, input) => text(`接到 ${type}「${input}」的类型不对`, `The wrong type is connected to "${input}" of ${type}`) },
  bad_linked_input: { code: "bad_link", say: (type, input) => text(`${type} 的「${input}」连线无效`, `The link into "${input}" of ${type} is invalid`) },
  value_smaller_than_min: { code: "out_of_range", say: (type, input, value) => text(`${type} 的 ${input} 太小（${value}）`, `${input} of ${type} is too small (${value})`) },
  value_bigger_than_max: { code: "out_of_range", say: (type, input, value) => text(`${type} 的 ${input} 太大（${value}）`, `${input} of ${type} is too large (${value})`) },
  value_not_in_list: { code: "bad_value", say: (type, input, value) => text(`${type} 的 ${input} 没有「${value}」这个选项`, `${type} has no "${value}" for ${input}`) },
  invalid_input_type: { code: "bad_value", say: (type, input, value) => text(`${type} 的 ${input} 不能是「${value}」`, `${input} of ${type} cannot be "${value}"`) },
  dependency_cycle: { code: "cycle", say: () => text("节点互相等待，形成了环", "Some nodes wait for each other") },
};

const KNOWN: readonly { code: string; test: RegExp; advice: string[]; text: Text }[] = [
  { code: "out_of_memory", test: /out ?of ?memory|OutOfMemoryError|not enough memory|allocation on device|DefaultCPUAllocator|HIP out of memory|MPS backend out of memory|paging file is too small|os error 1455/iu, advice: ["smaller_size", "shorter_video", "fewer_images", "encoder_on_cpu", "smaller_model", "close_apps"], text: text("内存或显存不够，这一步没跑完", "Ran out of memory on this step") },
  { code: "disk_full", test: /No space left on device|ENOSPC|not enough space on the disk/iu, advice: ["free_disk"], text: text("磁盘满了，结果写不进去", "The disk is full, so the result could not be written") },
  { code: "broken_model", test: /Error while deserializing header|HeaderTooLarge|MetadataIncompleteBuffer|invalid load key|PytorchStreamReader|unexpected EOF|incomplete metadata|file not fully covered/iu, advice: ["download_again"], text: text("模型文件不完整或已损坏", "The model file is incomplete or damaged") },
  { code: "wrong_model", test: /size mismatch|shapes cannot be multiplied|Could not detect model type|expected input\[.*\] to have \d+ channels|mat1 and mat2|given groups=/iu, advice: ["match_parts"], text: text("这几个模型不是一套的，拼在一起用不了", "These model files do not belong together") },
  { code: "missing_file", test: /Invalid image file|FileNotFoundError|No such file or directory|cannot find the (?:file|path)/iu, advice: ["upload_again"], text: text("找不到要用的图片或文件", "A picture or file the workflow uses is missing") },
  { code: "no_gpu", test: /Torch not compiled with CUDA|No CUDA GPUs are available|Found no NVIDIA driver|CUDA driver version is insufficient|no kernel image is available/iu, advice: ["gpu_driver", "right_build"], text: text("ComfyUI 用不了显卡，多半是驱动或版本不对", "ComfyUI cannot use the graphics card; the driver or build does not match") },
  { code: "black_result", test: /NansException|contains nan|produced NaN/iu, advice: ["other_precision"], text: text("计算出现无效数值，画面会变黑", "The calculation produced invalid numbers (black result)") },
  { code: "missing_package", test: /ModuleNotFoundError|No module named|ImportError/iu, advice: ["repair_node"], text: text("有个扩展节点缺少依赖，装得不完整", "An extension node is missing a dependency") },
];

/** Name a failure from any text ComfyUI printed; null when nothing known fits. */
export function recognise(raw: string): { code: string; advice: string[]; text: Text } | null {
  const hit = KNOWN.find((row) => row.test.test(raw));
  return hit ? { code: hit.code, advice: [...hit.advice], text: hit.text } : null;
}

/** An `execution_error` event, or the same record in the history. */
export function readFailure(event: unknown): Problem {
  const row = isDict(event) ? event : {};
  const message = String(row.exception_message ?? "").trim(), kind = String(row.exception_type ?? ""), trace = Array.isArray(row.traceback) ? row.traceback.map(String).join("").slice(-1500) : "";
  const raw = `${kind}: ${message}`.slice(0, 1500), known = recognise(`${raw}\n${trace}`);
  const where = { ...(typeof row.node_id === "string" ? { nodeId: row.node_id } : {}), ...(typeof row.node_type === "string" ? { classType: row.node_type } : {}) };
  return { ...where, code: known?.code ?? "run_failed", raw: trace ? `${raw}\n${trace}` : raw, advice: known?.advice ?? ["read_details"], text: known?.text ?? text(`${where.classType ?? "ComfyUI"} 运行出错：${message.slice(0, 300) || kind}`, `${where.classType ?? "ComfyUI"} failed: ${message.slice(0, 300) || kind}`) };
}

/** The same problems for a text model: short, exact, one per line. */
export function describeForModel(problems: readonly Problem[]): string {
  return problems.slice(0, 20).map((problem) => {
    const place = [problem.nodeId ? `node ${problem.nodeId}` : "", problem.classType ?? "", problem.input ? `input "${problem.input}"` : ""].filter(Boolean).join(", ");
    const choices = problem.choices?.length ? ` Allowed: ${problem.choices.slice(0, 20).join(", ")}.` : "";
    return `- [${problem.code}]${place ? ` ${place}:` : ""} ${problem.text.en}.${choices}${problem.raw && !problem.text.en.includes(problem.raw) ? ` ComfyUI said: ${problem.raw.slice(0, 500)}` : ""}`;
  }).join("\n");
}
