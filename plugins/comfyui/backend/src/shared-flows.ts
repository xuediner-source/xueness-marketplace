/**
 * Workflows people shared lately, read live from Civitai's public interface: what they are called, for which model, and
 * where their page is. Nothing is fetched beyond the list; a file is downloaded by the user and opened like any other.
 */
import { dicts, flagsOf, line, num, plain, ratingOf, str, strings, tooBold } from "./lora-page.ts";
import { isDict, type Dict } from "./types.ts";

export interface SharedFlow { id: number; name: string; author: string; page: string; base: string; summary: string; downloads: number; updatedAt: string; /** The kind of file its page offers. */ file: "json" | "zip" | "other" }
export interface SharedFlows { flows: SharedFlow[]; /** Left out because their pages are not for everyone. */ hidden: number }
export const SHARED = "https://civitai.com/api/v1/models?types=Workflows&sort=Most%20Downloaded&period=Month&limit=100";

function toFlow(model: Dict): SharedFlow | null {
  const [version] = dicts(model.modelVersions), id = num(model.id), name = line(str(model.name));
  if (!version || !id || !name) return null;
  const words = [name, ...strings(model.tags)], said = flagsOf(words), file = dicts(version.files)[0], ending = /\.(\w+)$/u.exec(str(file?.name))?.[1]?.toLowerCase();
  if (model.nsfw === true || model.poi === true || model.minor === true || said.person || said.minor || tooBold(ratingOf(model.nsfwLevel, version.nsfwLevel), said, words)) return null;
  return {
    id, name: name.slice(0, 120), author: line(str(isDict(model.creator) ? model.creator.username : ""), 80), page: `https://civitai.com/models/${id}`, base: line(str(version.baseModel), 60), summary: plain(str(model.description), 260),
    downloads: num(isDict(model.stats) ? model.stats.downloadCount : 0), updatedAt: str(version.publishedAt).slice(0, 10), file: ending === "json" ? "json" : ending === "zip" ? "zip" : "other",
  };
}
export function readShared(raw: unknown): SharedFlows {
  const all = isDict(raw) ? dicts(raw.items) : [], flows = all.flatMap((model) => toFlow(model) ?? []);
  if (!all.length) throw new Error("no workflows");
  return { flows: flows.slice(0, 60), hidden: all.length - flows.length };
}
export const isShared = (value: unknown): value is SharedFlows => isDict(value) && Array.isArray(value.flows) && value.flows.every((row) => isDict(row) && typeof row.name === "string" && typeof row.page === "string" && row.page.startsWith("https://civitai.com/models/")) && typeof value.hidden === "number";