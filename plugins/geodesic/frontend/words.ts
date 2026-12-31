/** Both languages side by side, and what a command line means in words a person uses. */
import { useLocale } from "@xueness/host";
import type { Ending, LineState, LogRow, Phase, Question } from "./api";

export type L = (zh: string, en: string) => string;
export function useTr(): { english: boolean; l: L } {
  const english = useLocale() === "en";
  return { english, l: (zh, en) => english ? en : zh };
}

const KEYS: Record<string, [string, string]> = {
  control: ["Ctrl", "Ctrl"], option: ["Alt", "Alt"], shift: ["Shift", "Shift"], cmd: ["Win", "Win"], return: ["回车", "Enter"], escape: ["Esc", "Esc"], delete: ["退格", "Backspace"], forwarddelete: ["Delete", "Delete"],
  space: ["空格", "Space"], tab: ["Tab", "Tab"], up: ["↑", "↑"], down: ["↓", "↓"], left: ["←", "←"], right: ["→", "→"], pageup: ["上一页键", "Page Up"], pagedown: ["下一页键", "Page Down"], home: ["Home", "Home"], end: ["End", "End"],
};
const ALIASES: Record<string, string> = { ctrl: "control", alt: "option", win: "cmd", enter: "return", esc: "escape", backspace: "delete", del: "forwarddelete" };
const MAC_KEYS: Record<string, string> = { cmd: "⌘", option: "⌥", control: "⌃", delete: "⌫" };
export function keyNames(combo: string, l: L, mac = false): string {
  return combo.split("+").map((part) => {
    const name = ALIASES[part.trim().toLowerCase()] ?? part.trim().toLowerCase();
    if (mac && MAC_KEYS[name]) return MAC_KEYS[name];
    return KEYS[name] ? l(...KEYS[name]) : name.length === 1 ? name.toUpperCase() : name.replace(/^f(\d+)$/, "F$1");
  }).join(" + ");
}

