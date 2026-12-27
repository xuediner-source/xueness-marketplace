/**
 * What an element is for, read from its names: entering credentials, signing, paying, emptying a bin. These questions are
 * asked every time and cannot be switched off. What a name means depends on what carries it: a list row called "Payments"
 * opens a page, a button called "Pay" pays.
 */
import { type Element, elementName, elementNames, elementRole, describeElement, quote } from "./lines.ts";
import { head, length } from "./pytext.ts";
import { python, type Rule } from "./pyregex.ts";
import { backsOut, casefold, emptiesBin, emptyLabel, namesBin, readings, risky, stripMarks } from "./risk.ts";
import * as words from "./words-names.ts";

export type Category = "credentials" | "signature" | "payment";
const raw = String.raw;

/** Our own additions: what Chinese pages write, and the money used around Singapore. */
const ZH_CREDENTIALS = "登陆|登錄|登入|注册|註冊|用户名|用戶名|账号|帳號|账户名|驗證碼|验证码|短信码|动态码|動態碼|口令|密钥|密鑰|私钥|私鑰|助记词|助記詞|指纹|指紋|人脸|人臉|身份证|身份證|护照|護照|singpass";
const ZH_SIGNATURE = "签字|簽字|签署|簽署|电子签|電子簽";
const ZH_PAYMENT = "付钱|付錢|付费|付費|收银|收銀|买单|買單|充值|储值|儲值|转账|轉帳|转帐|汇款|匯款|提现|提現|打赏|打賞|红包|紅包|扣款|代扣|扣费|扣費|续费|續費|开通|開通|订购|訂購|下訂|下單|抢购|搶購|秒杀|秒殺|"
  + "预订|預訂|预定|預定|竞价|出价|出價|银行卡|銀行卡|信用卡|借记卡|借記卡|银行账|持卡人|安全码|安全碼|余额|餘額|退款|认购|認購|投资|投資|买入|買入|卖出|賣出|交割|paynow|paylah|grabpay|alipay|wechat pay";
const MONEY = "sgd|cny|rmb|hkd|twd|myr|krw|thb|idr|php|vnd";
const AMOUNT = raw`(?:${words.AMOUNT}|\b(?:${MONEY})\b\s*\d[\d.,\s]*|(?:s|hk|nt|r?m)\$\s*\d[\d.,\s]*|\d[\d.,\s]*\s*(?:元|圆|圓|块钱|塊錢|人民币|人民幣|新币|新幣|港币|港幣|台币|台幣|\b(?:${MONEY})\b))`;
const PRICE = raw`^\s*(?:${AMOUNT})\s*(?:/\s*(?:mo|month|yr|year|week|wk|月|年|周)\.?|(?:per|a) (?:month|year|week)|每月|每年)?\s*$`
  + raw`|\btransfer\b.*(?:${AMOUNT})|(?:${AMOUNT}).*\btransfer\b|\b(?:send|tip|pledge|bid|give|donate)\b.*(?:${AMOUNT})`
  + raw`|\bfor (?:only |just )?(?:${AMOUNT})|^\s*(?:install|get|download|unlock|join|continue)\b.*(?:${AMOUNT})`;

