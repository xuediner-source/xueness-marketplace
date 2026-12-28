/** Routes under `/api/geodesic/*`. */
import type { Geodesic } from "./service.ts";
import { type Dict, GeodesicError, isDict } from "./types.ts";

export type Reply = [number, unknown, string?, Record<string, string>?];
type Query = Record<string, string[]>;
type Handler = (geodesic: Geodesic, call: { query: Query; body: Dict }) => Promise<Reply | Dict> | Reply | Dict;
const first = (query: Query, key: string): string => { const value: unknown = query[key]; return Array.isArray(value) ? String(value[0] ?? "") : typeof value === "string" ? value : ""; };

export const ROUTES: Readonly<Record<string, Handler>> = {
  "GET /api/geodesic/status": (geodesic) => geodesic.view(),
  "GET /api/geodesic/live": (geodesic, { query }) => geodesic.live(Number(first(query, "rev")) || 0),
  "GET /api/geodesic/windows": (geodesic) => geodesic.windows(),
  "GET /api/geodesic/picture": (geodesic) => { const png = geodesic.picture(); return png ? [200, png, "image/png", { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }] : [404, { error: "no picture yet" }]; },
  "POST /api/geodesic/settings": (geodesic, { body }) => { geodesic.updateSettings(body); return geodesic.view(); },
  "POST /api/geodesic/run": async (geodesic, { body }) => { await geodesic.start(body); return geodesic.view(); },
  "POST /api/geodesic/listen": (geodesic, { body }) => { geodesic.listen(body.on); return geodesic.view(); },
  "POST /api/geodesic/sight": async (geodesic) => { await geodesic.retest(); return geodesic.view(); },
  "POST /api/geodesic/stop": (geodesic) => { geodesic.stop(); return geodesic.view(); },
  "POST /api/geodesic/dictate": async (geodesic) => { await geodesic.dictate(); return geodesic.view(); },
  "POST /api/geodesic/answer": (geodesic, { body }) => { geodesic.reply(body.id, body.yes); return geodesic.view(); },
  "DELETE /api/geodesic/past": (geodesic) => { geodesic.clear(); return geodesic.view(); },
};

export function createHttp(geodesic: Geodesic) {
  return {
    routes: Object.keys(ROUTES),
    owns: (_method: string, parts: readonly string[]): boolean => parts[0] === "api" && parts[1] === "geodesic",
    async dispatch(method: string, parts: readonly string[], query: Query, data: unknown): Promise<Reply> {
      const handler = ROUTES[`${method} /${parts.join("/")}`];
      if (!handler) return [404, { error: "not found" }];
      try {
        const reply = await handler(geodesic, { query: query ?? {}, body: isDict(data) ? data : {} });
        return Array.isArray(reply) ? reply as Reply : [200, reply];
      } catch (error) {
        if (error instanceof GeodesicError) return [error.status, { error: error.zh, errorEn: error.en, code: error.code }];
        const code = isDict(error) || error instanceof Error ? String((error as { code?: unknown }).code ?? "") : "", message = error instanceof Error ? error.message : String(error);
        return [code.startsWith("os_cua_") ? 409 : 500, { error: message, errorEn: message, code: code || "failed" }];
      }
    },
  };
}
