/** What it takes to draw what the form says now: what is still missing, the one button that goes on, and what went wrong. */
import { useState } from "react";
import { api, type Plan, type Refusal } from "./api";
import type { LoraUse } from "./loraApi";
import { usableLoras, useLoraRecords, usesOf } from "./LoraRack";
import { useTr } from "./i18n";
import { clears, currentMemory, remember, useMemory, useRecipe, useStudio } from "./studio";
import { thoughtApi, useThinking } from "./thoughts";
import { useAction } from "./ui";
import { NO_PROMPT } from "./words";

/** Queue what a plan, the user's own workflow or the form says. A plan and an own workflow go as the graph that is shown. `loras`: the ones that fit the model in force. */
export async function submitDraft(plan: Plan | null, recipe: string | null, loras?: LoraUse[]): Promise<void> {
  const now = currentMemory(), { runs, request, workflow, params } = now;
  const clear = clears(workflow, plan?.flow ?? workflow?.flow ?? null), { jobs } = plan ? await api.submit({ clear, graph: plan.graph, recipe: plan.recipe, task: plan.task, params: plan.params, title: plan.title, request, runs, ...(now.planned ? { thought: now.planned } : {}) })
    : workflow ? await api.submit({ clear, graph: workflow.graph, task: workflow.task, title: workflow.title, request, runs, words: { fresh: !workflow.keepSeed } })
    : await api.submit({ recipe, params: { ...params, ...(loras ? { loras } : {}), prompt: request }, request, runs });
  // The plan has done its part; its prompt and settings stay with the job, and its thinking with the service.
  if (now.planned) void thoughtApi.settle(now.planned).catch(() => undefined);
  remember({ shown: jobs.length > 1 ? null : jobs[0]!.id, plan: null, planned: null, board: "run", stage: null });
}

/** What the form shows and needs: the recipe's settings, or what the user's own workflow leaves open. */
export function useForNow() {
  const memory = useMemory(), { recipe, task, recipes } = useRecipe(), { workflow, params } = memory, places = workflow?.flow.places, size = workflow?.flow.stages.find((stage) => stage.kind === "sample")?.size ?? null;
  const pictures = places?.pictures.filter((row) => !row.video).length ?? 0, clips = places?.pictures.some((row) => row.video) ?? false;
  const width = workflow ? size?.width ?? 0 : params.width ?? recipe?.defaults.width ?? 1024, height = workflow ? size?.height ?? 0 : params.height ?? recipe?.defaults.height ?? 1024;
  return { memory, workflow, recipe, task, recipes, width, height, pictures, clips, speechless: workflow ? places!.prompt.length === 0 : NO_PROMPT.has(task), shapes: workflow ? places!.width.length > 0 && !!size : !!recipe?.params.width };
}

export function useDraw() {
  const { l, locale } = useTr(), { status, models, getModels } = useStudio(), now = useForNow(), { memory, workflow, recipe, pictures: slots, clips, speechless } = now, { params } = memory, act = useAction(), [refused, setRefused] = useState<Refusal | null>(null), think = useThinking(status, "plan"), found = useLoraRecords();
  const uploaded = (video: boolean): boolean => workflow!.flow.places.pictures.some((row) => row.video === video && /^xueness\//u.test(String(workflow!.graph[row.node]?.inputs[row.input] ?? "")));
  const running = status.engine.state === "running", ready = running && (!!workflow || !!recipe), given = params.images?.length ?? 0, wantsPicture = workflow ? slots > given && !uploaded(false) : (recipe?.pictures?.min ?? 0) > given;
  const lacks = !speechless && !memory.request.trim() ? "words" : wantsPicture ? "picture" : !workflow && recipe?.takes.mask && !params.mask ? "mask" : (workflow ? clips && !params.video && !uploaded(true) : recipe?.takes.video && !params.video) ? "video" : null;
  const loras = usableLoras(recipe, usesOf(params), found.records), gone = [...new Set((workflow?.problems ?? []).filter((row) => row.code === "missing_model").map((row) => String(row.value).split(/[\\/]/u).at(-1)!))];
  const missing = workflow ? Object.values(models?.files ?? {}).filter((file) => gone.includes(file.name) && !file.there).map((file) => file.id) : recipe && !recipe.ready && !(recipe.takes.checkpoint && params.checkpoint) ? recipe.missing : [], broken = workflow ? workflow.problems.filter((row) => !["missing_model", "need_file"].includes(row.code)).length : 0, blocked = gone.length > 0 || missing.length > 0;
  const smart = status.canThink && !speechless;

  const draw = async (): Promise<void> => {
    if (!workflow && !recipe) return;
    setRefused(null);
    await act.run("draw", async () => { try { await submitDraft(null, recipe?.id ?? null, loras); } catch (cause) { if ((cause as Refusal).payload?.problems) { setRefused(cause as Refusal); return; } throw cause; } });
  };
  const plan = (): void => {
    setRefused(null); act.clear(); remember({ plan: null, planned: null, board: "draft", stage: null });
    const at = currentMemory();
    void think.start("plan", at.request.trim().slice(0, 80), { request: at.request, task: at.workflow?.task ?? at.task, recipe: at.recipe, params: { ...at.params, loras }, runs: at.runs, language: locale, ...(at.workflow ? { graph: at.workflow.graph, workflow: at.workflow.title, keepSeed: at.workflow.keepSeed, kept: at.workflow.hand ?? [], clear: clears(at.workflow, at.workflow.flow) } : {}) });
  };
  const fetchFiles = (): void => { if (missing.length || workflow?.download.length) getModels({ files: missing, hints: (workflow?.download ?? []).filter((hint) => gone.includes(hint.name) && !missing.some((id) => models?.files[id]?.name === hint.name)) }); };
  const go = (): void => { if (act.busy || think.busy || !ready || lacks || broken) return; if (blocked) { fetchFiles(); return; } if (smart) plan(); else void draw(); };
  const why = running && !ready ? l("正在看有哪些模型…", "Looking at which models there are…") : !ready ? l("先让 ComfyUI 运行起来", "Get ComfyUI running first") : lacks === "words" ? l("先写一句你想要什么", "Say what you want first") : lacks === "picture" ? l("先放一张图片进来", "Add a picture first") : lacks === "mask" ? l("先涂出要重画的地方", "Paint the part to redraw first") : lacks === "video" ? l("先放一段视频进来", "Add a video first") : broken ? l("工作流还有问题，看画布上红色的地方", "The workflow still has a problem; see what is marked red on the canvas") : null;
  const say = why ?? (blocked ? missing.length || workflow?.download.length ? l("还差模型文件，会先给你看来源和大小", "Model files are missing; their source and size are shown first") : l("还差模型文件，没有下载地址，要自己放进文件夹", "Model files are missing and no address is known; put them into the folder yourself") : smart ? workflow ? l("模型照你选的；提示词、参数、LoRA 和中间步骤由文本模型来定", "The models stay yours; the text model writes the prompt and decides settings, LoRAs and what goes in between") : l("文本模型会写好提示词，挑好工作流、参数和 LoRA", "The text model writes the prompt and chooses the workflow, its settings and LoRAs") : workflow ? l("照这个工作流画", "Drawn with this workflow") : l("会照你写的原样画", "Drawn exactly as written"));
  return { ...now, act, think, refused, ready, lacks, broken, blocked, smart, draw, go, say, able: ready && !lacks && broken === 0, name: blocked ? l("下载模型", "Get the model") : smart ? l("构思", "Plan it") : l("开始画", "Draw") };
}
