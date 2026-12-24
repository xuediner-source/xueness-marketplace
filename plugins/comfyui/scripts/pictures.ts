/**
 * Pictures going into a template. The official ones expect a sample picture of a fitting size and read a painted
 * area from its transparency; here any photo comes in, and the painted area is a picture of its own.
 */
import { linksOf, type Graph, type Link } from "../backend/src/graph.ts";
import type { NodeTable } from "../backend/src/nodes.ts";
import { validateGraph } from "../backend/src/validate.ts";
import { without, type Place, type Places } from "./simplify.ts";

const readers = (graph: Graph, id: string, slot?: number): Place[] => Object.entries(graph).flatMap(([other, node]) => linksOf(node).filter(({ from }) => from[0] === id && (slot === undefined || from[1] === slot)).map(({ input }): Place => [other, input]));
const redirect = (graph: Graph, places: readonly Place[], to: Link): void => { for (const [node, input] of places) graph[node]!.inputs[input] = to; };
const downstream = (graph: Graph, id: string): string[] => { const seen = new Set<string>(), queue = [id]; while (queue.length) for (const [other] of readers(graph, queue.pop()!)) if (!seen.has(other)) { seen.add(other); queue.push(other); } return [...seen]; };
export const sound = (graph: Graph, table: NodeTable): string[] => validateGraph(structuredClone(graph), table).filter((row) => row.code !== "missing_model").map((row) => row.text.en);

const scale = (image: Link, multiple: number, method: string): Graph[string] => ({ class_type: "ImageScaleToTotalPixels", inputs: { image, upscale_method: method, megapixels: 1, resolution_steps: multiple }, _meta: { title: "Working size" } });

/** A photo of 12 million pixels would fill any card: work at about one, unless the template already takes care of it. */
export function workingSize(graph: Graph, places: Places, multiple: number): void {
  for (const node of Object.values(graph)) if (Number(node.inputs["resize_type.megapixels"]) > 1) node.inputs["resize_type.megapixels"] = 1;
  for (const [index, id] of places.pictures.entries()) {
    const after = downstream(graph, id).map((other) => graph[other]!);
    if (after.some((node) => /Scale|Resize/u.test(node.class_type) || Object.keys(node.inputs).some((name) => name.endsWith("megapixels")))) continue;
    const takers = readers(graph, id, 0), fit = `fit${index + 1}`;
    graph[fit] = scale([id, 0], multiple, "lanczos");
    redirect(graph, takers, [fit, 0]);
  }
}

/** The painted area: its own file, at the working size, grown a little; the untouched pixels are put back at the end. */
export function paintedArea(graph: Graph, places: Places, multiple: number): string | null {
  const source = places.pictures[0]!, takers = readers(graph, source, 1), save = Object.values(graph).find((node) => node.class_type.startsWith("SaveImage"));
  if (!takers.length) return "the painted area is not used";
  if (!save) return "no picture is saved";
  graph.mask = { class_type: "LoadImage", inputs: { image: "xueness/mask.png" }, _meta: { title: "Painted area" } };
  graph.mask_fit = scale(["mask", 0], multiple, "bilinear");
  graph.mask_read = { class_type: "ImageToMask", inputs: { image: ["mask_fit", 0], channel: "red" }, _meta: { title: "Mask" } };
  graph.mask_grown = { class_type: "GrowMask", inputs: { mask: ["mask_read", 0], expand: 8, tapered_corners: true }, _meta: { title: "Grow mask" } };
  redirect(graph, takers, ["mask_grown", 0]);
  workingSize(graph, places, multiple);
  if (!graph.fit1) return "the picture has a size of its own";
  graph.keep = { class_type: "ImageCompositeMasked", inputs: { destination: ["fit1", 0], source: save.inputs.images, x: 0, y: 0, resize_source: false, mask: ["mask_grown", 0] }, _meta: { title: "Keep the rest" } };
  save.inputs.images = ["keep", 0];
  places.mask.push("mask"); places.grow.push(["mask_grown", "expand"]);
  return null;
}

/** A clip that takes its size from the picture gets one of its own, and the frames are cropped to it, not squeezed. */
export function ownSize(graph: Graph, places: Places, [width, height]: readonly [number, number], table: NodeTable): Graph {
  for (const [id, node] of Object.entries(graph)) {
    if (!/ToVideo/u.test(node.class_type) || !Array.isArray(node.inputs.width) || !Array.isArray(node.inputs.height)) continue;
    Object.assign(node.inputs, { width, height });
    places.width.push([id, "width"]); places.height.push([id, "height"]);
    for (const input of ["first_frame", "last_frame"]) {
      const link = node.inputs[input];
      if (!Array.isArray(link) || !places.pictures.includes(link[0] as string)) continue;
      const fit = `fit_${input}`;
      graph[fit] = { class_type: "ImageScale", inputs: { image: link as Link, upscale_method: "lanczos", width, height, crop: "center" }, _meta: { title: "Fit the frame" } };
      node.inputs[input] = [fit, 0];
      places.width.push([fit, "width"]); places.height.push([fit, "height"]);
      if (input === "last_frame") { places.last.push(link[0] as string); places.pictures = places.pictures.filter((row) => row !== link[0]); }
    }
  }
  return keepUsed(graph, table);
}

/** Drops nodes that nothing saved depends on any more. */
export function keepUsed(graph: Graph, table: NodeTable): Graph {
  const wanted = new Set<string>(), queue = Object.entries(graph).filter(([, node]) => table.get(node.class_type)?.output).map(([id]) => id);
  while (queue.length) {
    const id = queue.pop()!;
    if (wanted.has(id) || !graph[id]) continue;
    wanted.add(id);
    for (const { from } of linksOf(graph[id])) queue.push(from[0]);
  }
  return Object.fromEntries(Object.entries(graph).filter(([id]) => wanted.has(id)));
}

export interface Trim { nodes: string[]; inputs: Place[] }
/** Pictures the workflow holds without, and what goes with each of them. At least one picture stays required. */
export function optionalPictures(graph: Graph, table: NodeTable, places: Places): Record<string, Trim> {
  const trims: Record<string, Trim> = {};
  for (const id of [...places.pictures, ...places.last]) {
    const left = without(graph, table, id), rest = left && keepUsed(left, table);
    if (!rest || !Object.keys(rest).length || sound(rest, table).length) continue;
    trims[id] = {
      nodes: Object.keys(graph).filter((node) => !(node in rest)),
      inputs: Object.entries(rest).flatMap(([node, row]) => Object.keys(graph[node]!.inputs).filter((input) => !(input in row.inputs)).map((input): Place => [node, input])),
    };
  }
  const optional = places.pictures.filter((id) => trims[id]);
  if (optional.length === places.pictures.length && optional.length) delete trims[optional.shift()!];
  places.optional = optional;
  places.pictures = [...places.pictures.filter((id) => !optional.includes(id)), ...optional];
  return trims;
}
