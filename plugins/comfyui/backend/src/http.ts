/** Routes under `/api/comfyui/*`. Input is checked here or in the call it reaches; every refusal has a code and both languages. */
import { chosenInstallation } from "./engine.ts";
import { describeInstall } from "./locate.ts";
import { readBodyObject, type Studio } from "./studio.ts";
import { ComfyError, isDict, isTask, type Dict } from "./types.ts";

export type Reply = [number, unknown, string?, Record<string, string>?];
type Query = Record<string, string[]>;
interface Call { params: Record<string, string>; query: Query; body: Dict }
type Handler = (studio: Studio, call: Call) => Promise<Reply | Dict>;

const first = (query: Query, key: string): string => { const value = query[key]; return Array.isArray(value) ? value[0] ?? "" : typeof value === "string" ? value : ""; };
const str = (body: Dict, key: string): string => { const value = body[key]; return typeof value === "string" ? value.trim() : ""; };
const need = (body: Dict, key: string): string => { const value = str(body, key); if (!value) throw new ComfyError(400, "bad_request", `缺少 ${key}`, `"${key}" is missing`); return value; };
const language = (query: Query): "zh" | "en" => first(query, "language") === "en" ? "en" : "zh";
const names = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length <= 200) : [];

/** Only pictures, video and sound are shown in the page; anything else can only be saved. */
function media(file: { bytes: Buffer; type: string; filename?: string }): Reply {
  const type = file.type.split(";")[0]!.trim().toLowerCase(), shown = /^(?:image\/(?:png|jpeg|webp|gif|avif)|video\/(?:mp4|webm|quicktime)|audio\/[\w.+-]+)$/u.test(type);
  const headers: Record<string, string> = { "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600", ...(shown ? {} : { "Content-Disposition": "attachment" }) };
  return [200, file.bytes, shown ? type : "application/octet-stream", headers];
}

const submitted = (studio: Studio, jobs: Awaited<ReturnType<Studio["work"]["submit"]>>): Dict => ({ jobs: jobs.map((job) => studio.jobView(job)) });

