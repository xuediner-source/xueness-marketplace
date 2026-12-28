/** Routes under `/api/comfyui/*`. Input is checked here or in the call it reaches; every refusal has a code and both languages. */
import { describeInstall } from "./locate.ts";
import { reversePicture } from "./reverse.ts";
import { readBodyObject, type Studio } from "./studio.ts";
import { isKind, type ThoughtKind } from "./thoughts.ts";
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

const TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
const submitted = (studio: Studio, jobs: Awaited<ReturnType<Studio["work"]["submit"]>>): Dict => ({ jobs: jobs.map((job) => studio.jobView(job)) });

/** Every kind of work a text model does here. Each runs as a piece of work of the service, not of the page that asks. */
const THINK: Readonly<Record<ThoughtKind, (studio: Studio, ask: Dict) => Promise<unknown>>> = {
  plan: (studio, ask) => studio.work.planned(ask), edit: (studio, ask) => studio.work.edit(ask), repair: (studio, ask) => studio.work.repair(ask), reverse: (studio, ask) => reversePicture(ask, studio), review: (studio, ask) => studio.loras.review(ask),
  caption: (studio, ask) => studio.trainer.caption(need(ask, "set"), need(ask, "item"), ask),
};
function begin(studio: Studio, body: Dict): Dict {
  const { kind } = body, ask = isDict(body.ask) ? body.ask : {}, slot = str(body, "slot").slice(0, 300);
  if (!isKind(kind) || !slot) throw new ComfyError(400, "bad_request", "没看懂要文本模型做什么", "What the text model should do could not be read");
  const picture = isDict(ask.picture) && typeof ask.picture.mime === "string" && typeof ask.picture.data === "string" ? { mime: ask.picture.mime, data: ask.picture.data } : null;
  return { id: studio.thoughts.begin({ kind, slot, title: str(body, "title").slice(0, 120), ask, picture }, () => THINK[kind](studio, ask)).id, slot };
}

