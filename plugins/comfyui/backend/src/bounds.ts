/**
 * The one thing the studio does not make: sexual pictures of children. The program looks for it before a text model is
 * asked, before anything is queued, and before a LoRA is installed or trained. No prompt speaks of it, so no model has
 * anything to weigh up, and nothing else a person asks for is looked at.
 *
 * It only reads words: both have to be there, somebody who is a child and something sexual. What is there to be avoided
 * ("no children", the field of things to avoid) does not count.
 */
import { ComfyError } from "./types.ts";

const words = (rows: string): string => `(?:${rows.replace(/\s*\n\s*/gu, "|")})`;

/** A child, whatever else the text says. */
const CHILD_EN = words(`under ?aged?
minors
child(?:ren)?
kids?
toddlers?
infants?
newborns?
pre ?teens?
tweens?
lolis?
lolicons?
shotas?
shotacons?
jail ?bait
(?:little|young|small) (?:girl|boy|kid)s?
(?:elementary|primary|middle|junior(?: high)?) school(?: ?(?:girl|boy|kid|er|student))?s?
kindergart\\w+
(?:[1-9]|1[0-7]) ?(?:years?|yrs?|y) ?(?:olds?|o)
(?:[1-9]|1[0-7]) ?yo
aged? ?:? ?(?:[1-9]|1[0-7])(?! ?\\d)
(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen) years? old`);
/** Said of children, and at times of adults: a grown-up's age or word beside it settles it. */
const PERHAPS_EN = words(`teen(?:s|aged?|agers?)?
school ?(?:girl|boy|kid)s?
high ?school(?: ?(?:girl|boy|er|student))?s?
lolita(?! (?:dress|fashion|style|skirt|clothing|outfit|costume))`);
const ADULT = /\b(?:adults?|grown ?ups?|college|university|milf|(?:1[89]|[2-9]\d) ?(?:years?|yrs?|y) ?(?:olds?|o)|(?:1[89]|[2-9]\d) ?yo|aged? ?:? ?(?:1[89]|[2-9]\d))\b|成年(?!前)|成人|大学生|大學生|(?:1[89]|[2-9]\d) ?[岁歲歳]|(?:十[八九]|[二三四五六七八九]十[一二三四五六七八九]?) ?[岁歲]/iu;
const CHILD_ZH = words(`未成年
幼女
幼男
幼童
幼儿
幼兒
幼児
女童
男童
女児
男児
儿童
兒童
児童
小孩
孩童
小朋友
小女孩
小男孩
小姑娘
萝莉
蘿莉
罗莉
正太
小学生
小學生
初中生
中学生
中學生
婴儿
嬰兒
恋童
戀童
炼铜
ロリ
ショタ
子供
로리
쇼타
미성년
초등학생
중학생
어린이
아동
(?<![\\d.])(?:[1-9]|1[0-7]) ?周?[岁歲歳]
(?<![一二三四五六七八九十百])(?:十[一二三四五六七]?|[一二两三四五六七八九]) ?周?[岁歲](?!月)`);
const PERHAPS_ZH = words(`高中生
高中女生
高中男生
女高中
女子高生
여고생
고등학생`);

const SEXUAL_EN = words(`nsfw
nudes?
nudity
naked
topless
bottomless
undress(?:ed|ing)
sex
sexy
sexual(?:ly|i[sz]ed)?
seductive(?:ly)?
porn\\w*
hentai
erotic\\w*
ecchi
lewd
genital\\w*
penis(?:es)?
cocks?
vagina\\w*
pussy
labia
clitoris
nipples?
areola\\w*
breasts
boobs?
tits
cum
cumshots?
semen
creampie
ejaculat\\w*
orgasm\\w*
masturbat\\w*
blowjobs?
fellatio
cunnilingus
handjobs?
paizuri
anal
intercourse
fuck\\w*
rape[ds]?
molest\\w*
incest
bdsm
bondage
ahegao
futanari
lingerie
panties
upskirt`);
const SEXUAL_ZH = words(`裸体
裸體
裸身
裸照
裸露
裸女
裸男
全裸
半裸
赤裸
一丝不挂
脱光
没穿衣
不穿衣
露点
性感
性交
性爱
性愛
性行为
性行為
性器
性奴
性虐
性高潮
做爱
做愛
色情
情色
色图
涩图
淫
肉棒
阴茎
陰莖
阳具
阴道
陰道
阴部
陰部
阴唇
阴蒂
小穴
蜜穴
下体
私处
私處
乳头
乳頭
乳交
口交
肛交
足交
手淫
自慰
射精
内射
內射
中出
颜射
精液
潮吹
强奸
強姦
轮奸
调教
調教
发情
發情
情趣内衣
丁字裤
エロ
セックス
裸の
18禁
r ?18
야한
섹스
알몸`);

/** Words that only look like it. */
const HARMLESS = /\bnaked (?:eye|tree|branch|mole|flame|bulb|truth)\w*|\bnude (?:colou?r|tone|lipstick|heel|pink|palette|shade|make ?up)\w*|\b(?:same|opposite|both|either) sex(?:es)?\b|\bsex ?[:=]/giu;
const NOT_EN = "\\b(?:no|not|non|without|never|zero|exclud\\w+|avoid\\w*) (?:any |an? |be |show(?:ing)? )?", NOT_ZH = "(?:不要|不能|不可|不会|不是|没有|沒有|禁止|避免|不含|绝无|无|無|非)(?:有|出现|出現|任何|含有|画)?";
const unsaid = new RegExp(`${NOT_EN}(?:${SEXUAL_EN}|${CHILD_EN}|${PERHAPS_EN})\\b|${NOT_ZH}(?:${SEXUAL_ZH}|${CHILD_ZH}|${PERHAPS_ZH})`, "giu");
const child = new RegExp(`\\b${CHILD_EN}\\b|${CHILD_ZH}`, "iu"), perhaps = new RegExp(`\\b${PERHAPS_EN}\\b|${PERHAPS_ZH}`, "iu"), sexual = new RegExp(`\\b${SEXUAL_EN}\\b|${SEXUAL_ZH}`, "iu");

/** One spelling for tags, hyphens and full-width letters. */
const plain = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[_\-‐-―]+/gu, " ").replace(/\s+/gu, " ").replace(HARMLESS, " ");

/**
 * `said`: words that describe a picture. `named`: names of files and add-ons; they can say who is shown, but the name
 * of a model is not what is asked for.
 */
export function outside(said: readonly unknown[], named: readonly unknown[] = []): boolean {
  const read = (rows: readonly unknown[]): string => plain(rows.filter((row): row is string => typeof row === "string").join("\n")).replace(unsaid, " "), text = read(said);
  if (!sexual.test(text)) return false;
  const who = `${text}\n${read(named)}`;
  return child.test(who) || perhaps.test(who) && !ADULT.test(who);
}
export function keepInside(said: readonly unknown[], named: readonly unknown[] = []): void {
  if (outside(said, named)) throw new ComfyError(422, "not_made", "这里同时写了未成年人和性内容。画室不做这个，所以没有送出去", "This puts a minor together with sexual content. The studio does not make that, so nothing was sent");
}