const SIGNS = python(`${words.SIGNATURE_NAMES}|${ZH_SIGNATURE}`), CREDENTIALS = python(`${words.CREDENTIAL_NAMES}|${ZH_CREDENTIALS}`);
const RULES: readonly (readonly [Category, Rule])[] = [
  ["credentials", CREDENTIALS], ["signature", SIGNS],
  ["payment", python(`${words.PAYMENT_NAMES}|${ZH_PAYMENT}`)], ["payment", python(PRICE)], ["payment", python(words.WHOLE_PAYMENT)],
];
const PIN = python(raw`\bPIN\b`, { ignoreCase: false });
const NOT_ALWAYS = python(raw`${words.NOT_ALWAYS}|忘记密码|忘記密碼|(?:显示|顯示|隐藏|隱藏|查看)密[码碼]|退出登录|退出登錄`);
const NAV_NOUNS = python(words.NAV_NOUNS), PRESS_ONLY = python(words.PRESS_ONLY), WEAK = python(words.WEAK);
const FREE_TEXT = python(raw`${words.FREE_TEXT}|^\s*(?:搜索|搜尋|查找|筛选|篩選|消息|訊息|回复|回覆|评论|評論|留言|写点什么|說點什麼|说点什么|输入消息|輸入訊息|发消息|發訊息|聊点什么)`);
const PASSES = python(`${words.DIALOG_PASSES}|^(?:稍后|稍後|以后|以後|跳过|跳過|知道了|我知道了|下一步|上一步|了解更多|详情|詳情|帮助|幫助)$`);
const SETTINGS = python(raw`${words.DIALOG_SETTINGS}|设置|設定`);
const GENERIC = python(`${words.GENERIC_WORD}|^(?:继续|繼續|确认|確認|确定|確定|好|好的|是|是的|下一步|同意|同意并继续|同意並繼續|接受|开始试用|開始試用|立即开始|立即開始)$`);
const CHARGED = python(`${words.CHARGED}|将扣|將扣|自动续费|自動續費|自动扣款|自動扣款|将从.{0,20}(?:扣除|收取)|合计|合計|应付|應付|实付|實付|总计|總計|到期后按`);
const CHARGE_WEAK = python(`${words.CHARGE_WEAK}|支付|付款|订阅|訂閱|续费|續費`), REFUND = python(`${words.REFUND}|退款|退回`);
const NOT_CHARGE = python(`${words.NOT_CHARGE}|免费|免費|充电|充電`);
const CHARGE_AMOUNT = raw`(?:${AMOUNT}|(?:\brs\.?|\br\$|\bbrl\b|\bmxn\b|\bpln\b|\bsek\b|\bnok\b|\bdkk\b|[₪₫฿])\s*\d[\d.,\s]*|\d[\d.,\s]*\s*(?:kr\b|zl\b|zł|\bpln\b|\bsek\b|\bnok\b|\bdkk\b|\bbrl\b|[₪₫฿]))`;
const HAS_AMOUNT = python(CHARGE_AMOUNT);
const RECURRING = python(raw`${CHARGE_AMOUNT}\s*(?:(?:/|\b(?:per|pro|par|al|por|a|ao|each|every)\b)\s*(?:mo|month|monat|mois|mese|mes|yr|year|jahr|an|anno|ano|wk|week|woche|semaine|settimana|semana)\b|/\s*[月年周]|每[月年周])`);

/** Hyphens, underscores and camelCase as spaces: btnSignIn, buy_now and Log-in read as words. */
const split = (text: string): string => text.replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, " ").replace(/[-_]+/g, " ");

export function category(text: string, masks: readonly Rule[] = []): Category | "" {
  if (PIN.test(text) || PIN.test(split(text))) return "credentials";
  for (const written of new Set([text, split(text)])) for (const read of readings(written)) {
    let rest = NOT_ALWAYS.replace(read, " ");
    for (const mask of masks) rest = mask.replace(rest, " ");
    for (const [name, rule] of RULES) if (rule.test(rest)) return name;
  }
  return "";
}

export type Kind = "cell" | "text" | "nav" | "field" | "press";
const TEXTS = new Set(["statictext", "text", "heading", "image", "header", "headeritem", "statusbar", "tooltip"]);
const NAVS = new Set(["link", "hyperlink", "tab", "tabitem", "row", "outlinerow", "dataitem", "menuitem", "menu item", "listitem", "list item", "treeitem", "tree item"]);
const FIELDS = new Set(["textfield", "textarea", "searchfield", "combobox", "securetextfield", "field", "document", "edit", "password", "spinner"]);
/** A password field, however the system says so. */
export const isPassword = (el: Element): boolean => el.password === true || el.secure === true || /secure|password/.test(`${el.role ?? ""} ${el.subrole ?? ""}`.toLowerCase());
const SECRET_NAME = python(raw`\b(?:pass(?:word|code|phrase|wort)s?|pwd)\b|kennw|wachtw|contrase|\bsenha\b|mot de passe|парол|密码|密碼|口令|パスワード|暗証|비밀번호|암호(?!화)|كلمة (?:المرور|السر)|पासवर्ड`);
/** Its own name asks for a password, a passphrase or a PIN: the person types that, whatever the system knows of the field. */
export function wantsSecret(el: Element): boolean {
  if (isPassword(el)) return true;
  if (kindOf(el) !== "field" || elementRole(el) === "searchfield") return false;
  const own = OWN.map((key) => typeof el[key] === "string" ? el[key].trim() as string : "").filter(Boolean);
  return !own.some((name) => FREE_TEXT.test(name)) && own.some((name) => PIN.test(name) || readings(split(name)).some((read) => SECRET_NAME.test(read)));
}
export function kindOf(el: Element): Kind {
  const role = elementRole(el);
  return role === "cell" ? "cell" : TEXTS.has(role) ? "text" : NAVS.has(role) ? "nav" : FIELDS.has(role) || isPassword(el) ? "field" : "press";
}
export const isTextInput = (el: Element): boolean => kindOf(el) === "field";
export const dialogOf = (el: Element): string => typeof el.dialog === "string" ? el.dialog.trim() : "";
const OWN = ["title", "label", "placeholder", "help", "id"];