export const ROUTES: Readonly<Record<string, Handler>> = {
  // state
  "GET /api/comfyui/status": async (studio) => { if (studio.engine.state !== "running") await studio.look(); return studio.view(); },
  "GET /api/comfyui/live": (studio, { query }) => studio.live(Number(first(query, "rev")) || 0),
  "POST /api/comfyui/settings": async (studio, { body }) => { studio.updateSettings(body); return studio.view(); },
  // engine
  "GET /api/comfyui/installations": async (studio) => ({ installations: (await studio.installations()).map(describeInstall), chosen: studio.store.settings().installation }),
  "POST /api/comfyui/engine/choose": async (studio, { body }) => ({ installation: describeInstall(await studio.choose(need(body, "folder"))) }),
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
  // what came out since this version of the studio
  "GET /api/comfyui/community": (studio, { query }) => studio.learned.arrivals(language(query), first(query, "fresh") === "1").then((row) => ({ ...row })),
  "POST /api/comfyui/community/adopt": async (studio, { body }) => ({ ...await studio.learned.adopt(need(body, "name")) }),
  "POST /api/comfyui/community/forget": async (studio, { body }) => { studio.learned.forget(str(body, "recipe") || need(body, "name")); return { ok: true }; },
  // the user's own keys for sites with accounts
  "GET /api/comfyui/accounts": async (studio) => ({ accounts: studio.accounts.view() }),
  "POST /api/comfyui/accounts": async (studio, { body }) => ({ ...await studio.accounts.save(body) }),
  // community LoRAs
  "GET /api/comfyui/loras/targets": async (studio, { query }) => ({ ...await studio.loras.models(first(query, "fresh") === "1") }),
  "GET /api/comfyui/loras/market": async (studio, { query }) => ({ ...await studio.loras.market(Object.fromEntries(["target", "source", "q", "sort", "cursor"].map((key) => [key, first(query, key)]))) }),
  "GET /api/comfyui/loras/card": async (studio, { query }) => ({ ...await studio.loras.details(first(query, "key").slice(0, 300)) }),
  "GET /api/comfyui/loras/cover": async (studio, { query }) => media(await studio.loras.cover(first(query, "key").slice(0, 300))),
  "GET /api/comfyui/loras/installed": async (studio) => ({ ...await studio.loras.installed() }),
  "GET /api/comfyui/loras/agreement": async (studio) => ({ ...studio.loras.agreement() }),
  "POST /api/comfyui/loras/review": async (studio, { body }) => ({ ...await studio.loras.review(body) }),
  "POST /api/comfyui/loras/install": async (studio, { body }) => ({ ...await (body.review ? studio.loras.install(body) : studio.loras.installNow(body)) }),
  "POST /api/comfyui/loras/remove": async (studio, { body }) => ({ ...await studio.loras.remove(need(body, "file")) }),
  // a picture back into words
  "POST /api/comfyui/reverse": (studio, { body }) => reversePicture(body, studio),
  // LoRAs of the user's own
  "GET /api/comfyui/training": async (studio) => ({ ...studio.trainer.list() }),
  "POST /api/comfyui/training": async (studio, { body }) => studio.trainer.create(body),
  "GET /api/comfyui/training/targets": async (studio, { query }) => ({ ...await studio.trainer.targets(first(query, "fresh") === "1") }),
  "POST /api/comfyui/training/trainer": async (studio, { body }) => { studio.trainer.setPort(body.port); return { ...await studio.trainer.targets(true) }; },
  "GET /api/comfyui/training/:id": (studio, { params }) => studio.trainer.detail(params.id!),
  "POST /api/comfyui/training/:id": (studio, { params, body }) => studio.trainer.change(params.id!, body),
  "DELETE /api/comfyui/training/:id": async (studio, { params }) => { await studio.trainer.remove(params.id!); return { ok: true }; },
  "POST /api/comfyui/training/:id/pictures": async (studio, { params, body }) => { const bytes = studio.work.collect(body); return typeof bytes === "number" ? { received: bytes } : { picture: studio.trainer.add(params.id!, bytes, isDict(body.facts) ? body.facts : {}) }; },
  "GET /api/comfyui/training/:id/pictures/:picture": async (studio, { params }) => { const { sets } = studio.trainer; return media({ bytes: sets.read(params.id!, sets.picture(params.id!, params.picture!)), type: TYPES[sets.picture(params.id!, params.picture!).type] }); },
  "POST /api/comfyui/training/:id/pictures/:picture": async (studio, { params, body }) => ({ picture: studio.trainer.describe(params.id!, params.picture!, body) }),
  "DELETE /api/comfyui/training/:id/pictures/:picture": async (studio, { params }) => { studio.trainer.drop(params.id!, params.picture!); return { ok: true }; },
  "POST /api/comfyui/training/:id/pictures/:picture/caption": (studio, { params, body }) => studio.trainer.caption(params.id!, params.picture!, body),
  "POST /api/comfyui/training/:id/start": (studio, { params, body }) => studio.trainer.start(params.id!, body),
  "POST /api/comfyui/training/:id/stop": (studio, { params }) => studio.trainer.stop(params.id!),
  "POST /api/comfyui/training/:id/compare": (studio, { params, body }) => studio.trainer.compare(params.id!, body),
  "POST /api/comfyui/training/:id/use": async (studio, { params, body }) => ({ ...await studio.trainer.use(params.id!, body) }),
  // the text model at work: asked for here, kept by the service, looked on from any page
  "POST /api/comfyui/thoughts": async (studio, { body }) => ({ thought: begin(studio, body) }),
  "GET /api/comfyui/thoughts/:id": (studio, { params, query }) => studio.thoughts.follow(params.id!, first(query, "seen"), first(query, "wait") === "1"),
  "GET /api/comfyui/thoughts/:id/picture": async (studio, { params }) => { const { mime, data } = studio.thoughts.picture(params.id!); return media({ bytes: Buffer.from(data, "base64"), type: mime }); },
  "POST /api/comfyui/thoughts/:id/stop": async (studio, { params }) => { studio.thoughts.stop(params.id!); return { ok: true }; },
  "POST /api/comfyui/thoughts/:id/settle": async (studio, { params }) => { studio.thoughts.settle(params.id!); return { ok: true }; },
  "DELETE /api/comfyui/thoughts/:id": async (studio, { params }) => { studio.thoughts.forget(params.id!); return { ok: true }; },
  // workflows: worth trying, in stages, the user's own
  "GET /api/comfyui/workflows": (studio, { query }) => studio.flows.suggestions({ task: first(query, "task"), request: first(query, "request"), goal: first(query, "goal"), recipe: first(query, "recipe") }),
  "POST /api/comfyui/workflows/build": (studio, { body }) => studio.flows.build(body),
  "POST /api/comfyui/workflows/change": (studio, { body }) => studio.flows.change(body),
  "POST /api/comfyui/workflows/compare": (studio, { body }) => studio.flows.compare(body),
  "GET /api/comfyui/workflows/shared": (studio, { query }) => studio.flows.shared(first(query, "fresh") === "1"),
  "GET /api/comfyui/workflows/own": (studio) => studio.flows.own(),
  "POST /api/comfyui/workflows/own": (studio, { body }) => studio.flows.save(body),
  "GET /api/comfyui/workflows/own/:id": (studio, { params }) => studio.flows.open(params.id!),
  "DELETE /api/comfyui/workflows/own/:id": async (studio, { params }) => { studio.flows.shelf.remove(params.id!); return { ok: true }; },
  // thinking and workflows
  "POST /api/comfyui/plan": (studio, { body }) => studio.work.plan(body),
  "POST /api/comfyui/edit": (studio, { body }) => studio.work.edit(body),
  "POST /api/comfyui/repair": (studio, { body }) => studio.work.repair(body),
  "POST /api/comfyui/preview": (studio, { body }) => studio.work.preview(body),
  "POST /api/comfyui/open": (studio, { body }) => studio.work.open(body.workflow, str(body, "title").slice(0, 80)),
  "GET /api/comfyui/nodes": async (studio, { query }) => ({ nodes: await studio.work.nodes(first(query, "q").slice(0, 200)) }),
  // making and keeping
  "POST /api/comfyui/jobs": async (studio, { body }) => { const { training: _training, wrote: _wrote, chain: _chain, later: _later, set: _set, round: _round, ...asked } = body; return submitted(studio, await studio.work.submit({ ...asked, source: "panel" })); },
  "GET /api/comfyui/jobs": async (studio, { query }) => {
    const all = studio.store.list(), offset = Math.max(0, Number(first(query, "offset")) || 0), search = first(query, "q").toLowerCase(), task = first(query, "task"), kept = first(query, "favourite") === "1";
    const rows = all.filter((job) => !job.training && studio.work.runOf(job).at(-1) === job && (!search || `${job.title} ${job.request} ${job.params?.prompt ?? ""}`.toLowerCase().includes(search)) && (!task || job.task === task) && (!kept || job.favourite));
    return { total: rows.length, jobs: rows.slice(offset, offset + 40).map((job) => studio.jobView(job)) };
  },
  "GET /api/comfyui/jobs/:id": async (studio, { params }) => { const job = studio.work.job(params.id!); return { job: { ...studio.jobView(job), graph: studio.work.whole(job) }, run: await Promise.all(studio.work.runOf(job).map(async (row) => ({ job: studio.jobView(row), flow: await studio.work.flowOf(row) }))) }; },
  "POST /api/comfyui/jobs/:id/cancel": async (studio, { params }) => { await studio.work.cancel(params.id!); return { ok: true }; },
  "POST /api/comfyui/jobs/cancel-all": async (studio) => ({ cancelled: await studio.work.cancelAll() }),
  "POST /api/comfyui/jobs/:id/again": async (studio, { params, body }) => submitted(studio, await studio.work.again(params.id!, { newSeed: body.newSeed === true, lighter: body.lighter === true })),
  "POST /api/comfyui/jobs/:id/keep": async (studio, { params, body }) => {
    const job = studio.work.job(params.id!);
    if (typeof body.favourite === "boolean") job.favourite = body.favourite;
    if (typeof body.pleased === "boolean") job.pleased = body.pleased;
    if (str(body, "title")) job.title = str(body, "title").slice(0, 80);
    studio.store.flush(); studio.changed();
    return { job: studio.jobView(job) };
  },
  "DELETE /api/comfyui/jobs/:id": async (studio, { params }) => { await studio.work.remove(params.id!); return { ok: true }; },
  "GET /api/comfyui/jobs/:id/preview": async (studio, { params }) => { const preview = studio.jobs.preview(params.id!); return preview ? media({ bytes: preview.bytes, type: preview.mime }) : [404, { error: "还没有预览", errorEn: "There is no preview yet", code: "no_preview" }]; },
  "GET /api/comfyui/jobs/:id/looks/:pass": async (studio, { params }) => media(await studio.work.look(params.id!, Number(params.pass), null)),
  "GET /api/comfyui/jobs/:id/looks/:pass/:step": async (studio, { params }) => media(await studio.work.look(params.id!, Number(params.pass), Number(params.step))),
  "POST /api/comfyui/jobs/:id/looks/:pass/use": (studio, { params }) => studio.work.useLook(params.id!, Number(params.pass)),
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
