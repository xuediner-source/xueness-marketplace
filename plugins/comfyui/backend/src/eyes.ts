/**
 * Showing one picture to a model and getting a JSON object back. The model is one of Xueness's text models that can
 * see, or one that lies here already: the text encoders of several picture models are whole vision models, and ComfyUI
 * can let them talk. With that one the picture never leaves this computer.
 */
import { randomUUID } from "node:crypto";
import { Rejected } from "./client.ts";
import { readJsonAnswer } from "./director.ts";
import type { Graph } from "./graph.ts";
import type { Message } from "./prompts.ts";
import { readTextModel, type TextModel } from "./store.ts";
import { isStopped, stopped } from "./thoughts.ts";
import type { Studio } from "./studio.ts";
import { readFailure } from "./troubles.ts";
import { ComfyError, isDict, text, type Dict, type Text } from "./types.ts";
import { sniff } from "./work.ts";

/** One request to the backend carries less than a megabyte. Models that think first need the room in the answer. */
const MAX_DATA = 950_000, TOKENS = 8000, TOKENS_HERE = 2048, POLL_MS = 600, HERE_MS = 15 * 60_000;
export const HERE = "here";
/** Null stands for the text model the studio uses. */
export type Eyes = TextModel | typeof HERE | null;
export const readEyes = (input: Dict): Eyes => input.eyes === HERE ? HERE : readTextModel(input.textModel);

export const line = (value: unknown, max: number): string => typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, " ").trim().slice(0, max) : "";

export interface Picture { mime: string; data: string }
export function readPicture(value: unknown): Picture {
  const data = isDict(value) && typeof value.data === "string" ? value.data : "";
  if (data.length > MAX_DATA) throw new ComfyError(413, "too_large", "图片太大，先缩小一点再试", "The picture is too large; make it smaller first");
  if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data)) throw new ComfyError(400, "bad_picture", "图片没有传完整，请重新放一次", "The picture did not arrive whole; add it again");
  // What the file says it is does not count: its first bytes do.
  const kind = sniff(Buffer.from(data.slice(0, 64), "base64"));
  if (!kind || kind.video) throw new ComfyError(415, "bad_file", "只能看 PNG、JPG 和 WebP 图片", "Only PNG, JPG and WebP pictures can be read");
  return { mime: kind.mime, data };
}

export const noEyes = (reason = ""): ComfyError => new ComfyError(422, "no_eyes", `这个模型看不了图片，换一个能看图的再试${reason ? `。服务的说法：${reason}` : ""}`, `This model can not see pictures; choose one that can${reason ? `. The service said: ${reason}` : ""}`, reason ? { reason } : {});

export interface Look {
  /** What it is for, said to the person who looks on. */
  about: Text;
  rules: string;
  words: string;
  picture: Picture;
  eyes: Eyes;
  /** Whether an answer can be used; one that says it saw nothing or will not do it always can. */
  usable(value: Dict): boolean;
  /** Said when it can not. */
  again: string;
}
const settled = (value: Dict | null, usable: Look["usable"]): value is Dict => value !== null && (value.blind === true || usable(value));
const unclear = (): ComfyError => new ComfyError(502, "text_model_unclear", "模型的回答格式不对，请再试一次或换一个模型", "The model's answer could not be read; try again or choose another model");

// -- a text model of Xueness ------------------------------------------------------------------------------------
/** Ask, and once more when the answer can not be used. */
async function ask(studio: Studio, messages: Message[], model: TextModel | null, { usable, again, about }: Look): Promise<Dict> {
  let answer = await studio.ask(messages, TOKENS, model, about);
  for (let attempt = 0; ; attempt += 1) {
    if (answer === null) throw new ComfyError(502, "text_model_silent", "文本模型没有给出完整的回答，可能是想得太久了。再试一次，或换一个模型", "The text model gave no complete answer; it may have thought for too long. Try again or choose another model");
    const value = readJsonAnswer(answer);
    if (settled(value, usable)) return value;
    if (attempt > 0) throw unclear();
    answer = await studio.ask([...messages, { role: "assistant", content: answer.slice(0, 4000) }, { role: "user", content: again }], TOKENS, model, text("回答的格式不对，请它再写一次", "The answer had the wrong form; asked to write it again"));
  }
}