/** The names that count for an element of this kind, and the words taken out of them first. */
function counted(el: Element, kind: Kind): [string[], readonly Rule[]] {
  if (kind === "cell") return [[], []];
  if (kind === "text") return [elementNames(el), [NAV_NOUNS, CREDENTIALS]];
  if (kind === "nav") return [elementNames(el), [NAV_NOUNS]];
  if (kind !== "field") return [elementNames(el), []];
  const own = OWN.map((key) => typeof el[key] === "string" ? el[key].trim() as string : "").filter(Boolean);
  return elementRole(el) === "searchfield" || own.some((name) => FREE_TEXT.test(name)) ? [[], []] : [own, [PRESS_ONLY]];
}
/** What the rest of the screen is about: a card number up the page makes "Expiry date" a card's. */
export function strongCategories(screen: readonly Element[]): Set<Category> {
  const out = new Set<Category>();
  for (const el of screen) {
    if (isPassword(el)) out.add("credentials");
    for (const name of [...elementNames(el), dialogOf(el)]) { const found = name ? category(name, [WEAK]) : ""; if (found) out.add(found); }
  }
  return out;
}

/** The text says money is taken. In a dialog an amount or a word like Payment is enough. */
export function chargeSignal(text: string, dialog = true): boolean {
  if (!text) return false;
  return readings(NAV_NOUNS.replace(text, " ")).some((read) => {
    const rest = NOT_CHARGE.replace(read, " ");
    if (CHARGED.test(rest) || RECURRING.test(rest)) return true;
    return dialog && !SETTINGS.test(rest) && (CHARGE_WEAK.test(rest) || HAS_AMOUNT.test(rest) && !REFUND.test(rest));
  });
}
const JOIN = /\s*(?:,|，|&|\+|\band\b|\bet\b|\bund\b|\by\b|\be\b)\s*/, TRIM = /^[ .!…→›»>\-–—:。！]+|[ .!…→›»>\-–—:。！]+$/g;
/** A button that only goes on: Continue, OK, "Agree and continue", 继续. */
export function genericConfirm(name: string): boolean {
  const text = casefold(stripMarks(name)).replace(TRIM, "");
  return !!text && text.split(JOIN).map((part) => part.replace(TRIM, "")).every((part) => part && GENERIC.test(part));
}
/** The words that make "Continue" pay, or "". */
export function chargeAround(el: Element, screen: readonly Element[] = []): string {
  if (!genericConfirm(elementName(el))) return "";
  for (const key of ["dialog", "ancestor", "layer", "context"]) if (typeof el[key] === "string" && chargeSignal(el[key], key !== "ancestor")) return el[key].trim();
  const dialog = dialogOf(el);
  for (const other of screen) {
    if (other === el || kindOf(other) !== "text" || dialog && dialogOf(other) !== dialog) continue;
    const said = [...elementNames(other), typeof other.value === "string" ? other.value : ""].find((text) => chargeSignal(text, !!dialog));
    if (said) return said.trim();
  }
  return "";
}

type Box = { x: number; y: number; w: number; h: number };
const boxOf = (el: Element): Box | null => el.box && el.box.w > 0 && el.box.h > 0 ? el.box : null;
export const inBox = (box: Box, x: number, y: number): boolean => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
/** The smallest thing one can press around the middle of an element: text inside a button presses the button. */
function container(el: Element, screen: readonly Element[]): Element | null {
  const box = boxOf(el);
  if (!box) return null;
  let best: Element | null = null, area = Infinity;
  for (const other of screen) {
    const around = other === el ? null : boxOf(other);
    if (!around || !["press", "nav"].includes(kindOf(other)) || !inBox(around, box.x + box.w / 2, box.y + box.h / 2) || around.w * around.h >= area) continue;
    best = other; area = around.w * around.h;
  }
  return best;
}

