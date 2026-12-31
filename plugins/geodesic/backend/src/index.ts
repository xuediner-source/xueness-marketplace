/**
 * Geodesic (测地线): say what you want, and it works the window in front of you, line by line, while the model is still
 * writing. Grown from Freefall (MIT, see assets/NOTICE.md); input, pictures and models come from Xueness. Nothing is read
 * or sent until somebody asks for something.
 */
import { definePlugin, type BundledPlugin } from "@xueness/kernel";
import manifest from "../manifest.json" with { type: "json" };
import { createHttp } from "./http.ts";
import { Geodesic } from "./service.ts";
import type { GeodesicOptions, Step } from "./types.ts";

export function createGeodesic(options: GeodesicOptions) {
  const geodesic = new Geodesic(options);
  return {
    http: createHttp(geodesic),
    /** For the notice on the screen: what is under way and what the person is asked. */
    working: (): { title: string; by?: string; step?: Step; question: { id: number; why?: string; what: string } | null } | null => {
      if (!geodesic.busy) return null;
      const asking = geodesic.asking;
      return { title: geodesic.title, ...(geodesic.by ? { by: geodesic.by } : {}), ...(geodesic.step ? { step: geodesic.step } : {}), question: asking ? { id: asking.id, ...(asking.why ? { why: asking.why } : {}), what: asking.what || asking.line } : null };
    },
    /** For a bot that may use it: does this and says how it ended. */
    async work(text: string, by: string, signal: AbortSignal): Promise<{ ending: string; text: string }> { const { ending, text: end, line } = await geodesic.work(text, by, signal); return { ending, text: end || geodesic.words || (line ?? "") }; },
    answer: (id: number, yes: boolean): void => geodesic.reply(id, yes),
    stop: (): void => geodesic.stop(),
    close: (): Promise<void> => geodesic.close(),
  };
}
export { Gate } from "./gate.ts";
export { LineParser, parseLine } from "./lines.ts";
export { Geodesic } from "./service.ts";
export type { Desktop, GeodesicOptions, HostPorts } from "./types.ts";

export const geodesic: BundledPlugin = { manifest, plugin: definePlugin({ name: "geodesic", apply() {} }) };
