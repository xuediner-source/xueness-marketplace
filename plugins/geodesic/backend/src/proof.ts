/**
 * Is it done? Often the screen says so itself: the box that was to be ticked is ticked, the field holds the words. Then
 * nobody has to ask the model once more, which takes as long as the work did.
 *
 * It must never call something done that is not, so it only says yes when every word of the request is accounted for by
 * what was pressed and typed, when every one of these lines shows its effect, and when nothing was refused or asked. A
 * request that wants to know something, that pays, sends or deletes, or that names anything that was not touched goes to the
 * model as before. (The idea is that of Freefall's table_proof.py; the rules are our own, for two languages.)
 */
import { kindOf } from "./asks.ts";
import { type Changes, loading, newDialog, unchanged } from "./changes.ts";
import { type Command, type Element, elementName, elementRole } from "./lines.ts";
import { plainName, stateOf } from "./named.ts";
import { strip } from "./pytext.ts";
import { risky } from "./risk.ts";
import type { Screen } from "./types.ts";

/** A line that ran, with the element it was for as it was then. */
export interface Ran { verb: string; element: Element | null; text: string; keys: readonly string[] }
export const ranOf = (command: Command): Ran => ({ verb: command.verb, element: command.args.element ?? null, text: ["el_type", "type"].includes(command.verb) ? String(command.args.text) : "", keys: command.verb === "press" ? command.args.keys as string[] : [] });

const PROVABLE = new Set(["el_press", "el_type", "el_focus", "type", "press"]);
/** Preparation: they put the caret somewhere or mark what is replaced. */
const PREPARES = (keys: readonly string[]): boolean => keys.join("+") === "tab" || keys.length === 2 && keys.includes("a") && (keys.includes("control") || keys.includes("cmd"));

const ON = /打开|开启|启用|勾选|勾上|选上|选中|\b(?:turn|switch)\s+on\b|\b(?:enable|check|tick)\b/iu, OFF = /关闭|关掉|关上|停用|禁用|取消|去掉|\b(?:turn|switch)\s+off\b|\b(?:disable|uncheck|untick)\b/iu;
/** Whoever wants to be told something needs an answer, not a press. */
const ASKS = /[?？]|吗|什么|哪|多少|几[个种样次]|怎么|如何|为什么|是不是|有没有|看看|看一下|告诉|说说|总结|解释|比较|最|\b(?:what|which|how|why|when|where|who|tell|show me|summari[sz]e|explain|compare|cheapest|best|most|least)\b/iu;
/** Words that only hold the sentence together, and verbs whose object is what counts. The longest come first. */
const GLUE_ZH = ["请帮我", "帮我把", "帮我", "帮忙", "麻烦你", "麻烦", "劳驾", "拜托", "测地线", "替我", "给我", "请", "把", "将", "然后再", "然后", "接着", "之后", "并且", "以及", "最后", "首先", "先", "再", "并", "和", "跟", "就行了", "就行", "就好", "即可", "谢谢",
  "点击一下", "点击", "单击", "点一下", "点开", "点", "按一下", "按下", "按", "选择", "选中", "选一下", "选上", "选", "取消勾选", "勾选", "勾上", "打开", "开启", "启用", "关闭", "关掉", "关上", "停用", "禁用", "取消", "切换到", "切到", "切换", "进入",
  "输入", "键入", "填写", "填上", "填入", "填", "写上", "写入", "写", "改成", "改为", "换成", "换为", "设置为", "设置成", "设为", "设成", "搜索一下", "搜索", "搜一下", "搜", "查找", "查一下", "找一下", "找", "回车",
  "按钮", "按键", "链接", "选项", "标签页", "标签", "菜单", "图标", "开关", "输入框", "搜索框", "文本框", "框", "栏", "里面", "里", "中", "上面", "上", "在", "到", "去", "一下", "一个", "这个", "那个", "这", "那", "的", "了", "吧", "呢", "啊", "呀", "嘛", "哦", "你", "我", "也", "都", "开", "关", "键"];
const GLUE_EN = new Set("a an the and or then also now please just into in on onto of for to from with by at it its this that my me you your up type typed enter write put press hit click tap choose pick select open go search find look use make set change turn switch enable disable check uncheck tick untick fill button field box link tab option menu item checkbox toggle icon page bar text off can could would".split(" "));

/** The request without everything that was pressed, typed or shown as the place where it happened. */
function left(request: string, said: readonly string[], places: readonly string[]): string {
  let rest = ` ${request.normalize("NFKC").toLowerCase()} `;
  const drop = (word: string): void => { const w = strip(word.normalize("NFKC").toLowerCase()); if (w) rest = rest.replaceAll(w, " "); };
  for (const word of [...said].filter(Boolean).sort((a, b) => b.length - a.length)) drop(word);
  // "in the settings", "在设置里": where it was, when the window or its heading says the same.
  for (const place of places) for (const form of [`在${place}里面`, `在${place}里`, `在${place}中`, `在${place}上`, `去${place}里面`, `去${place}里`, `${place}里面`, `${place}里`, `in the ${place}`, `in ${place}`]) drop(form);
  for (const word of GLUE_ZH) rest = rest.replaceAll(word, " ");
  return rest.split(/[^\p{L}\p{N}]+/u).filter((word) => word && !GLUE_EN.has(word)).join(" ");
}