/** The attachment form of Xueness itself (packages/providers/src/media.ts). */
const MARKER = "\n\nXUENESS_MULTIMODAL_V1:";
const UNDECLARED = /does not declare image/iu, ABOUT_PICTURES = /\b(?:image|images|image_url|vision|visual|multi-?modal|picture|mmproj)\b|图片|图像|视觉|多模态/iu, REFUSED = /request failed|refused|rejected|bad request|\b4(?:00|04|15|22)\b|\b500\b/iu;

/** The service's own words when the host passes them on, otherwise what the error says. */
function reasonOf(error: ComfyError): string {
  const cause = isDict(error.cause) ? error.cause : {}, given = line(error.extra.reason ?? cause.reason, 240);
  return given || error.text.en.replace(/^The text model did not answer:\s*/u, "").trim();
}
/** Services often hide why they refuse. When the same model answers plain words, it was the picture. */
async function answersWords(studio: Studio, model: TextModel | null): Promise<boolean> {
  try { return await studio.ask([{ role: "user", content: "Answer with the single word yes." }], 1000, model, text("图没看成，先问一句普通的话，看是不是图片的问题", "The picture did not work; a plain question tells whether it was the picture")) !== null; } catch (error) { if (isStopped(error)) throw error; return false; }
}

/**
 * The host turns its own attachment form into what each protocol wants, but only for models whose profile says they
 * can see. For the others the picture goes in the OpenAI form, which passes through as it is; the Anthropic protocol
 * drops it there, and a model that got no picture has been told to say so.
 */
async function show(studio: Studio, look: Look, model: TextModel | null): Promise<Dict> {
  const { rules, words, picture } = look, send = (content: unknown): Promise<Dict> => ask(studio, [{ role: "system", content: rules }, { role: "user", content } as Message], model, look);
  const plain = [{ type: "text", text: words }, { type: "image_url", image_url: { url: `data:${picture.mime};base64,${picture.data}` } }];
  try {
    try { return await send(words + MARKER + JSON.stringify([{ mimeType: picture.mime, data: picture.data }])); }
    catch (error) { if (error instanceof ComfyError && UNDECLARED.test(reasonOf(error))) return await send(plain); throw error; }
  } catch (error) {
    if (!(error instanceof ComfyError) || error.code !== "text_model_failed") throw error;
    const reason = reasonOf(error), told = !/details suppressed/u.test(reason);
    // A limit on the answer's length says nothing about pictures.
    if (/max_?\s?(?:output_?|completion_?)?tokens/iu.test(reason)) throw error;
    if (ABOUT_PICTURES.test(reason)) throw noEyes(reason);
    if (REFUSED.test(reason) && await answersWords(studio, model)) throw noEyes(told ? reason : "");
    throw error;
  }
}

// -- a vision model in ComfyUI's folder ---------------------------------------------------------------------------
/** Text encoders that are whole vision models, as the official templates use them. Those cut down for one picture model are not. */
const SEEING = /^(?:qwen3vl_[48]b|qwen3\.5_\d+b|gemma4_(?:e[24]b|12b)_it)(?:_(?:bf16|fp16|fp8|int8|w4a8|nvfp4|scaled|convrot|mixed|gptq|awq))*\.safetensors$/iu, FIRST = [/^qwen3vl_8b/iu, /^qwen3\.5/iu, /^qwen3vl_4b/iu, /^gemma4/iu];
/** What to download where there is none: Qwen-Image 2.1 and others draw with the same file. */
export const EYES_FILE = "qwen3vl_8b", TALKS = "TextGenerateV2";
/** The best of them that is here, by the name ComfyUI lists it under. */
export async function eyesHere(studio: Studio): Promise<string | null> {
  const { lists } = await studio.library.installed(), tail = (name: string): string => name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1), found = (lists.get("text_encoders") ?? []).filter((name) => SEEING.test(tail(name)));
  for (const kind of FIRST) { const hit = found.find((name) => kind.test(tail(name))); if (hit) return hit; }
  return null;
}

