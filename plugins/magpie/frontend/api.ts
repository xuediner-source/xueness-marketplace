/**
 * Typed calls to the Xueness adapter routes the panel uses (see plugins/magpie/README.md). Managing providers,
 * keys, accounts and routing groups happens in magpie's own console, which the panel embeds.
 */
import { get, post } from "@xueness/host";

const BASE = "/api/magpie";

export type Status = {
  state: "stopped" | "starting" | "running" | "stopping" | "failed";
  version: string | null;
  bundledVersion: string;
  gatewayUrl: string;
  pid: number | null;
  startedAt: string | null;
  accountDiscovery: boolean;
  error: string | null;
  log: string[];
  /** Whose magpie is in use: the plugin's own copy, or the one installed on this computer. */
  source?: "own" | "system";
  system?: { running: boolean; installed: boolean; version: string | null };
  /** `programVersion` is what the next start of the plugin's copy runs. */
  update?: { available: string | null; checkedAt: string | null; updating: boolean; auto: boolean; error: string | null; programVersion: string };
};
export type SettingsPatch = { accountDiscovery?: boolean; source?: "own" | "system"; autoUpdate?: boolean; update?: "check" | "install" };
/** `profileId` is the composer id to select ("use in conversation"); `id` is magpie's own model id. */
export type Model = { id: string; name: string; provider: string | null; group: boolean; contextWindow: number | null; profileId: string };

type Signal = AbortSignal | undefined;

export const getStatus = (s?: Signal) => get<Status>(`${BASE}/status`, s);
export const startMagpie = (s?: Signal) => post<Status>(`${BASE}/start`, {}, s);
export const stopMagpie = (s?: Signal) => post<Status>(`${BASE}/stop`, {}, s);
export const restartMagpie = (s?: Signal) => post<Status>(`${BASE}/restart`, {}, s);
export const saveSettings = (patch: SettingsPatch, s?: Signal) => post<Status>(`${BASE}/settings`, patch, s);
/** magpie's own web console address (with its page key); starts magpie when it is stopped. */
export const getConsole = (s?: Signal) => get<{ url: string }>(`${BASE}/console`, s);
export type UsageTotals = { requests: number; inputTokens: number; outputTokens: number; cost: number | null; currency: string | null };
export type UsageReport = { period: string; totals: UsageTotals; byModel: (UsageTotals & { model: string })[] };
/** Today's requests, for how strong each provider's line is. Starts magpie when it is stopped, so ask only a running one. */
export const getUsage = (s?: Signal) => get<UsageReport>(`${BASE}/usage?period=today`, s);
/** One request under way. `provider` is null until magpie has chosen one. */
export type Flight = { id: string; agent: string | null; model: string | null; provider: string | null; phase: string | null; ms: number };
/** Asks no provider and never starts magpie. `supported` is false for a magpie that cannot say it. */
export const getFlights = (s?: Signal) => get<{ supported: boolean; flights: Flight[] }>(`${BASE}/flights`, s);
/** The models magpie offers; also refreshes the list the composer shows. */
export const getModels = (s?: Signal) => get<{ models: Model[] }>(`${BASE}/models`, s);