export const ROUTES: Readonly<Record<string, Handler>> = {
  // state
  "GET /api/comfyui/status": async (studio) => { if (studio.engine.state !== "running") await studio.look(); return studio.view(); },
  "GET /api/comfyui/live": (studio, { query }) => studio.live(Number(first(query, "rev")) || 0),
  "POST /api/comfyui/settings": async (studio, { body }) => { studio.updateSettings(body); return studio.view(); },
  // engine
  "GET /api/comfyui/installations": async (studio) => ({ installations: studio.installations(true).map(describeInstall), chosen: chosenInstallation(studio.store, studio.managedRoot)?.root ?? null }),
  "POST /api/comfyui/engine/choose": async (studio, { body }) => ({ installation: describeInstall(studio.choose(need(body, "folder"))) }),
  "POST /api/comfyui/engine/start": async (studio) => { await studio.ready(); return studio.view(); },
  "POST /api/comfyui/engine/stop": async (studio) => { await studio.engine.stop(); return studio.view(); },
  "POST /api/comfyui/engine/look": async (studio) => { await studio.look(); return studio.view(); },
  "POST /api/comfyui/engine/refresh": async (studio) => { await studio.engine.need().table(true); studio.changed(); return studio.view(); },
  "POST /api/comfyui/engine/free": async (studio) => { await studio.engine.need().freeMemory(); return { ok: true }; },
  "GET /api/comfyui/engine/offer": async (studio, { query }) => ({ offer: await studio.library.engineOffer(first(query, "vendor")) }),
  "POST /api/comfyui/engine/install": (studio, { body }) => studio.library.installEngine(body.vendor, body.confirmed === true),
  // models, templates, extensions
  "GET /api/comfyui/models": (studio, { query }) => studio.library.models(first(query, "fresh") === "1"),
  "POST /api/comfyui/models/lookup": async (studio, { body }) => ({ files: await studio.library.lookup((Array.isArray(body.hints) ? body.hints.filter(isDict) : []).map((row) => ({ name: str(row, "name"), folder: str(row, "folder"), url: str(row, "url") }))) }),
  "POST /api/comfyui/downloads": (studio, { body }) => studio.library.download(body),
  "POST /api/comfyui/downloads/:id/cancel": async (studio, { params }) => { studio.library.downloads.cancel(params.id!); return { ok: true }; },
  "DELETE /api/comfyui/downloads/:id": async (studio, { params }) => { studio.library.downloads.clear(params.id!); return { ok: true }; },
  "GET /api/comfyui/templates": (studio, { query }) => studio.library.searchTemplates(first(query, "q").slice(0, 200), isTask(first(query, "task")) ? first(query, "task") : null, language(query)),
  "POST /api/comfyui/templates/open": (studio, { body }) => studio.work.openTemplate(need(body, "name")),
  "POST /api/comfyui/packs/find": (studio, { body }) => studio.library.packFor(names(body.nodes)),
  "POST /api/comfyui/packs/install": (studio, { body }) => studio.library.installPack(need(body, "id"), need(body, "version"), body.confirmed === true),
  // thinking and workflows
  "POST /api/comfyui/plan": (studio, { body }) => studio.work.plan(body),
  "POST /api/comfyui/edit": (studio, { body }) => studio.work.edit(body),
  "POST /api/comfyui/repair": (studio, { body }) => studio.work.repair(body),
  "POST /api/comfyui/preview": (studio, { body }) => studio.work.preview(body),
  "POST /api/comfyui/open": (studio, { body }) => studio.work.open(body.workflow, str(body, "title").slice(0, 80)),
  "GET /api/comfyui/nodes": async (studio, { query }) => ({ nodes: await studio.work.nodes(first(query, "q").slice(0, 200)) }),
  // making and keeping
  "POST /api/comfyui/jobs": async (studio, { body }) => submitted(studio, await studio.work.submit({ ...body, source: "panel" })),
  "GET /api/comfyui/jobs": async (studio, { query }) => {
    const all = studio.store.list(), offset = Math.max(0, Number(first(query, "offset")) || 0), search = first(query, "q").toLowerCase(), task = first(query, "task"), kept = first(query, "favourite") === "1";
    const rows = all.filter((job) => (!search || `${job.title} ${job.request} ${job.params?.prompt ?? ""}`.toLowerCase().includes(search)) && (!task || job.task === task) && (!kept || job.favourite));
    return { total: rows.length, jobs: rows.slice(offset, offset + 40).map((job) => studio.jobView(job)) };
  },
  "GET /api/comfyui/jobs/:id": async (studio, { params }) => { const job = studio.work.job(params.id!); return { job: { ...studio.jobView(job), graph: job.graph } }; },
  "POST /api/comfyui/jobs/:id/cancel": async (studio, { params }) => { await studio.work.cancel(params.id!); return { ok: true }; },
  "POST /api/comfyui/jobs/cancel-all": async (studio) => ({ cancelled: await studio.work.cancelAll() }),
  "POST /api/comfyui/jobs/:id/again": async (studio, { params, body }) => submitted(studio, await studio.work.again(params.id!, { newSeed: body.newSeed === true, lighter: body.lighter === true })),
  "POST /api/comfyui/jobs/:id/keep": async (studio, { params, body }) => {
    const job = studio.work.job(params.id!);
    if (typeof body.favourite === "boolean") job.favourite = body.favourite;
    if (str(body, "title")) job.title = str(body, "title").slice(0, 80);
    studio.store.flush(); studio.changed();
    return { job: studio.jobView(job) };
  },
  "DELETE /api/comfyui/jobs/:id": async (studio, { params }) => { await studio.work.cancel(params.id!).catch(() => undefined); studio.store.remove(params.id!); studio.changed(); return { ok: true }; },
  "GET /api/comfyui/jobs/:id/preview": async (studio, { params }) => { const preview = studio.jobs.preview(params.id!); return preview ? media({ bytes: preview.bytes, type: preview.mime }) : [404, { error: "还没有预览", errorEn: "There is no preview yet", code: "no_preview" }]; },
  "GET /api/comfyui/jobs/:id/outputs/:index": async (studio, { params }) => media(await studio.work.output(params.id!, Number(params.index))),
  "POST /api/comfyui/jobs/:id/outputs/:index/use": (studio, { params }) => studio.work.useOutput(params.id!, Number(params.index)),
  // pictures in
  "POST /api/comfyui/uploads": (studio, { body }) => studio.work.upload(body),
  "GET /api/comfyui/input": async (studio, { query }) => media(await studio.work.input(first(query, "name"))),
};

interface Pattern { key: string; method: string; segments: string[] }
const PATTERNS: readonly Pattern[] = Object.keys(ROUTES).map((key) => { const [method = "", path = ""] = key.split(" "); return { key, method, segments: path.split("/").slice(3) }; })
  // Fixed names win over parameters.
  .sort((a, b) => a.segments.filter((part) => part.startsWith(":")).length - b.segments.filter((part) => part.startsWith(":")).length);

function match(method: string, parts: readonly string[]): { key: string; params: Record<string, string> } | null {
  if (parts[0] !== "api" || parts[1] !== "comfyui") return null;
  const rest = parts.slice(2);
  for (const pattern of PATTERNS) {
    if (pattern.method !== method || pattern.segments.length !== rest.length) continue;
    const params: Record<string, string> = {};
    if (pattern.segments.every((segment, index) => {
      if (!segment.startsWith(":")) return segment === rest[index];
      try { params[segment.slice(1)] = decodeURIComponent(rest[index]!); return true; } catch { return false; }
    })) return { key: pattern.key, params };
  }
  return null;
}

export function createHttp(studio: Studio) {
  return {
    routes: Object.keys(ROUTES),
    owns: (method: string, parts: readonly string[]): boolean => match(method, parts) !== null,
    async dispatch(method: string, parts: readonly string[], query: Query = {}, data: unknown = null): Promise<Reply | null> {
      const found = match(method, parts);
      if (!found) return null;
      try {
        studio.requireEnabled();
        const answer = await ROUTES[found.key]!(studio, { params: found.params, query, body: readBodyObject(data) });
        return Array.isArray(answer) ? answer as Reply : [200, answer];
      } catch (error) {
        if (error instanceof ComfyError) return error.reply();
        throw error;
      }
    },
  };
}