export interface Case { request: string; /** Everything that ran for this request, and the lines of the last turn among it. */ ran: readonly Ran[]; last: readonly Ran[]; before: Screen; after: Screen; changes: Changes }
/** Null when the screen proves that the request is done, else what is missing (for tests and the record). */
export function missing({ request, ran, last, before, after, changes }: Case): string | null {
  if (!last.length) return "nothing ran";
  if (ASKS.test(request)) return "it asks something";
  if (risky(request)) return "it sends, pays or deletes";
  if (ran.some((row) => !PROVABLE.has(row.verb))) return "a line without an element";
  const acts = last.filter((row) => row.verb !== "el_focus" && !(row.verb === "press" && PREPARES(row.keys)));
  if (!acts.length) return "only preparation ran";
  if (acts.some((row) => row.verb === "press" && row.keys.join() !== "return")) return "a key that may do anything";
  if (after.window.id !== before.window.id) return "another window";
  if (loading(after, before)) return "it is still loading";
  if (newDialog(after, before)) return "a dialog opened";
  if (unchanged(changes)) return "nothing changed";
  const now = (el: Element): Element | undefined => after.elements.find((other) => el.rid && other.rid === el.rid) ?? after.elements.find((other) => elementRole(other) === elementRole(el) && !!elementName(el) && elementName(other) === elementName(el));
  let words = "", wrote: Element | null = null;
  for (const [at, row] of ran.entries()) {
    const el = row.element, sent = ran.slice(at + 1).some((next) => next.verb === "el_press" || next.verb === "press" && !PREPARES(next.keys));
    if (row.verb === "el_focus") { wrote = el; continue; }
    if (row.verb === "el_type" || row.verb === "type") {
      if (el) wrote = el;
      const there = wrote ? now(wrote) : undefined;
      words += ` ${row.text}`;
      // The field holds it, or it was sent off and stands somewhere else now.
      if (there && String(there.value ?? "").includes(strip(row.text))) continue;
      if (sent && [...changes.added, ...changes.changed.map(({ to }) => to)].some((other) => elementName(other).includes(strip(row.text)))) continue;
      return "a field does not hold what was typed";
    }
    if (row.verb === "el_press" && el) {
      const was = stateOf(el), is = now(el) ? stateOf(now(el)!) : null;
      if (was === null) continue;
      if (is === null || is === was && elementRole(el) === "checkbox") return "a switch did not move";
      if (is === false && !OFF.test(request) || is === true && OFF.test(request) && !ON.test(request)) return "a switch went the other way";
    }
  }
  // Words that were typed and not sent off are the end only where nothing was to follow.
  if (/搜|查找|找|search|find|look up/iu.test(request) && words && !ran.some((row, at) => (row.verb === "el_press" || row.verb === "press" && row.keys.join() === "return") && ran.slice(0, at).some((typed) => typed.text))) return "nothing was sent off";
  // A press of a plain button has to show in the page itself, not only in the keyboard focus.
  const said = ran.flatMap((row) => [row.element ? elementName(row.element) : "", row.text]), places = [after.window.title.split(/ [-–—|·] /u)[0]!, ...after.elements.filter((el) => el.page && kindOf(el) === "text").slice(0, 3).map(elementName)].map((name) => strip(name).toLowerCase()).filter((name) => name && name.length <= 20);
  const rest = left(request, said, places);
  return rest ? `not touched: ${rest}` : null;
}

const WANTS_TO_KNOW = /找|查|搜|读|念|\b(?:find|search|look|read|check)\b/iu, WENT_WRONG = /失败|错误|出错|无效|不正确|不能为空|必填|请输入|请选择|未找到|找不到|\b(?:error|failed|failure|invalid|required|incorrect|not found|try again)\b/iu;
/**
 * The model wrote the whole way beforehand, step by step by name, and that it is done then. Every step was found on the real
 * screen and ran. That is enough where nothing was to be read, nothing is at stake and nothing on the screen speaks against it.
 */
export function follows({ request, before, after, changes }: Pick<Case, "request" | "before" | "after" | "changes">): boolean {
  return !ASKS.test(request) && !WANTS_TO_KNOW.test(request) && !risky(request) && !unchanged(changes) && !loading(after, before) && !newDialog(after, before) && ![...changes.added, ...changes.changed.map(({ to }) => to)].some((el) => WENT_WRONG.test(elementName(el)));
}

/** What was done, for the person, in the language they asked in. */
export function told(request: string, ran: readonly Ran[]): string {
  const zh = /\p{Script=Han}/u.test(request), parts: string[] = [];
  for (const row of ran) {
    const name = row.element ? elementName(row.element) : "", state = row.element && row.verb === "el_press" ? stateOf(row.element) : null;
    if (row.verb === "el_press") parts.push(state !== null && elementRole(row.element!) === "checkbox" ? zh ? `${state ? "关掉" : "打开"}了「${name}」` : `turned ${state ? "off" : "on"} “${name}”` : zh ? `按了「${name}」` : `pressed “${name}”`);
    else if (row.verb === "el_type" || row.verb === "type") parts.push(zh ? name ? `在「${name}」里填了「${row.text}」` : `输入了「${row.text}」` : name ? `put “${row.text}” into “${name}”` : `typed “${row.text}”`);
    else if (row.verb === "press" && row.keys.join() === "return") parts.push(zh ? "按了回车" : "pressed Enter");
  }
  const text = [...new Set(parts)].join(zh ? "，" : ", ");
  return zh ? `好了，${text}` : text ? `Done: ${text}` : "Done";
}
export const same = (a: string, b: string): boolean => plainName(a) === plainName(b);
