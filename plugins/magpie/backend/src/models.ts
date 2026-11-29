/**
 * The models magpie's gateway lists on `GET /v1/models`, in the contract's
 * shape. Routing groups (`group/<id>`, found groups `auto/<model>`) come first.
 */
import { createHash } from "node:crypto";

export interface Model {
  id: string;
  name: string;
  provider: string | null;
  group: boolean;
  contextWindow: number | null;
  /** The Xueness profile id the composer selects this model by. */
  profileId: string;
  /** Supported multimodal input kinds ("image", "pdf", "video"). */
  capabilities?: string[];
  /** Supported reasoning effort levels for composer & roleplay presets. */
  reasoningLevels?: string[];
}

type Dict = Record<string, unknown>;

/**
 * Xueness profile ids allow only `[A-Za-z0-9._-]{1,64}`, while magpie ids carry
 * "/" (`provider/model`, `group/<id>`) and can be long. A readable slug plus a
 * hash of the real id keeps each one valid, stable and distinct (at most 60 chars).
 */
export function profileIdFor(modelId: string): string {
  const slug = modelId.replace(/[^A-Za-z0-9._-]+/gu, "-").replace(/^[._-]+|[._-]+$/gu, "").slice(0, 44) || "model";
  return `magpie.${slug}.${createHash("sha256").update(modelId).digest("hex").slice(0, 8)}`;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function positive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;
}

/** True for the ids agents pick a routing group by. */
export function isGroupId(id: string): boolean {
  return id.startsWith("group/") || id.startsWith("auto/");
}

function supportsTextOutput(row: Dict): boolean {
  const modalities = typeof row["modalities"] === "object" && row["modalities"] !== null
    ? (row["modalities"] as Dict)["output"]
    : undefined;
  const outputs = Array.isArray(modalities)
    ? modalities
    : Array.isArray(row["output_modalities"])
      ? row["output_modalities"]
      : Array.isArray(row["outputs"])
        ? row["outputs"]
        : null;
  if (outputs === null) return true;
  const kinds = outputs.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  return kinds.length === 0 || kinds.some((kind) => kind.toLowerCase() === "text");
}

const VALID_LEVELS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

function bareModelId(modelId: string): string {
  const slash = modelId.indexOf("/");
  return (slash >= 0 ? modelId.slice(slash + 1) : modelId).trim().toLowerCase();
}

/** Infer multimodal input capabilities from gateway modalities or well-known Magpie model families. */
export function inferMagpieCapabilities(modelId: string, row?: Dict): string[] {
  const caps = new Set<string>();
  const modalities = row && typeof row["modalities"] === "object" && row["modalities"] !== null
    ? (row["modalities"] as Dict)["input"]
    : undefined;
  const inputs = Array.isArray(modalities) ? modalities
    : row && Array.isArray(row["input_modalities"]) ? row["input_modalities"]
    : row && Array.isArray(row["inputs"]) ? row["inputs"]
    : row && Array.isArray(row["capabilities"]) ? row["capabilities"] : null;
  if (inputs) {
    for (const item of inputs) {
      if (typeof item !== "string") continue;
      const kind = item.trim().toLowerCase();
      if (kind === "image" || kind === "vision") caps.add("image");
      else if (kind === "pdf" || kind === "document" || kind === "file") caps.add("pdf");
      else if (kind === "video") caps.add("video");
    }
  }
  const bare = bareModelId(modelId);
  if (isGroupId(modelId)) {
    caps.add("image");
  } else if (/^(gemini-(?:1\.5|2|3|4)|claude-(?:3|4|5|sonnet|opus|haiku)|gpt-4o|gpt-4\.1|gpt-5|o3|o4|pixtral|qwen2?(?:\.5)?-vl|grok-(?:2-vision|3|4))/u.test(bare)) {
    caps.add("image");
    if (bare.startsWith("gemini-") || bare.startsWith("claude-")) caps.add("pdf");
  }
  return [...caps].sort();
}

/** Infer supported reasoning effort levels for Magpie-routed thinking models and routing groups. */
export function inferMagpieReasoningLevels(modelId: string, row?: Dict): string[] {
  const explicit = row && (Array.isArray(row["reasoning_levels"]) ? row["reasoning_levels"] : Array.isArray(row["thinking_levels"]) ? row["thinking_levels"] : null);
  if (explicit) {
    const clean = explicit.filter((item): item is string => typeof item === "string" && VALID_LEVELS.has(item));
    if (clean.length > 0) return [...new Set(clean)];
  }
  if (isGroupId(modelId)) return ["minimal", "low", "medium", "high"];
  const bare = bareModelId(modelId);
  if (/^gemini-(?:2\.5|3|4)/u.test(bare)) return ["minimal", "low", "medium", "high"];
  if (/^claude-(?:3[-.]7|4|5|opus|sonnet)/u.test(bare)) return ["low", "medium", "high"];
  if (/^(?:o1|o3|o4|gpt-5|gpt-oss|deepseek-(?:r1|reasoner)|qwq)/u.test(bare)) return ["low", "medium", "high"];
  return [];
}

function toModel(row: Dict): Model | null {
  const id = text(row["id"]);
  if (id === null) return null;
  const group = isGroupId(id);
  if (!group && !supportsTextOutput(row)) return null;
  const capabilities = inferMagpieCapabilities(id, row);
  const reasoningLevels = inferMagpieReasoningLevels(id, row);
  return {
    id,
    name: text(row["display_name"]) ?? id,
    provider: group ? null : text(row["owned_by"]),
    group,
    contextWindow: positive(row["context_window"]) ?? positive(row["context_length"]) ?? positive(row["max_input_tokens"]),
    profileId: profileIdFor(id),
    ...(capabilities.length > 0 ? { capabilities } : {}),
    ...(reasoningLevels.length > 0 ? { reasoningLevels } : {}),
  };
}

/** The contract's model list from the gateway's OpenAI-style answer; groups first, then the gateway's order. */
export function modelsFromGateway(body: unknown): Model[] {
  const rows = typeof body === "object" && body !== null && Array.isArray((body as Dict)["data"]) ? (body as Dict)["data"] as unknown[] : [];
  const models: Model[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const model = toModel(row as Dict);
    if (model !== null) models.push(model);
  }
  return [...models.filter((model) => model.group), ...models.filter((model) => !model.group)];
}