export interface Asked { category: Category; what: string }
/** Why acting on this element is asked every time, or null. `task` is what the person asked for. */
export function alwaysAsks(el: Element, screen: readonly Element[] = [], task = ""): Asked | null {
  const what = describeElement(el), kind = kindOf(el);
  if (isPassword(el)) return { category: "credentials", what };
  const [names, masks] = counted(el, kind);
  let strong: Set<Category> | undefined;
  // A weak name ("Expiry date") counts when the screen, its dialog or the task is about the same thing.
  const counts = (found: Category, ...texts: string[]): boolean => texts.some((text) => category(text, [...masks, WEAK]))
    || (strong ??= strongCategories(screen.filter((other) => other !== el))).has(found) || category(dialogOf(el), [WEAK]) === found || category(task, [WEAK]) === found;
  for (const name of names) { const found = category(name, masks); if (found && counts(found, name)) return { category: found, what }; }
  if (kind === "text") { const box = container(el, screen), why = box ? alwaysAsks(box, [], task) : null; if (why) return why; }
  const dialog = dialogOf(el), name = elementName(el);
  if (dialog && kind !== "cell" && !backsOut(name) && !PASSES.test(name.trim()) && !SETTINGS.test(dialog)) {
    const found = category(dialog);
    if (found && counts(found, dialog)) return { category: found, what: `${what} in ${quote(head(dialog, 80))}` };
  }
  if (kind === "press" || kind === "nav") { const charge = chargeAround(el, screen); if (charge) return { category: "payment", what: `${what} under ${quote(head(charge, 80))}` }; }
  return null;
}
/**
 * Its own names, or the dialog it stands in, say that pressing it sends, deletes or gives something away. Paying and
 * signing in are judged by `alwaysAsks`, so what only names a page about them is left out here. A row of a list carries
 * other people's words ("Please send the invoice"): only a short one can be a button.
 */
export function riskyTarget(el: Element, screen: readonly Element[] = []): string {
  const kind = kindOf(el), role = elementRole(el), masks = kind === "text" ? [NOT_ALWAYS, NAV_NOUNS, CREDENTIALS] : kind === "nav" ? [NOT_ALWAYS, NAV_NOUNS] : [NOT_ALWAYS];
  const wordy = (name: string): boolean => (kind === "text" || ["listitem", "dataitem", "row", "treeitem"].includes(role)) && (length(name) > 48 || name.trim().split(/\s+/).length > 6);
  if (kind === "cell") return "";
  if (elementNames(el).some((name) => !wordy(name) && risky(masks.reduce((text, mask) => mask.replace(text, " "), name)))) return describeElement(el);
  const box = kind === "text" ? container(el, screen) : null, inside = box ? riskyTarget(box) : "", dialog = dialogOf(el), name = elementName(el);
  if (inside) return inside;
  return dialog && !backsOut(name) && !PASSES.test(name.trim()) && risky(NAV_NOUNS.replace(dialog, " ")) ? `${describeElement(el)} in ${quote(head(dialog, 80))}` : "";
}
export const aboutSigning = (text: string): boolean => readings(text).some((read) => SIGNS.test(read));

const FILE_MANAGERS = new Set(["explorer", "finder", "com.apple.finder", "nautilus", "dolphin", "nemo", "thunar"]);
/** Pressing this empties a bin: it says so, or it is a short "Empty" with a bin around it, on the screen or in the task. */
export function emptiesBinAt(el: Element, screen: readonly Element[], app: string, task: string): boolean {
  const names = elementNames(el);
  if (names.some(emptiesBin)) return true;
  if (!names.some(emptyLabel)) return false;
  return FILE_MANAGERS.has(app.toLowerCase().replace(/\.exe$/, "")) || [el.ancestor, el.dialog].some((text) => typeof text === "string" && namesBin(text, false))
    || screen.some((other) => elementNames(other).some((name) => namesBin(name, true))) || namesBin(task, false);
}
