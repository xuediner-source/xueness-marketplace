/** Ready-made starting points. Using one fills the form; nothing runs by itself. */
import type { Params, Task } from "./api";
import { toForm } from "./bench";
import type { Text } from "./i18n";
import { remember } from "./studio";

export interface Example { id: string; task: Task; title: Text; request: Text; params?: Partial<Params>; note: Text }
const w = (zh: string, en: string): Text => ({ zh, en });

export const EXAMPLES: readonly Example[] = [
  { id: "lighthouse", task: "t2i", title: w("黄昏的灯塔", "Lighthouse at dusk"), request: w("黄昏时的海边灯塔，灯刚亮起来，海面有薄雾，像用中画幅相机拍的照片", "A seaside lighthouse at dusk, its lamp just lit, thin mist on the water, like a medium-format photograph"), params: { width: 1216, height: 832 }, note: w("写实风景，横幅", "Realistic landscape, wide") },
  { id: "hawker", task: "t2i", title: w("雨夜小贩中心", "Hawker centre in the rain"), request: w("新加坡小贩中心的雨夜，暖黄灯光，一位阿姨在煮叻沙，蒸汽升起来，地上有倒影", "A Singapore hawker centre on a rainy night, warm light, an auntie cooking laksa, rising steam, reflections on the floor"), params: { width: 1216, height: 832 }, note: w("人物加环境，看光线", "A person in a place; watch the light") },
  { id: "poster", task: "t2i", title: w("带文字的海报", "Poster with lettering"), request: w("一张爵士音乐会海报，深蓝底，一支金色小号，上方写着 \"MIDNIGHT JAZZ\"，下方写着 \"12 月 31 日\"", "A jazz concert poster, deep blue, one golden trumpet, \"MIDNIGHT JAZZ\" at the top and \"31 DECEMBER\" at the bottom"), params: { width: 832, height: 1216 }, note: w("要出现的字用引号括起来", "Put lettering in quotes") },
  { id: "product", task: "t2i", title: w("产品图", "Product shot"), request: w("一只陶瓷手冲咖啡壶放在浅色木桌上，柔和的侧光，背景干净，像商品目录照片", "A ceramic pour-over coffee pot on a pale wooden table, soft side light, clean background, catalogue photograph"), note: w("干净背景，方便以后换场景", "A clean background is easy to replace later") },
  { id: "icon", task: "t2i", title: w("一套小图标", "A set of icons"), request: w("四个扁平风格的天气图标：晴、多云、下雨、下雪，排成两行两列，线条粗细一致，纯白背景", "Four flat weather icons in a two by two grid: sun, clouds, rain, snow, even line weight, pure white background"), note: w("说清楚数量和排列", "Say how many and how they are arranged") },
  { id: "bag", task: "edit", title: w("换颜色", "Change a colour"), request: w("把包换成深绿色皮革，其余都不要动", "Change the bag to dark green leather and leave everything else as it is"), note: w("先放一张图。说清楚改什么、什么不动", "Add a picture first. Say what changes and what stays") },
  { id: "background", task: "edit", title: w("换背景", "Change the background"), request: w("把背景换成清晨的海滩，人物、姿势和衣服保持不变，光线跟着背景走", "Replace the background with a beach in the early morning; keep the person, pose and clothes, and match the light"), note: w("提一句光线，合成才自然", "Mention the light, so it blends") },
  { id: "ink", task: "i2i", title: w("变成水墨画", "Into an ink painting"), request: w("水墨画，宣纸质感，留白多，淡墨晕染", "Ink wash painting on rice paper, much empty space, soft pale ink"), params: { denoise: 0.6 }, note: w("改动幅度 0.6：看得出原来的构图", "Amount of change 0.6 keeps the composition") },
  { id: "repaint", task: "inpaint", title: w("去掉或换掉一样东西", "Remove or replace something"), request: w("空的木桌面", "An empty wooden table top"), note: w("涂住要去掉的东西，写那里应该是什么，而不是写「去掉」", "Paint over the object and describe what should be there, not \"remove\"") },
  { id: "sharp", task: "upscale", title: w("放大旧照片", "Enlarge an old photo"), request: w("", ""), params: { scale: 2 }, note: w("不用写字，放图就好。先从 2 倍试起", "No words needed. Start with 2 times") },
  { id: "tea", task: "t2v", title: w("倒茶", "Pouring tea"), request: w("茶水慢慢倒进玻璃杯，热气升起来，微距，镜头缓慢推近，窗边的早晨光线", "Tea pours slowly into a glass, steam rises, macro, slow push-in, morning light from a window"), params: { seconds: 5 }, note: w("一个动作加一个镜头，最容易成功", "One motion and one camera move work best") },
  { id: "street", task: "t2v", title: w("雨夜街头（带声音）", "Rainy street with sound"), request: w("雨夜的霓虹街头，一个人撑伞走过，镜头跟着他，有雨声和远处的车声", "A neon street on a rainy night, someone walks by with an umbrella, the camera follows, rain and distant traffic can be heard"), params: { seconds: 6 }, note: w("要声音就选 MiniMax H3 或 LTX，别的模型没有", "For sound choose MiniMax H3 or LTX; the others are silent") },
  { id: "portrait", task: "i2v", title: w("让人像动起来", "Bring a portrait to life"), request: w("他慢慢转头看向镜头，微微一笑，头发被风吹动，镜头不动", "He slowly turns to the camera and smiles slightly, his hair moves in the wind, static camera"), note: w("只写什么在动，画面里已经有的不用再说", "Describe only what moves; the picture already shows the rest") },
  { id: "landscape", task: "i2v", title: w("让风景动起来", "Bring a landscape to life"), request: w("云慢慢飘过，水面有波光，镜头缓缓向右移", "Clouds drift slowly, light plays on the water, the camera pans gently to the right"), note: w("动得慢，画面才稳", "Slow motion keeps the picture steady") },
];

const HINTS: Readonly<Partial<Record<Task, Text>>> = {
  t2i: w("说说你想要的画面，例如：黄昏的海边灯塔，海面有薄雾，像胶片照片", "Describe the picture, for example: a lighthouse at dusk, mist on the water, like a film photograph"),
  edit: w("说要改什么、什么不动，例如：把包换成深绿色，其余都不要动", "Say what changes and what stays, for example: make the bag dark green and leave the rest"),
  i2i: w("说想变成什么样子，例如：水墨画，留白多", "Say what it should become, for example: an ink painting with much empty space"),
  inpaint: w("写涂过的地方应该是什么，例如：空的木桌面", "Say what should be in the painted part, for example: an empty wooden table"),
  t2v: w("说谁在动、怎么动、镜头怎么走，例如：茶水倒进杯子，镜头慢慢推近", "Say who moves, how, and what the camera does, for example: tea pours into a cup, slow push-in"),
  i2v: w("只说接下来什么在动，例如：她转头微笑，头发被风吹动，镜头不动", "Say only what moves next, for example: she turns and smiles, wind in her hair, static camera"),
};
export const exampleFor = (task: Task): Text => HINTS[task] ?? HINTS.t2i!;
export function applyExample(example: Example, locale: "zh" | "en"): void {
  toForm();
  remember((now) => ({ view: "create", task: example.task, recipe: null, request: example.request[locale], settings: false, params: { ...(example.params ?? {}), ...(["edit", "i2i", "inpaint", "upscale", "i2v"].includes(example.task) && now.params.images?.length ? { images: now.params.images.slice(0, 1) } : {}) } }));
}
