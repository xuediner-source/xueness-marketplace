/** The same instant commands said in Chinese. Speech recognition writes full stops, particles and traditional characters as it likes; what remains has to be the whole sentence. */
import { parseCombo } from "./keys.ts";
import { instantLink } from "./links.ts";
import { siteLink } from "./names.ts";
import { length, strip } from "./pytext.ts";
import { DEFAULT_NOTCHES, type Intent, MAX_NOTCHES, MAX_PAGES, NOTCH_PX, quoted, repeat, type Said, shortcut, type Shortcut, typed, zoom } from "./instant.ts";

const SIMPLE: Readonly<Record<string, string>> = { 開: "开", 啟: "启", 滾: "滚", 動: "动", 頁: "页", 點: "点", 擊: "击", 兩: "两", 雙: "双", 鍵: "键", 輸: "输", 關: "关", 個: "个", 籤: "签", 簽: "签", 標: "标", 縮: "缩", 後: "后", 進: "进", 銷: "销", 還: "还", 繼: "继", 續: "续", 遠: "远", 畫: "画", 塊: "块", 換: "换", 裡: "里", 這: "这", 應: "应", 軟: "软", 體: "体", 資: "资", 夾: "夹", 訊: "讯", 載: "载", 復: "复" };
const N = "[\\d零一二两三四五六七八九十]+", DIGITS: Readonly<Record<string, number>> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 三, 十二, 二十, 15; up to 99. */
export function chineseNumber(text: string): number | null {
  if (/^\d{1,3}$/.test(text)) return Number(text);
  const m = /^(?:([一二两三四五六七八九])?(十))?([零一二两三四五六七八九])?$/.exec(text);
  return m && text ? (m[2] ? (m[1] ? DIGITS[m[1]]! : 1) * 10 : 0) + (m[3] ? DIGITS[m[3]]! : 0) : null;
}

const POLITE = /^(?:(?:嘿|嗨|喂)?[,，\s]*(?:测地线|Xueness)[,，\s]*|请(?:你)?(?:再)?(?:帮我|帮忙)?|麻烦(?:你)?(?:再)?(?:帮我)?|(?:那)?(?:你)?(?:还|也|现在)?(?:能不能|可不可以|能否|可否|能|可以|会)(?:再|也|先)?(?:帮我|帮忙|给我|替我)?(?=打开|启动|开启|运行|开一下|切|换到|转到|滚|向|往|朝|翻|按|点|双击|右键|输入|键入|刷新|后退|返回|前进|放大|缩小|撤|再|继续|下一|上一|新建|帮|给|用|在|把)|(?:我想|我要|想要)(?:你|让你)?(?:帮我)?(?=打开|启动|开启|运行)|(?:你)?(?:再|先|顺便)?(?:帮我|帮忙|替我)|给我|把?(?:这个)?(?:页面|网页|画面|屏幕)(?=[向往上下放缩]))+/iu, TAIL = /(?:谢谢(?:你|您)?|好不好|行不行|可以不|好吗|可以吗|行吗|吗|嘛|呗|么|呢|吧|啊|呀|哦|了|[，,])+$/u;
const DOWN = "(?:向|往|朝)?下", UP = "(?:向|往|朝)?上", MOVE = "(?:滚动|滚|滑动|滑|翻动|翻|拉|拖)";
const SCROLL = new RegExp(`^(?:${MOVE})?(?:(${DOWN})|(${UP}))(?:${MOVE})?(?:(一点点|一点儿|一点|一些|一下|点)|(很多|多一点|到底部?))?$`, "u"), NOTCHES = new RegExp(`^(?:(${DOWN})|(${UP}))${MOVE}(${N})(?:格|行|下|次)$`, "u");
const PAGES = new RegExp(`^(?:(${DOWN})|(${UP}))${MOVE}?(?:(半)|(${N}))?(?:整)?(?:页|屏|个屏幕)$`, "u"), NEXT_PAGE = /^(?:翻到?)?(?:(下一页|下一屏)|(上一页|上一屏))$/u;
const SHORTCUTS: readonly [Shortcut, RegExp][] = [["find", /^(?:在?(?:本|这)?(?:页|页面|网页)(?:里|中|内)?(?:查找|搜索)|(?:打开)?查找(?:栏|框)?)$/u], ["back", /^(?:后退|返回(?:上一页)?|回到?上一页|退回去?)$/u], ["forward", /^前进(?:一页)?$/u], ["reload", /^(?:刷新|重新加载|重新载入)(?:一下)?(?:页面|网页|这一?页)?$/u], ["new_tab", /^(?:打开|新建|开)(?:一个)?(?:新的?)?(?:标签页?|分页)$/u], ["undo", /^(?:撤销|撤回|撤消|还原)(?:一下|上一步|刚才的)?$/u]];
const OPEN = /^(?:打开|启动|开启|运行|开一下)(.+)$/u, CHANGE = /^(?:切换到|切到|换到|转到)(.+)$/u, TYPE = /^(?:输入|键入|打字|打上)[:：,，\s]*(.+)$/u, PRESS = /^按(?:一下|下)?[:：\s]*(.+?)(?:键|鍵)?$/u;
/** 用浏览器打开 b站: the address opens in the browser anyway. */
const IN_BROWSER = /^(?:用|在|到)(?:浏览器|网页|Edge|Chrome|谷歌浏览器|微软浏览器)(?:里面?|中|上)?(?=打开|启动|开启)/iu;
/** A name with one of these in it is a task, not a name. */
const TASKY = /[,，。;；:：!！?？]|然后|并且|并|再|之后|里的|里面|中的|上的|把|给|用|和|设置成|改成/u;
const NOT_A_NAME = /^(?:它|这个|那个|这|那|下一个|上一个|另一个|窗口|标签页?|分页|网页|页面|文件|链接|新(?:的)?.*|.*(?:模式|语言|窗口|标签页?|账号|输入法))$/u;
const KEY_NAMES: Readonly<Record<string, string>> = { 回车: "return", 确定: "return", 空格: "space", 退出: "escape", 取消: "escape", 退格: "backspace", 删除: "del", 制表: "tab", 上: "up", 下: "down", 左: "left", 右: "right", 向上: "up", 向下: "down", 向左: "left", 向右: "right", 上箭头: "up", 下箭头: "down", 左箭头: "left", 右箭头: "right" };
/** Apps people name in Chinese whose window or Start menu entry has another name; both are tried by whoever opens them. */
const strips = (text: string): string => strip(text.replace(/^(?:一下|我的|那个|这个)/u, "").replace(/(?:这个)?(?:应用程序|应用|程序|软件|文件夹|app)$/iu, ""));