/** Runs a workflow that only makes words. It stands in ComfyUI's queue like any other, but is no piece of work. */
async function wordsFrom(studio: Studio, graph: Graph, out: string): Promise<string> {
  const client = studio.engine.need(), id = randomUUID(), until = Date.now() + HERE_MS;
  await studio.room.forPictures(null);
  try { await client.submit(graph, id, studio.jobs.clientId); } catch (error) { if (error instanceof Rejected) throw new ComfyError(422, "not_ready", error.problems[0]!.text.zh, error.problems[0]!.text.en, { problems: error.problems }); throw error; }
  const { signal } = studio.thoughts;
  for (let missing = 0; Date.now() < until && !studio.closed && !signal?.aborted;) {
    const record = await client.history(id);
    if (record) {
      const status = isDict(record.status) ? record.status : {}, messages = Array.isArray(status.messages) ? status.messages.filter((row): row is [string, Dict] => Array.isArray(row) && isDict(row[1])) : [], failed = messages.find((row) => row[0] === "execution_error")?.[1];
      if (failed || status.status_str === "error") { const problem = readFailure(failed ?? {}); throw new ComfyError(502, "eyes_failed", problem.text.zh, problem.text.en, { advice: problem.advice ?? [] }); }
      const made = isDict(record.outputs) && isDict(record.outputs[out]) ? record.outputs[out].text : null;
      return Array.isArray(made) ? made.map(String).join("\n") : "";
    }
    const { running, pending } = await client.queue();
    missing = running.includes(id) || pending.includes(id) ? 0 : missing + 1;
    if (missing > 3) break;
    await new Promise((done) => { setTimeout(done, POLL_MS); });
  }
  await client.cancel(id).catch(() => undefined);
  if (signal?.aborted) throw stopped();
  throw new ComfyError(504, "eyes_silent", "本机的看图模型没有给出回答，再试一次", "The model on this computer gave no answer; try again");
}

async function showHere(studio: Studio, { rules, words, picture, usable, again, about }: Look): Promise<Dict> {
  const client = studio.engine.need(), table = await client.table(), file = await eyesHere(studio);
  if (!table.has(TALKS)) throw new ComfyError(409, "comfyui_too_old", "本机看图要新一点的 ComfyUI（0.50 以上），请先更新", "Reading pictures here needs a newer ComfyUI (0.50 or later); update it first");
  if (!file) throw new ComfyError(409, "no_eyes_here", "这台电脑上还没有能看图的模型，先下载一个", "There is no model on this computer that can see yet; download one first", { file: EYES_FILE });
  const name = await client.upload(`${randomUUID()}.${picture.mime.split("/")[1]!.replace("jpeg", "jpg")}`, Buffer.from(picture.data, "base64"), picture.mime);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const graph: Graph = {
      eyes: { class_type: "CLIPLoader", inputs: { clip_name: file, type: "stable_diffusion", device: "default" } }, picture: { class_type: "LoadImage", inputs: { image: name } },
      words: { class_type: TALKS, inputs: { clip: ["eyes", 0], prompt: `${rules}\n\n${words}${attempt ? `\n\n${again}` : ""}`, max_length: TOKENS_HERE, "images.image1": ["picture", 0], sampling_mode: "on", "sampling_mode.temperature": attempt ? 0.6 : 0.3, "sampling_mode.top_k": 64, "sampling_mode.top_p": 0.95, "sampling_mode.min_p": 0.05, "sampling_mode.repetition_penalty": 1.05, "sampling_mode.presence_penalty": 0, "sampling_mode.seed": attempt + 1, thinking: false, use_default_template: true, mtp: "auto" } },
      out: { class_type: "PreviewAny", inputs: { source: ["words", 0] } },
    };
    const value = readJsonAnswer(await studio.thoughts.question(about, file.replace(/^.*[\\/]/u, ""), () => wordsFrom(studio, graph, "out")) ?? "");
    if (settled(value, usable)) return value;
  }
  throw unclear();
}

/** The answer, and the name of the model that gave it. A picture nobody saw is an error. */
export async function see(studio: Studio, look: Look): Promise<{ value: Dict; model: string }> {
  if (look.eyes === HERE) {
    const value = await showHere(studio, look), file = await eyesHere(studio);
    if (value.blind === true) throw noEyes();
    return { value, model: (file ?? "").replace(/^.*[\\/]/u, "").replace(/\.\w+$/u, "") };
  }
  const list = studio.textModels(), model = look.eyes ?? studio.textModel();
  if (!model && list.length === 0) throw new ComfyError(409, "no_text_model", "看图要靠一个能看图的模型。在 Xueness 的模型设置里加一个，或者用本机 ComfyUI 里的", "Reading a picture needs a model that can see. Add one in Xueness's model settings, or use one in ComfyUI on this computer");
  const value = await show(studio, look, model);
  if (value.blind === true) throw noEyes();
  const row = model && list.find((item) => item.providerId === model.providerId && (model.model === null || item.model === model.model));
  return { value, model: row?.name ?? model?.model ?? "" };
}
