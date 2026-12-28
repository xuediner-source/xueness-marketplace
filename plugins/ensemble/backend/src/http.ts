/** Routes under `/api/ensemble/*`. */
import type { Ensemble } from "./service.ts";
import { TEMPLATES } from "./templates.ts";
import { type Dict, EnsembleError, isDict } from "./types.ts";

export type Reply = [number, unknown, string?, Record<string, string>?];
type Query = Record<string, string[]>;
type Handler = (service: Ensemble, call: { id: string; sub: string; query: Query; body: Dict }) => Promise<Reply | Dict> | Reply | Dict;
const first = (query: Query, key: string): string => { const value: unknown = query[key]; return Array.isArray(value) ? String(value[0] ?? "") : typeof value === "string" ? value : ""; };

export const ROUTES: Readonly<Record<string, Handler>> = {
  "GET /api/ensemble/status": (service) => service.view(),
  "GET /api/ensemble/live": (service, { query }) => service.live(Number(first(query, "rev")) || 0),
  "GET /api/ensemble/templates": () => ({ templates: TEMPLATES }),
  "POST /api/ensemble/bots": (service, { body }) => ({ id: service.saveBot(body).id }),
  "POST /api/ensemble/bots/:id": (service, { id, body }) => ({ id: service.saveBot(body, id).id }),
  "DELETE /api/ensemble/bots/:id": (service, { id }) => { service.removeBot(id); return {}; },
  /** The last part changes with the portrait, so that a page never keeps an old one. */
  "GET /api/ensemble/bots/:id/portrait/:sub": (service, { id }) => ({ avatar: `data:image/png;base64,${service.picture(id).toString("base64")}` }),
  "POST /api/ensemble/bots/:id/talk": async (service, { id, body }) => ({ ...await service.talk(id, body.text) }),
  "GET /api/ensemble/bots/:id/memory": (service, { id }) => ({ memories: service.store.memory(service.store.bot(id).id) }),
  "POST /api/ensemble/bots/:id/memory": (service, { id, body }) => { service.editMemory(id, body); return { memories: service.store.memory(id) }; },
  "DELETE /api/ensemble/bots/:id/memory/:sub": (service, { id, sub }) => { service.dropMemory(id, sub); return { memories: service.store.memory(id) }; },
  "POST /api/ensemble/routines": (service, { body }) => ({ id: service.routines.save(body, "person").id }),
  "DELETE /api/ensemble/routines/:id": (service, { id }) => { service.routines.remove(id); return {}; },
  "POST /api/ensemble/routines/:id/run": (service, { id }) => {
    const routine = service.routines.find(id), run = service.routines.fire(routine, service.store.bot(routine.botId), true);
    // A refusal comes at once; the run itself goes on by itself.
    return Promise.race([run.then(() => ({})), new Promise<Dict>((done) => setTimeout(() => done({}), 400))]).catch((error) => { throw error; });
  },
  "POST /api/ensemble/talks/:id/main": (service, { id }) => { service.choose(id); return {}; },
  "POST /api/ensemble/talks/:id/resume": (service, { id }) => { service.resume(id); return {}; },
  "POST /api/ensemble/talks/:id/stop": async (service, { id }) => { await service.stop(id); return {}; },
  "POST /api/ensemble/talks/:id/screen": (service, { id, body }) => { service.answerScreen(id, body.question, body.yes); return {}; },
  "DELETE /api/ensemble/talks/:id": (service, { id }) => { service.dropTalk(id); return {}; },
  "DELETE /api/ensemble/lost": (service) => { service.sawLost(); return {}; },
};
const TABLE = Object.entries(ROUTES).map(([route, handler]) => { const [method, path] = route.split(" ") as [string, string]; return { method, parts: path.slice(1).split("/"), handler }; });

export function createHttp(service: Ensemble) {
  return {
    routes: Object.keys(ROUTES),
    owns: (_method: string, parts: readonly string[]): boolean => parts[0] === "api" && parts[1] === "ensemble",
    async dispatch(method: string, parts: readonly string[], query: Query, data: unknown): Promise<Reply> {
      const row = TABLE.find((entry) => entry.method === method && entry.parts.length === parts.length && entry.parts.every((part, at) => part.startsWith(":") || part === parts[at]));
      if (!row) return [404, { error: "not found" }];
      const at = (name: string): string => { const index = row.parts.indexOf(name); return index < 0 ? "" : parts[index]!; };
      try { const reply = await row.handler(service, { id: at(":id"), sub: at(":sub"), query: query ?? {}, body: isDict(data) ? data : {} }); return Array.isArray(reply) ? reply as Reply : [200, reply]; }
      catch (error) {
        if (error instanceof EnsembleError) return [error.status, { error: error.zh, errorEn: error.en, code: error.code }];
        const message = error instanceof Error ? error.message : String(error);
        return [409, { error: message, errorEn: message, code: "failed" }];
      }
    },
  };
}
