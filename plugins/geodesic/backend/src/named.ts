/**
 * Requests that name what is on the screen: 「点一下查找」, 「在昵称里输入阿杰，然后保存」, "turn on dark mode". Whoever sees the
 * button needs no model to press it, so these are done at once. Only an element that goes by exactly that name counts, and
 * only when there is one; everything else, and whatever is left of the request, is for the model. The lines made here pass
 * the same gate as those of a model.
 */
import { isPassword, kindOf } from "./asks.ts";
import { sendsWords } from "./gate.ts";
import { type Element, elementName, elementRole, quote } from "./lines.ts";
import { length, strip } from "./pytext.ts";
import type { Screen } from "./types.ts";

export interface Wish { do: "press" | "on" | "off" | "type" | "set" | "search"; /** What it is called; empty for a search. */ name: string; text?: string; /** Only the name was said, no verb. */ bare?: boolean; /** The words it was read from. */ said: string }

const POLITE = /^(?:(?:嘿|嗨|喂)?[,，\s]*(?:测地线|xueness)[,，\s]*|请(?:你)?(?:再)?(?:帮我|帮忙|给我)?|(?:麻烦|劳驾|拜托)(?:你)?(?:帮我)?|(?:你)?(?:能不能|可不可以|能|可以)(?:帮我|帮忙|给我|替我)?|(?:我想|我要|想要)(?:你|让你)?(?:帮我)?|(?:再|先|顺便|最后|就)?(?:帮我|帮忙|替我|给我)|先|再|最后|please\s+|(?:can|could|would) you\s+(?:please\s+)?|now\s+|then\s+)/iu;
const TAIL = /(?:谢谢(?:你|您)?|好不好|行不行|好吗|可以吗|行吗|吗|呗|吧|啊|呀|哦|就行(?:了)?|就好(?:了)?|即可|了|\s+please|[，,。.!！~～\s])+$/iu;
/** Where one step ends and the next begins. */
const NEXT = /\s*(?:[，,；;。]\s*(?:然后|接着|之后|再|并且|并|and\s+then|then|and)?|然后(?:再)?|接着(?:再)?|之后(?:再)?|并且|(?:并|再)(?=点|按|选|输入|填|打开|关|勾|保存|提交|搜)|\s+and\s+then\s+|\s+then\s+)\s*/iu;
const KIND = "(?:那个|这个)?(?:按钮|按键|链接|选项|标签页|标签|菜单项?|图标|开关|复选框|勾选框|单选框)";
const FIELD = "(?:输入框|文本框|搜索框|框|栏|字段)", INSIDE = "(?:里面|里边|里头|里|中|上面?|那里|处|一栏)";
const EN_KIND = "(?:\\s+(?:button|link|tab|option|checkbox|check\\s+box|switch|toggle|menu(?:\\s+item)?|icon|setting))?";
const rule = (source: string): RegExp => new RegExp(`^(?:${source})$`, "iu");
type Read = (m: RegExpExecArray) => Omit<Wish, "said"> | null;
const press = (name: string): Omit<Wish, "said"> => ({ do: "press", name });
const RULES: readonly (readonly [RegExp, Read])[] = [
  // What goes into a field. Before the presses: "在搜索里输入点击" types 点击.
  [rule(`(?:在|往|到)(.+?)${FIELD}?${INSIDE}?(?:输入|键入|填上|填入|填写|填|写上|写入|写|打上|打)[:：]?\\s*(.+)`), (m) => ({ do: "type", name: m[1]!, text: m[2]! })],
  [rule(`(?:把|将)(.+?)${FIELD}?(?:改成|改为|换成|换为|设成|设为|设置成|设置为|填成|填为|调成|调到|选成|选为)[:：]?\\s*(.+)`), (m) => ({ do: "set", name: m[1]!, text: m[2]! })],
  [rule(`(.+?)${FIELD}?(?:改成|改为|换成|设成|设为|设置成|设置为|填写|填|写)[:：]?\\s*(.+)`), (m) => ({ do: "set", name: m[1]!, text: m[2]! })],
  [rule("(?:type|enter|write|put)\\s+(.+?)\\s+(?:in|into|in\\s+to)\\s+(?:the\\s+)?(.+?)(?:\\s+(?:field|box|bar))?"), (m) => ({ do: "type", name: m[2]!, text: m[1]! })],
  [rule("(?:set|change)\\s+(?:the\\s+)?(.+?)\\s+to\\s+(.+)"), (m) => ({ do: "set", name: m[1]!, text: m[2]! })],
  // "保存按一下", before the searches: "查找按一下" is the button.
  [rule(`([^把将].{0,15}?)${KIND}?(?:点一下|按一下|点开)`), (m) => press(m[1]!)],
  // Searching: into the one search field there is.
  [rule("(?:搜索一下|搜索|搜一下|搜一搜|搜|查找一下|查找)[:：]?\\s*(.+)"), (m) => ({ do: "search", name: "", text: m[1]! })],
  [rule("search(?:\\s+for)?\\s+(.+)"), (m) => ({ do: "search", name: "", text: m[1]! })],
  // "找" may be anything; only a bare word after it is one to search for.
  [rule("(?:查一下|找一下|找一找|找)[:：]?\\s*([^的在里上中我你他她它出到个一]{1,8})"), (m) => ({ do: "search", name: "", text: m[1]! })],
  [rule("(?:look\\s+up|find)\\s+(\\S+(?:\\s+\\S+)?)"), (m) => ({ do: "search", name: "", text: m[1]! })],
  // On and off.
  [rule(`(?:把|将)(.+?)${KIND}?(?:打开|开启|开开|开|勾上|勾选上?|选上|选中)`), (m) => ({ do: "on", name: m[1]! })],
  [rule(`(?:把|将)(.+?)${KIND}?(?:关掉|关闭|关上|关了|关|取消勾选|去掉勾|不勾)`), (m) => ({ do: "off", name: m[1]! })],
  [rule(`(?:打开|开启|启用|勾选|勾上|选上)(?:一下)?(.+?)${KIND}?`), (m) => ({ do: "on", name: m[1]! })],
  [rule(`(?:关闭|关掉|关上|停用|禁用|取消勾选|取消)(?:一下)?(.+?)${KIND}?`), (m) => ({ do: "off", name: m[1]! })],
  [rule(`(?:turn|switch)\\s+on\\s+(?:the\\s+)?(.+?)${EN_KIND}|(?:enable|check|tick)\\s+(?:the\\s+)?(.+?)${EN_KIND}|(?:turn|switch)\\s+(?:the\\s+)?(.+?)${EN_KIND}\\s+on`), (m) => ({ do: "on", name: (m[1] ?? m[2] ?? m[3])! })],
  [rule(`(?:turn|switch)\\s+off\\s+(?:the\\s+)?(.+?)${EN_KIND}|(?:disable|uncheck|untick)\\s+(?:the\\s+)?(.+?)${EN_KIND}|(?:turn|switch)\\s+(?:the\\s+)?(.+?)${EN_KIND}\\s+off`), (m) => ({ do: "off", name: (m[1] ?? m[2] ?? m[3])! })],
  // Pressing.
  [rule(`(?:把|将)(.+?)${KIND}?(?:点一下|点开|点了|按一下|按下去?)`), (m) => press(m[1]!)],
  [rule(`(?:点击|单击|点一下|点下|点开|点|按一下|按下|按|选择|选中|选一下|选|进入|切换到|切到|去到?|到)(?:一下)?(.+?)${KIND}?(?:页面|${INSIDE})?`), (m) => press(m[1]!)],
  [rule(`(?:click|press|tap|hit|select|choose|pick|open|go\\s+to)(?:\\s+on)?\\s+(?:the\\s+)?(.+?)${EN_KIND}`), (m) => press(m[1]!)],
];
/** Words that mean a place of the moment, a number or a choice: a model has to look. */
const VAGUE = /^(?:它|他|她|这|那|这个|那个|这里|那里|第.+个|最.+|所有.*|全部.*|任意.*|随便.*|哪.*|什么.*|(?:上|下)一[个页].*|it|this|that|here|there|them|all.*|any.*|every.*|first.*|second.*|third.*|last.*|next.*|the\s+\w+\s+one)$/iu;
const OPEN_QUOTE = "\"'“‘「『《", CLOSE_QUOTE = "\"'”’」』》";
const unquote = (text: string): string => { const s = strip(text), at = OPEN_QUOTE.indexOf(s[0] ?? " "); return at >= 0 && s.length > 2 && (s.at(-1) === CLOSE_QUOTE[at] || s.at(-1) === s[0]) ? s.slice(1, -1) : s; };
const MOST_STEPS = 8;

