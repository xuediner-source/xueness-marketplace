/**
 * The user's own magpie, when this computer already has one.
 *
 * Two magpies side by side read the same agent sign-ins, count the same quotas
 * twice and each need their own keys and routing groups. So the plugin can use
 * the one that is there: Xueness then talks to its gateway like any other
 * client and never starts, stops, updates or configures it. Its settings file
 * is read for the port and never written (upstream docs/integrating.md).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { probeGateway } from "./client.ts";
import { ensureLayout, type Layout } from "./layout.ts";

const DEFAULT_PORT = 3425;
const FILE = "preferences.json";

export type Source = "own" | "system";
export interface Preferences {
  /** Unset until the user picks, or a first use found a magpie already running. */
  readonly source: Source | null;
  readonly autoUpdate: boolean;
  /** Where the user's magpie last answered. */
  readonly systemPort: number;
}
export interface SystemMagpie { readonly running: boolean; readonly installed: boolean; readonly version: string | null; readonly port: number }

const validPort = (value: unknown): number | null => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535 ? value : null;

export function readPreferences(layout: Layout): Preferences {
  let value: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(readFileSync(join(layout.root, FILE), "utf8")); if (typeof parsed === "object" && parsed !== null) value = parsed as Record<string, unknown>; } catch { /* never saved */ }
  const source = value["source"];
  return { source: source === "own" || source === "system" ? source : null, autoUpdate: value["autoUpdate"] !== false, systemPort: validPort(value["systemPort"]) ?? DEFAULT_PORT };
}

export function writePreferences(layout: Layout, preferences: Preferences): void {
  ensureLayout(layout);
  const path = join(layout.root, FILE);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(preferences, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/** The port the user's own magpie is set to: MAGPIE_ADDR, its settings file, its default. */
export function systemPort(env: NodeJS.ProcessEnv): number {
  const pinned = /:(\d{1,5})$/u.exec(env["MAGPIE_ADDR"] ?? "")?.[1];
  if (pinned !== undefined) return validPort(Number(pinned)) ?? DEFAULT_PORT;
  const configured = env["XDG_CONFIG_HOME"];
  const home = env["USERPROFILE"] || env["HOME"] || homedir();
  const config = configured !== undefined && isAbsolute(configured) ? configured : join(home, ".config");
  try { return validPort((JSON.parse(readFileSync(join(config, "magpie", "settings.json"), "utf8")) as Record<string, unknown>)["port"]) ?? DEFAULT_PORT; }
  catch { return DEFAULT_PORT; }
}

function installed(env: NodeJS.ProcessEnv): boolean {
  const home = env["USERPROFILE"] || env["HOME"] || homedir();
  const name = process.platform === "win32" ? "magpie.exe" : "magpie";
  const places = process.platform === "win32" ? [join(env["LOCALAPPDATA"] ?? join(home, "AppData", "Local"), "Programs", "magpie", name)]
    : process.platform === "darwin" ? ["/Applications/magpie.app", join(home, "Applications", "magpie.app")] : [];
  const path = Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "";
  return [...places, ...path.split(delimiter).filter(isAbsolute).map((directory) => join(directory, name))].some((file) => existsSync(file));
}

/** Look without touching: one request to the port it is set to. `ownPort` is never mistaken for it. */
export async function findSystem(env: NodeJS.ProcessEnv, ownPort: number): Promise<SystemMagpie> {
  const port = systemPort(env);
  const health = port === ownPort ? null : await probeGateway(port, 1500);
  return { running: health !== null, installed: health !== null || installed(env), version: health?.version ?? null, port };
}
