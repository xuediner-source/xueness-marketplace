/** Recipes from the generated catalogue: an official template with the user's words, pictures and settings put in. */
import { CATALOGUE, type CatalogueRecipe, type Place } from "./catalogue.ts";
import { linksOf, type Graph, type GraphNode } from "./graph.ts";
import { canonicalFile } from "./model-files.ts";
import { loraTitle } from "./recipes-image.ts";
import { frameCount, type ParamSpec, type Recipe } from "./recipes.ts";
import { text, type ParamKey, type Params, type Task, type Text } from "./types.ts";

const TITLES: Readonly<Partial<Record<Task, Text>>> = {
  t2i: text("文生图", "Text to picture"), edit: text("一句话改图", "Edit with a sentence"), i2i: text("照着图重画", "Redraw a picture"), inpaint: text("局部重画", "Repaint a part"), upscale: text("放大并修复", "Upscale and restore"),
  t2v: text("文生视频", "Text to video"), i2v: text("图生视频", "Picture to video"), vupscale: text("视频放大", "Upscale a video"),
};
const LOADERS = /^(?:UNETLoader|CheckpointLoaderSimple)$/u, ENCODERS = /CLIPLoader|TextEncoderLoader/u;

/** The loader of the main model; a checkpoint's name may also stand in the loaders of its other parts. */
const mainLoader = ({ parts, graph }: CatalogueRecipe): string | undefined => (parts.model ?? parts.checkpoint)?.at.map(([id]) => id).find((id) => LOADERS.test(graph[id]?.class_type ?? ""));
/** The user's LoRAs go between the main model and everything that uses it, one behind the other. */
function addLora(graph: Graph, loader: string, params: Params): void {
  const takers = Object.values(graph).flatMap((node) => linksOf(node).filter(({ from }) => from[0] === loader && from[1] === 0).map(({ input }) => ({ node, input })));
  let last = loader;
  for (const [index, { name, strength }] of params.loras.entries()) {
    const id = index ? `lora_${index + 1}` : "lora";
    graph[id] = { class_type: "LoraLoaderModelOnly", inputs: { model: [last, 0], lora_name: name, strength_model: strength }, _meta: { title: loraTitle(index) } };
    last = id;
  }
  for (const { node, input } of takers) node.inputs[input] = [last, 0];
}

function fill(row: CatalogueRecipe, recipe: Recipe, params: Params, file: (role: string) => string): Graph {
  const graph = structuredClone(row.graph), { places } = row;
  const put = (at: readonly Place[] | undefined, value: unknown): void => { for (const [node, input] of at ?? []) if (graph[node]) graph[node].inputs[input] = value; };
  const drop = (id: string): void => {
    const trim = row.trims?.[id];
    for (const node of trim?.nodes ?? []) delete graph[node];
    for (const [node, input] of trim?.inputs ?? []) if (graph[node]) delete graph[node].inputs[input];
  };
  const picture = (id: string, name: string | undefined): void => { if (name) { if (graph[id]) graph[id].inputs.image = name; } else drop(id); };

  put(places.prompt, params.prompt); put(places.negative, params.negative); put(places.seed, params.seed);
  put(places.steps, params.steps); put(places.cfg, params.cfg); put(places.batch, params.batch); put(places.grow, params.grow); put(places.scale, params.scale);
  const part = row.half ? 2 : 1;
  put(places.width, params.width / part); put(places.height, params.height / part);
  put(places.fullWidth, params.width); put(places.fullHeight, params.height);
  if (row.clip) put(places.length, frameCount(recipe, params.seconds, row.clip.fps));
  for (const [role, { at }] of Object.entries(row.parts)) put(at, file(role));
  for (const [index, id] of (places.pictures ?? []).entries()) picture(id, params.images[index]);
  for (const id of places.last ?? []) picture(id, params.lastImage);
  for (const id of places.mask ?? []) if (graph[id]) graph[id].inputs.image = params.mask;
  for (const id of places.video ?? []) { const node: GraphNode | undefined = graph[id]; if (node) node.inputs["video" in node.inputs ? "video" : "file"] = params.video; }
  for (const node of Object.values(graph)) {
    if (/^Save/u.test(node.class_type) && "filename_prefix" in node.inputs) node.inputs.filename_prefix = `xueness/${row.task}`;
    if (params.encoderOnCpu && ENCODERS.test(node.class_type) && node.inputs.device === "default") node.inputs.device = "cpu";
  }
  const main = mainLoader(row);
  if (params.loras.length && recipe.takesLora && main) addLora(graph, main, params);
  return graph;
}

export function toRecipe(row: CatalogueRecipe, name: string): Recipe {
  const { places } = row, title = TITLES[row.task]!;
  return {
    id: row.id, task: row.task, family: row.family, title: text(`${title.zh} · ${name}`, `${title.en} · ${name}`), multiple: row.multiple, params: row.params as Partial<Record<ParamKey, ParamSpec>>,
    parts: Object.fromEntries(Object.entries(row.parts).map(([role, part]) => [role, part.files.map(canonicalFile)])),
    ...(row.pictures ? { pictures: row.pictures } : {}), ...(places.mask ? { takesMask: true } : {}), ...(places.last ? { takesLastImage: true } : {}), ...(places.video ? { takesVideo: true } : {}),
    ...(!["upscale", "vupscale"].includes(row.task) && mainLoader(row) ? { takesLora: true } : {}),
    ...(row.clip ? { frames: row.clip } : {}), ...(row.passes ? { passes: () => row.passes! } : {}), ...(row.tiled ? { tiled: true } : {}), minComfy: row.minComfy, template: row.template,
    build(params, file) { return fill(row, this, params, file); },
  };
}

export const CATALOGUE_RECIPES: readonly Recipe[] = CATALOGUE.recipes.map((row) => toRecipe(row, CATALOGUE.families.find((family) => family.id === row.family)?.name ?? row.family));