/** One step in words: what it wants, or null when it is no plain sentence of this kind. */
function wishOf(clause: string): Wish | null {
  let said = strip(clause);
  for (let old = ""; old !== said;) { old = said; said = strip(said.replace(POLITE, "")); }
  // What is typed keeps its words to the last: only the marks of the sentence go.
  const bare = strip(said.replace(TAIL, ""));
  for (const [pattern, read] of RULES) {
    const typed = /输入|键入|填|写|type|enter/iu.test(pattern.source), found = pattern.exec(typed ? strip(said.replace(/[。.!！]+$/u, "")) : bare), wish = found && read(found);
    if (!wish) continue;
    const name = unquote(wish.name), text = wish.text === undefined ? undefined : unquote(typed ? wish.text : wish.text.replace(TAIL, ""));
    if (wish.do !== "search" && (!name || length(name) > 40 || VAGUE.test(name)) || text !== undefined && (!text || length(text) > 500)) return null;
    // "找最便宜的" is a question, not words for a search field.
    if (wish.do === "search" && (VAGUE.test(text!) || length(text!) > 30 || /[?？]|哪|什么|多少|怎么|有没有|最|便宜|\b(?:which|what|how|where|cheapest|best|in|on|at|from|the|my|this|that)\b/iu.test(text!))) return null;
    return { do: wish.do, name, ...(text !== undefined ? { text } : {}), said: strip(clause) };
  }
  // "…，然后保存": the name of the button and nothing else.
  return bare && length(bare) <= 12 && !VAGUE.test(bare) && !/[?？\s的最找搜帮把将在给这那个]/u.test(bare) ? { do: "press", name: unquote(bare), bare: true, said: strip(clause) } : null;
}
/** "去设置里把语言改成…": first there, then the rest. */
const THERE = /^((?:请|帮我|请帮我|麻烦)?(?:去到?|到|进入?|打开)[^，,。；;把将]{1,12}?)(?:里面|里边|里|中)(?=把|将|点|按|选|找|搜|输入|填|打开|关)/u;
/** The steps of a request, as far as they are plain; `rest` is what is left for the model, "" when it is all of it. */
export function wishesOf(request: string): { wishes: Wish[]; rest: string } {
  const text = strip(request).replace(THERE, "$1，"), wishes: Wish[] = [];
  if (!text || length(text) > 400 || text.includes("\n")) return { wishes, rest: text };
  // Words in quotes are one piece, whatever stands in them.
  const kept: string[] = [], parts = text.replace(/"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』/gu, (quoted) => { kept.push(quoted); return `\u0001${kept.length - 1}\u0002`; }).split(NEXT).map((part) => part.replace(/\u0001(\d+)\u0002/gu, (_all, n) => kept[Number(n)]!)).filter((part) => strip(part));
  for (const [at, part] of parts.entries()) {
    // "…，谢谢" asks for nothing more.
    if (at && !strip(part.replace(TAIL, ""))) continue;
    const wish = at < MOST_STEPS ? wishOf(part) : null;
    if (!wish) return { wishes, rest: parts.slice(at).join("，") };
    wishes.push(wish);
  }
  return { wishes, rest: "" };
}

/** A name as it is compared: no spaces, no marks around it, no hint of its shortcut, no count behind it ("Issues (628)"). */
export const plainName = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/\s*[([]\s*[\d.,]+\s*[km万千+]*\s*[)\]]\s*$/u, "").replace(/\s*\((?:&?[a-z]|(?:ctrl|alt|shift|cmd|⌘|⌥|⇧|⌃)[^)]*|f\d+)\)/giu, "").replace(/&(?=\S)/gu, "").replace(/[\s"'“”‘’「」『』《》:：.。…!！?？,，>›»*]+/gu, "");
const inside = (outer: Element, inner: Element): boolean => !!outer.box && !!inner.point && inner.point.x >= outer.box.x && inner.point.x < outer.box.x + outer.box.w && inner.point.y >= outer.box.y && inner.point.y < outer.box.y + outer.box.h;
type Fit = (el: Element) => boolean;
const usable: Fit = (el) => !!el.point && el.enabled !== false && !isPassword(el);
const pressable: Fit = (el) => usable(el) && ["press", "nav"].includes(kindOf(el)), field: Fit = (el) => usable(el) && kindOf(el) === "field" && elementRole(el) !== "document";

/** The one element that goes by this name; null when there is none, or more than one that is not the same thing. */
export function named(screen: Screen, name: string, fit: Fit): Element | null {
  const wanted = plainName(name);
  if (!wanted) return null;
  let found = screen.elements.filter((el) => fit(el) && plainName(elementName(el)) === wanted);
  // What the page shows comes before the buttons of the browser around it, and a dialog before what lies under it.
  for (const first of [(el: Element) => !!el.dialog, (el: Element) => !!el.page]) if (found.some(first)) found = found.filter(first);
  if (found.length < 2) return found[0] ?? null;
  // A row and the link in it: one thing, and the inner one is what is pressed.
  // The link itself comes before the row, however the two lie: a press beside the words of a row often does nothing.
  const size = (el: Element): number => el.box ? el.box.w * el.box.h : Infinity, row = (el: Element): number => ROWS.has(elementRole(el)) ? 1 : 0, [least] = [...found].sort((a, b) => row(a) - row(b) || size(a) - size(b));
  return found.every((other) => other === least || inside(other, least!)) ? least! : null;
}
const ROWS = new Set(["listitem", "dataitem", "treeitem", "row", "cell"]);
const SEARCHES = /搜索|搜尋|搜一搜|查找|检索|\bsearch\b|^find\b/iu;
/** The one place to search in: the page's own, not the address bar. */
function searchField(screen: Screen): Element | null {
  const paged = screen.elements.some((el) => el.page), all = screen.elements.filter((el) => field(el) && (!paged || el.page) && (elementRole(el) === "searchfield" || SEARCHES.test(elementName(el).trim())));
  if (all.length) return all.length === 1 ? all[0]! : null;
  // Often it has no name at all. Then it is the only field of a page on which nothing sends words to somebody.
  const only = screen.elements.filter((el) => field(el) && el.page);
  return only.length === 1 && !elementName(only[0]!) && !sendsWords(screen.elements) ? only[0]! : null;
}
/** A field one only chooses in, as against one that takes text. */
const chooses = (el: Element): boolean => elementRole(el) === "combobox" && el.expanded !== undefined || elementRole(el) === "popupbutton";
export const stateOf = (el: Element): boolean | null => el.toggle === "on" ? true : el.toggle === "off" ? false : typeof el.selected === "boolean" && ["radiobutton", "tabitem", "checkbox"].includes(elementRole(el)) ? el.selected : null;

const FRAME = /^(?:close|minimi[sz]e|maximi[sz]e|restore|关闭|關閉|最小化|最大化|还原|還原|后退|前进|刷新|back|forward|refresh|reload)$/iu;
export interface Step { /** The lines for it, one after the other; a second one is written for the screen after the first. */ line: string; element: Element; /** It is that way already. */ already?: boolean; /** A list opens first, and this is chosen in it. */ then?: string }
/** What to do for a wish on this screen, or null: then the model takes it. */
export function stepsFor(wish: Wish, screen: Screen): Step[] | null {
  const line = (verb: string, el: Element, text?: string): Step => ({ line: `${verb} #${el.n}${text === undefined ? "" : ` ${quote(text)}`}`, element: el });
  switch (wish.do) {
    case "search": {
      const el = searchField(screen);
      return el ? [line("fill", el, wish.text!), { line: "press return", element: el }] : null;
    }
    case "type": case "set": {
      const el = named(screen, wish.name, field);
      if (!el) return null;
      if (chooses(el)) return wish.do === "set" ? plainName(String(el.value ?? "")) === plainName(wish.text!) ? [{ ...line("press", el), already: true }] : [{ ...line("press", el), then: wish.text! }] : null;
      return [line(wish.do === "set" ? "fill" : "type", el, wish.text!)];
    }
    case "on": case "off": {
      const el = named(screen, wish.name, pressable), state = el ? stateOf(el) : null;
      // "打开设置" of something that has no state is a press; "关闭设置" of such a thing is not.
      if (!el || state === null && wish.do === "off") return null;
      return [{ ...line("press", el), ...(state === (wish.do === "on") ? { already: true } : {}) }];
    }
    // A name alone never means the frame of the window: "关闭" may be anything.
    default: { const el = wish.bare ? named(screen, wish.name, (one) => pressable(one) && !FRAME.test(elementName(one).trim())) : named(screen, wish.name, pressable) ?? named(screen, wish.name, field); return el ? [line(kindOf(el) === "field" && !chooses(el) ? "focus" : "press", el)] : null; }
  }
}
/** The entry to choose in a list that is open now. */
export const choiceIn = (screen: Screen, text: string): Element | null => named(screen, text, (el) => usable(el) && ["listitem", "menuitem", "radiobutton", "treeitem", "dataitem"].includes(elementRole(el)));
