/** Which tools a bot may use. Xueness's own permissions come on top: a right never makes something possible that they forbid. */
import type { Area, Bot, ToolRow } from "./types.ts";

const OWNERS: Readonly<Record<string, Area>> = Object.freeze({
  files: "files", native_ops: "files", office: "files", shell: "commands", colab: "commands", remote: "commands", network: "web", browser: "browser", os_cua: "computer", mcp: "connectors", subagents: "helpers", swarm: "helpers", workflows: "helpers",
});
/** The area a tool belongs to; null for what every conversation has (asking, plans, memory, reading files). */
export function areaOf(tool: ToolRow): Area | null {
  if (tool.name.startsWith("mcp__")) return "connectors";
  if (tool.name === "start_sub_session") return "helpers";
  const area = OWNERS[tool.owner] ?? null;
  // Reading its folder is always fine; the right is about changing something there. Workflows also run commands.
  if (area === "files" && !["write", "edit", "exec"].includes(tool.gate)) return null;
  if (tool.owner === "workflows" && tool.name.startsWith("background_")) return "commands";
  // A picture made on this computer is a file; anything else a plugin brings goes by how Xueness gates it.
  return area ?? (tool.gate === "exec" ? "commands" : tool.gate === "write" || tool.gate === "edit" ? "files" : null);
}
/** `mcp__server__tool`: the server it belongs to. */
export const serverOf = (name: string): string | null => /^mcp__(.+?)__/.exec(name)?.[1] ?? null;
const same = (a: string, b: string): boolean => a.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase() === b.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase();

const OWN = "ensemble";
/** Why a bot may not use this tool, or null. */
export function refusal(bot: Bot, tool: ToolRow): "never" | "server" | null {
  if (tool.owner === OWN) return null;
  const area = areaOf(tool);
  if (area && bot.rights[area] === "never") return "never";
  // A swarm or a workflow writes files and runs commands of its own, under rules this bot's rights do not reach.
  if ((tool.owner === "swarm" || tool.owner === "workflows") && (bot.rights.commands === "never" || bot.rights.files === "never")) return "never";
  const server = area === "connectors" ? serverOf(tool.name) : null;
  return server && bot.servers && !bot.servers.some((id) => same(id, server)) ? "server" : null;
}
/** Work that goes on when nobody looks, or in another bot's name, is agreed to every time, whatever the bot may do besides. */
const EVERY_TIME: readonly string[] = ["bot_routine", "bot_ask"];
/** Works the person's own screen: only where they switched it on. */
export const SCREEN_TOOL = "bot_geodesic";
/**
 * The rules for one run: tools that need no question, tools that always do, and tools that are not there at all.
 * `alone`: nobody is talking with it, a routine or another bot started this. Then it asks before it takes the mouse.
 */
export function rulesFor(bot: Bot, tools: readonly ToolRow[], alone = false): { allow: string[]; ask: string[]; disallow: string[] } {
  const allow: string[] = [], disallow: string[] = [];
  for (const tool of tools) {
    if (refusal(bot, tool) || tool.name === SCREEN_TOOL && !bot.geodesic) { disallow.push(tool.name); continue; }
    const area = areaOf(tool);
    if ((area === "files" || area === "web") && bot.rights[area] === "free" && tool.gate !== "exec") allow.push(tool.name);
  }
  return { allow, ask: [...EVERY_TIME, ...(alone && bot.geodesic ? [SCREEN_TOOL] : [])], disallow };
}
