/** What a station is called and how far it is, in plain words. */
import type { Part } from "./api";
import type { Stage } from "./flowApi";
import { passName, RESTORERS, stageTitle } from "./flowWords";
import type { Tr } from "./i18n";
import { isActive, stateOf, type State, type Station } from "./stations";

type L = Tr["l"];
export const restores = (station: Station): boolean => !!station.stage?.family && RESTORERS.has(station.stage.family);
/** The noise a sampling starts with. Restorers say 1 and still keep nearly everything. */
export const startOf = (station: Station): number => restores(station) ? 0.28 : station.stage?.noise?.from ?? 1;
const several = (stations: readonly Station[]): boolean => stations.filter((row) => row.kind === "sample").length > 1;
export function stationTitle(station: Station, stations: readonly Station[], l: L): string {
  if (station.kind === "words") return l("文本模型", "Text model");
  if (station.kind === "source") return l("原图", "Source");
  if (station.kind === "end") return l("成品", "Result");
  return restores(station) ? l("修复放大", "Restore") : several(stations) ? passName(station.pass, l) : l("采样", "Sampling");
}
/** Under a picture: the last one is also what one gets. */
export const captionOf = (station: Station, stations: readonly Station[], l: L): string => station.kind === "sample" && station.ends ? several(stations) || restores(station) ? `${stationTitle(station, stations, l)} · ${l("成品", "Result")}` : l("成品", "Result") : stationTitle(station, stations, l);

/** What it is there for, said while there is nothing to see yet. */
export function purposeOf(station: Station, stations: readonly Station[], l: L): string {
  if (station.kind === "source") return l("你给的图", "Your picture");
  if (station.kind === "end") { const grows = station.link.findLast((stage) => stage.kind === "resize") ?? station.link.findLast((stage) => stage.kind === "finish"); return grows ? stageTitle(grows, l) : ""; }
  if (station.kind !== "sample") return "";
  if (restores(station)) return l("修清楚", "Cleans it up");
  if (startOf(station) < 0.995) return stations.find((row) => row.kind === "sample") === station ? l("在你的图上改", "Works on your picture") : l("补上细节", "Adds the detail");
  if (stations.some((row) => row.kind === "source")) return l("照着你的图画", "Drawn from your picture");
  return several(stations) ? l("定下构图", "Sets the composition") : l("从噪点里画出来", "Drawn out of the noise");
}

/** What a small step is doing, while it does it. */
const BUSY = (l: L): Readonly<Partial<Record<string, string>>> => ({ load: l("正在读入模型", "Reading the model"), text: l("正在读提示词", "Reading the prompt"), control: l("正在看参考图", "Reading the reference"), resize: l("正在放大", "Enlarging"), decode: l("正在还原成画面", "Unpacking the picture"), finish: l("正在收尾", "Finishing"), save: l("正在保存", "Saving"), source: l("正在读入图片", "Reading the picture") });
export function stateWords(station: Station, part: Part | undefined, state: State, l: L): string {
  const job = part?.job, now = job?.progress, stage = part?.flow?.stages.find((row) => row.id === now?.stage), busy = station.link.find((row) => stateOf(row, part) === "running");
  switch (state) {
    case "running": return stage?.id === station.stage?.id && now && now.max > 1 ? l(`第 ${now.value} 步，共 ${now.max} 步`, `Step ${now.value} of ${now.max}`) : BUSY(l)[stage?.kind ?? ""] ?? l("正在准备", "Getting ready");
    case "waiting": return busy ? BUSY(l)[busy.kind] ?? l("正在准备", "Getting ready") : job && job.state !== "running" && isActive(job) ? job.position ? l(`排队，前面 ${job.position} 个`, `Waiting, ${job.position} ahead`) : l("马上开始", "About to start") : station.cleared && !part ? l("前面画完先清空显存", "The memory is cleared first") : l("等前面画完", "Waits for the one before");
    case "same": return station.kind === "words" ? l("照你写的画", "Drawn as you wrote it") : l("没改过，沿用上次的", "Unchanged, taken over");
    case "failed": return l("停在这里", "Stopped here");
    case "never": return l("没有画到这里", "Not reached");
    default: return "";
  }
}
/** One word for each small step. */
export const stepWord = (kind: Stage["kind"], l: L): string => ({ source: l("读图", "Read"), load: l("载入", "Load"), text: l("读词", "Prompt"), control: l("参考", "Guide"), resize: l("放大", "Enlarge"), decode: l("解码", "Decode"), finish: l("收尾", "Finish"), save: l("保存", "Save"), other: l("其它", "Other"), sample: l("采样", "Sampling"), look: "" })[kind];