const unquote = (text: string): string => { const found = /"((?:[^"\\]|\\.)*)"/.exec(text)?.[1]; return found === undefined ? "" : found.replace(/\\n/g, " ⏎ ").replace(/\\t/g, " ⇥ ").replace(/\\(["\\])/g, "$1"); };
/** The name in `press #5 (button "Search")`, and what kind of thing it is. */
function target(row: Pick<LogRow, "text" | "what">): { kind: string; name: string } {
  const found = /\((\S+)(?: (?:in )?("(?:[^"\\]|\\.)*"))?\)$/.exec(row.what ?? "");
  return { kind: found?.[1] ?? "", name: found?.[2] ? unquote(found[2]) : "" };
}
const clip = (text: string, n = 60): string => text.length > n ? `${text.slice(0, n - 1)}…` : text;

export function lineWords(row: Pick<LogRow, "text" | "what">, l: L, mac = false): string {
  const [verb = "", ...rest] = row.text.split(" "), tail = rest.join(" "), { name } = target(row), on = name ? l(`「${clip(name)}」`, `"${clip(name)}"`) : "", text = clip(unquote(tail), 80);
  switch (verb) {
    case "press": return tail.startsWith("#") ? on ? l(`按${on}`, `Press ${on}`) : l("按一个没有名字的按钮", "Press an unnamed control") : l(`按 ${keyNames(tail, l, mac)}`, `Press ${keyNames(tail, l, mac)}`);
    case "focus": return l(`把光标放到${on || "一个输入框"}`, `Put the cursor in ${on || "a field"}`);
    case "fill": return l(`把${on || "这一栏"}填成「${text}」`, `Fill ${on || "the field"} with "${text}"`);
    case "type": return tail.startsWith("#") && on ? l(`在${on}里输入「${text}」`, `Type "${text}" into ${on}`) : l(`输入「${text}」`, `Type "${text}"`);
    case "click": return / right/.test(tail) ? l(`右键点${on || "画面上的一处"}`, `Right-click ${on || "a place in the picture"}`) : l(`点${on || "画面上的一处"}`, `Click ${on || "a place in the picture"}`);
    case "double": return l(`双击${on || "画面上的一处"}`, `Double-click ${on || "a place in the picture"}`);
    case "move": return l("移动鼠标", "Move the pointer");
    case "drag": return l(`拖动${on}`, `Drag ${on}`.trim());
    case "scroll": { const dy = Number(rest[3]), dx = Number(rest[2]); return dy > 0 ? l("向下滚动", "Scroll down") : dy < 0 ? l("向上滚动", "Scroll up") : dx > 0 ? l("向右滚动", "Scroll right") : l("向左滚动", "Scroll left"); }
    case "hold": return tail.startsWith("mouse") ? l("按住鼠标", "Hold the mouse button") : l(`按住 ${keyNames(tail, l, mac)}`, `Hold ${keyNames(tail, l, mac)}`);
    case "release": return tail.startsWith("mouse") ? l("松开鼠标", "Release the mouse button") : tail === "all" ? l("全部松开", "Release everything") : l(`松开 ${keyNames(tail, l, mac)}`, `Release ${keyNames(tail, l, mac)}`);
    case "open": return l(`打开「${text}」`, `Open "${text}"`);
    case "inspect": return l("放大看一处", "Look closer at one place");
    default: return row.text;
  }
}

const ASKS: Record<string, [string, string]> = {
  payment: ["要付款吗？", "Pay?"], credentials: ["要登录或填账号吗？", "Sign in or enter an account?"], signature: ["要替你签名吗？", "Sign for you?"], sends: ["要发送吗？", "Send?"], deletes: ["要删除吗？", "Delete?"],
  risky: ["这一步可能收不回来，要做吗？", "This may not be undoable. Go on?"], power: ["要锁屏、关机或强制退出吗？", "Lock, shut down or force quit?"], closes: ["要关掉吗？没保存的内容会丢", "Close it? Unsaved work would be lost"],
  "run-box": ["要打开「运行」吗？", "Open Run?"], "return-sends": ["按回车可能会发出去，要按吗？", "Return may send it. Press it?"], "return-runs": ["按回车会执行这一行，要按吗？", "Return runs this line. Press it?"], "line-breaks": ["这段字里有回车，可能会发出去，要输入吗？", "This text presses Return and may send. Type it?"],
};
export const askWords = (question: Pick<Question, "why">, l: L): string => l(...(ASKS[question.why ?? ""] ?? ["拿不准这一步，要做吗？", "Not sure about this step. Go on?"]));
/** What the question is about, without the English description around the name. */
export function askedThing(question: Question, l: L): string {
  const inside = /^(\S+) "((?:[^"\\]|\\.)*)"(?: (?:in|under) "((?:[^"\\]|\\.)*)")?/.exec(question.what);
  if (!inside) return lineWords({ text: question.line, what: question.line }, l);
  return inside[3] ? l(`「${inside[2]}」，它说：${inside[3]}`, `"${inside[2]}", which says: ${inside[3]}`) : l(`「${inside[2]}」`, `"${inside[2]}"`);
}

const REFUSED: Record<string, [string, string]> = {
  password: ["密码由你自己输", "Passwords are yours to type"], shell: ["这是危险命令，不打", "A dangerous command; not typed"], "power-unasked": ["你没说要锁屏或关机，不做", "You did not ask to lock or shut down"], teaching: ["教的时候不动手", "Not done while teaching"], "start-menu": ["不开开始菜单，它会挡住窗口", "The Start menu stays shut; it would cover the window"], changed: ["画面变了，没按", "The screen changed; not pressed"],
};
/** How a line ended when nothing went wrong and still something has to be said. */
function besides(row: LogRow, l: L): string | null {
  const { detail = "" } = row;
  if (detail.startsWith("as:")) { const name = detail.slice(3); return l(`其实是 ${name}`, `it is ${name}`); }
  if (detail === "unchanged") return l("做了，画面没变", "done, and nothing changed");
  if (detail === "same") return l("和刚才同一条命令，画面没变，没再做", "the same command as before and nothing had changed, so not again");
  if (detail === "os_cua_element_changed") return l("名字刚变了，没按", "its name has just changed, so not pressed");
  if (detail === "missing") return row.state === "skipped" ? l("刚才就打不开，没再试", "it did not open before, so not again") : l("这台电脑上没有叫这个名字的", "nothing on this computer has that name");
  return detail === "said" ? l("你说了别的话，没做", "you said something else, so not done") : null;
}
export function stateWords(row: LogRow, l: L): string {
  const more = besides(row, l);
  if (more) return more;
  const words: Record<LineState, string> = { running: l("正在做", "Doing it"), done: "", failed: l("没做成", "Did not work"), asking: l("等你回答", "Waiting for you"), refused: l("没做", "Not done"), declined: l("你说不要", "You said no"), skipped: l("跳过了", "Skipped") };
  const reason = REFUSED[row.why ?? ""] ?? REFUSED[row.detail ?? ""];
  return row.state === "refused" || row.state === "failed" ? reason ? l(...reason) : words[row.state] : row.state ? words[row.state] : "";
}
export const phaseWords = (phase: Phase, l: L): string => ({ trying: l("第一次用这个模型，先看它指得准不准", "First time with this model: seeing how well it points"), reading: l("在看窗口", "Looking at the window"), thinking: l("模型在写下一步", "The model writes the next step"), acting: l("在操作", "Working"), waiting: l("等你回答", "Waiting for you"), over: "" })[phase];
/** Why it stopped by itself: the command, and that it changed nothing. */
export const stuckWords = (outcome: { line?: string; times?: number; refused?: boolean; missing?: boolean; circling?: boolean }, l: L, mac = false): string | null => outcome.circling ? l(`试了 ${outcome.times ?? 6} 次不同的做法，画面还是回到老样子，先停下了。换个说法，或者说得具体一点。`, `It tried ${outcome.times ?? 6} different ways and the window came back to the same state each time, so it stopped. Say it another way, or more exactly.`) : outcome.line && outcome.missing ? l(`${lineWords({ text: outcome.line, what: outcome.line }, l, mac)}：这台电脑上没有叫这个名字的，先停下了。说一下它的准确名字，或者给网址。`, `${lineWords({ text: outcome.line, what: outcome.line }, l, mac)}: nothing on this computer has that name, so it stopped. Give its exact name, or an address.`) : outcome.line && outcome.refused ? l(`「${lineWords({ text: outcome.line, what: outcome.line }, l, mac)}」不能做，它还是写了 ${outcome.times ?? 3} 次，先停下了。`, `“${lineWords({ text: outcome.line, what: outcome.line }, l, mac)}” is not allowed, and it came ${outcome.times ?? 3} times all the same, so it stopped.`) : outcome.line ? l(`「${lineWords({ text: outcome.line, what: outcome.line }, l, mac)}」写了 ${outcome.times ?? 2} 次，画面都没变，先停下了。换个说法，或者说得具体一点。`, `“${lineWords({ text: outcome.line, what: outcome.line }, l, mac)}” came ${outcome.times ?? 2} times and nothing on the screen changed, so it stopped. Say it another way, or more exactly.`) : null;
export const endWords = (ending: Ending, l: L, text = "?"): string => ending === "asks" && !/[?？]/.test(text) ? l("它停下来，跟你说一声", "It stopped to tell you this") : ({
  done: l("做完了", "Done"), answered: l("讲完了", "Explained"), asks: l("它有话问你", "It has a question for you"), stopped: l("已停下", "Stopped"), stuck: l("同一步重复了几次都没有变化，先停下了", "The same step changed nothing several times, so it stopped"),
  limit: l("步数用完了，先停下了", "The number of rounds ran out, so it stopped"), failed: l("没做成", "Did not work"),
})[ending];
export const problemWords = (code: string, message: string, l: L): string => code === "no_desktop" ? l("要在 Xueness 桌面版里用：网页版碰不到这台电脑。", "This needs the Xueness desktop app; the web page cannot reach this computer.")
  : code === "os_cua_off" ? l("先在插件管理里打开「OS Computer Use」。", "Turn on “OS Computer Use” in the plugin manager first.") : l(`这台电脑现在操作不了：${message}`, `This computer cannot be worked now: ${message}`);