function name(rest: string): string | null {
  const exact = quoted(rest);
  if (exact !== null) return strip(exact) || null;
  const said = strips(rest);
  return !said || length(said) > 20 || TASKY.test(said) || NOT_A_NAME.test(said) ? null : said;
}

export function instantCN(text: string, said: Said): Intent | null {
  if (!/\p{Script=Han}/u.test(text)) return null;
  const whole = strip(strip(Array.from(text, (char) => SIMPLE[char] ?? char).join("").replace(/(?<![。.!！?？~～\s])[。.!！?？~～\s]+$/u, "")).replace(POLITE, ""));
  // What is to be typed keeps its last word: "输入好吗" types 好吗.
  const s = strip(whole.replace(TAIL, ""));
  // The words to type and names are taken from what was really said, not from the simplified copy.
  const raw = (part: string): string => { const at = Array.from(text, (char) => SIMPLE[char] ?? char).join("").indexOf(part); return at < 0 ? part : text.slice(at, at + part.length); };
  let m = TYPE.exec(whole);
  if (m) { const body = raw(m[1]!), exact = quoted(body); return exact !== null ? typed(exact) : /然后|并且|之后|到.+里/u.test(body) ? null : typed(strip(body)); }
  const hit = SHORTCUTS.find(([, pattern]) => pattern.test(s));
  if (hit) return shortcut(hit[0], said);
  if (/^(?:再来一次|再来|再一次|继续|继续滚动|接着滚|还要|再滚一次)$/u.test(s)) return repeat(1, said);
  if (/^再(?:多)?(?:来|滚)?(?:一点点|一点|一点儿|点)$/u.test(s)) return repeat(0.5, said);
  if (/^(?:再来一页|再翻一页|再下一页)$/u.test(s)) return repeat(1, said) ?? { kind: "scroll", pages: 1 };
  if ((m = NEXT_PAGE.exec(s))) return { kind: "scroll", pages: m[1] ? 1 : -1 };
  if ((m = PAGES.exec(s))) { const n = m[3] ? 0.5 : m[4] ? chineseNumber(m[4]) : 1; return n === null || n < 0.5 || n > MAX_PAGES ? null : { kind: "scroll", pages: m[1] ? n : -n }; }
  if ((m = NOTCHES.exec(s))) { const n = chineseNumber(m[3]!); return n === null || n < 1 || n > MAX_NOTCHES ? null : { kind: "scroll", dy: (m[1] ? 1 : -1) * n * NOTCH_PX }; }
  if (new RegExp(MOVE, "u").test(s) && (m = SCROLL.exec(s)) && !/到底/u.test(s)) return { kind: "scroll", dy: (m[1] ? 1 : -1) * (m[4] ? 8 : m[3] && m[3] !== "一下" ? 1 : DEFAULT_NOTCHES) * NOTCH_PX };
  if ((m = /^(?:切换到|切到|去|到|换到)?(?:(下一个|后一个)|(上一个|前一个))(?:标签页?|分页)$/u.exec(s))) return { kind: "press", keys: m[1] ? ["control", "tab"] : ["control", "shift", "tab"] };
  if ((m = /^(?:页面|画面)?(?:(放大)|(缩小))(?:一点|一些|一下|页面|画面|网页)?$/u.exec(s))) return zoom(!!m[1], said.platform);
  if ((m = /^(?:(双击|点两下|连点两下)|(右键(?:点击|单击|点一下)?|点右键|右击)|(?:单击|点击|点一下|点))(?:这里|这儿|这个|它|一下)?$/u.exec(s))) return { kind: "click", ...(m[1] ? { count: 2 } : m[2] ? { button: "right" as const } : {}) };
  if ((m = PRESS.exec(s))) {
    const keys = m[1]!.split(/[+＋加\s]+/u).filter(Boolean).map((key) => KEY_NAMES[key] ?? key), combo = keys.length <= 5 ? parseCombo(keys.join("+"), said.platform === "windows") : null;
    return combo ? { kind: "press", keys: combo } : null;
  }
  if ((m = OPEN.exec(s.replace(IN_BROWSER, "")) ?? CHANGE.exec(s))) {
    const app = name(raw(m[1]!)), link = app ? instantLink(app) ?? siteLink(app) : null;
    return !app ? null : { kind: "open", text: link?.startsWith("https://") ? link : app, ...(CHANGE.test(s) ? { change: true } : {}) };
  }
  return null;
}
