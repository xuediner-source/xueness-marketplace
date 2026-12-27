/**
 * Words that say an action cannot be taken back, read the way a person sees them: full-width and decorated letters,
 * invisible characters inside a word and Cyrillic letters drawn like Latin ones do not hide a word.
 */
import { pattern } from "./pytext.ts";
import { python, Rule, whole } from "./pyregex.ts";
import * as words from "./words-risk.ts";

const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/gu;
const LOOKALIKES = new Map(Object.entries({
  а: "a", в: "b", е: "e", ё: "e", з: "3", і: "i", ї: "i", ј: "j", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", ѕ: "s", ԁ: "d",
  ԛ: "q", ԝ: "w", һ: "h", ӏ: "l", α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x", ϲ: "c", ϳ: "j",
}));
const latin = (text: string): string => text.replace(/[\u0370-\u052f]/gu, (char) => LOOKALIKES.get(char) ?? char);

export const casefold = (text: string): string => text.toLowerCase().replaceAll("ß", "ss").replaceAll("ς", "σ");
export const normalize = (text: string): string => casefold(text.normalize("NFKC").replace(INVISIBLE, ""));
/** Without combining marks: accents, the dot of a lowered Turkish İ. */
export const stripMarks = (text: string): string => text.normalize("NFD").replace(/\p{Mn}/gu, "").normalize("NFC");
/** A text the four ways it is read. */
export function readings(text: string): string[] {
  const plain = normalize(text), bare = stripMarks(plain);
  return [...new Set([plain, bare, latin(plain), latin(bare)])];
}

/** Our own additions to the lists: what Chinese pages and programs write on such buttons. */
const CHINESE = "发表|发帖|发微博|发朋友圈|发出|送出|回复|回覆|转发|轉發|分享给|發表|發佈|發布|傳送|寄出|群发|群發|汇款|匯款|提现|提現|充值|儲值|打赏|打賞|发红包|發紅包|"
  + "扣款|代扣|续费|續費|开通会员|開通會員|订购|訂購|下訂|结算|結算|结账|結帳|抹掉|抹除|格式化|卸载|卸載|解除安裝|清空|清除全部|回收站|资源回收筒|資源回收筒|注销|註銷|解散|"
  + "拉黑|拉入黑名单|封鎖|退群|退出群|授权|授權|签署|簽署|簽名|签名|注册|註冊|上传|上傳";
const EN = python(`\\b(?:${words.RISKY_EN})\\b`), SPACED = python(`\\b(?:${words.RISKY_WORDS})\\b`), PLAIN = python(`${words.RISKY_PLAIN}|${CHINESE}`);
const HINGLISH = python(`\\b(?:${words.RISKY_HINGLISH})\\b`), DONT = python(words.DONT.replaceAll("{verb}", words.VERB_BEFORE));
const MILD = python(`\\b(?:${words.MILD})\\b`), MARKED_SAFE = pattern("\\bpagó\\b", "gu");
const LEAVES = python(`^(?:${words.BACKS_OUT}|先不|暂不|暫不|以后再说|以後再說|稍后|稍後|返回|不用了|不了|我再想想|保留)$`);
const EMPTY = whole(words.EMPTY_LABEL), EMPTIES = python(words.EMPTIES_BIN), BIN = python(words.BIN_WORD), BIN_WHOLE = whole(words.BIN_NAME);

const one = (text: string, hinglish: boolean): boolean => EN.test(text) || SPACED.test(text) || PLAIN.test(text) || hinglish && HINGLISH.test(text);
/** An underscore is read as a space: `send_button` is the only name an unlabelled button has. */
export function risky(text: string, hinglish = true): boolean {
  const plain = normalize(text).replaceAll("_", " "), bare = stripMarks(plain.replace(MARKED_SAFE, " "));
  return [...new Set([plain, latin(plain), bare, latin(bare)])].some((read) => one(read, hinglish));
}
/** 0 nothing, 0.5 worth a look, 1 cannot be taken back. */
export function riskOf(text: string): number {
  if (risky(text, false) || risky(DONT.replace(normalize(text), " "))) return 1;
  return MILD.test(text) ? 0.5 : 0;
}
export const backsOut = (name: string): boolean => LEAVES.test(name.trim());

const any = (rule: Rule, text: string): boolean => readings(text).some((read) => rule.test(read.replaceAll("_", " ").trim()));
export const emptiesBin = (name: string): boolean => any(EMPTIES, name);
export const emptyLabel = (name: string): boolean => any(EMPTY, name);
export const namesBin = (text: string, entire: boolean): boolean => any(entire ? BIN_WHOLE : BIN, text);
