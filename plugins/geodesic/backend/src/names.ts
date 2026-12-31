/**
 * What people call a program or a site, and what it is really called. "浏览器" is no program: it is the browser this computer
 * opens links with. "b站" is no program either: it is an address. 记事本 is Notepad where Windows speaks English, and the
 * other way round, so all names of one program are tried, the one that was said first.
 */
import { instantLink } from "./links.ts";
import { strip } from "./pytext.ts";

export interface Target { /** An app, a folder or an address, as `open` takes it. */ name: string; kind: "app" | "link" }

/** Any browser will do. */
const BROWSER = new Set(["浏览器", "网页浏览器", "默认浏览器", "网络浏览器", "上网", "网页", "browser", "web browser", "the browser", "my browser", "default browser", "internet"]);
/** Addresses of well-known sites, by the names people say. Only front pages. */
const SITES: readonly (readonly [string, readonly string[]])[] = [
  ["https://www.bilibili.com", ["b站", "bilibili", "哔哩哔哩", "哔哩", "小破站", "逼站"]], ["https://www.zhihu.com", ["知乎", "zhihu"]], ["https://weibo.com", ["微博", "新浪微博", "weibo"]],
  ["https://www.xiaohongshu.com", ["小红书", "rednote"]], ["https://www.douyin.com", ["抖音网页版", "抖音"]], ["https://www.douban.com", ["豆瓣", "douban"]], ["https://www.baidu.com", ["百度", "baidu", "百度一下"]],
  ["https://www.taobao.com", ["淘宝", "taobao"]], ["https://www.tmall.com", ["天猫", "tmall"]], ["https://www.jd.com", ["京东", "jd"]], ["https://www.google.com", ["谷歌", "google", "谷歌搜索"]],
  ["https://www.bing.com", ["必应", "bing"]], ["https://www.youtube.com", ["油管", "youtube", "you tube"]], ["https://github.com", ["github", "git hub"]], ["https://mail.google.com", ["gmail", "谷歌邮箱"]],
  ["https://mail.qq.com", ["qq邮箱"]], ["https://mail.163.com", ["163邮箱", "网易邮箱"]], ["https://www.wikipedia.org", ["维基百科", "wikipedia"]], ["https://x.com", ["推特", "twitter"]], ["https://www.reddit.com", ["reddit"]],
  ["https://maps.google.com", ["谷歌地图", "google maps"]], ["https://www.shopee.sg", ["虾皮", "shopee"]], ["https://www.lazada.sg", ["lazada", "来赞达"]],
];
/** Sites that are programs too: the program when it is installed, else the site. */
const APP_TOO = new Set(["抖音", "微博", "新浪微博"]);
/** Names of one program; the first that this computer knows is the one. */
const APPS: readonly (readonly string[])[] = [
  ["Microsoft Edge", "edge", "edge浏览器", "微软浏览器", "微软edge", "msedge"], ["Google Chrome", "chrome", "谷歌浏览器", "chrome浏览器", "谷歌chrome"], ["Firefox", "火狐", "火狐浏览器", "Mozilla Firefox"], ["Safari", "safari浏览器"], ["360安全浏览器", "360浏览器"], ["QQ浏览器", "QQBrowser"],
  ["记事本", "Notepad"], ["计算器", "Calculator"], ["画图", "Paint"], ["设置", "Settings", "系统设置", "电脑设置", "System Settings"], ["文件资源管理器", "File Explorer", "资源管理器", "我的电脑", "此电脑", "文件管理器"], ["截图工具", "Snipping Tool", "截图"],
  ["相机", "Camera", "摄像头"], ["照片", "Photos", "相册"], ["时钟", "Clock", "闹钟"], ["日历", "Calendar"], ["便笺", "Sticky Notes", "便签"], ["应用商店", "Microsoft Store", "微软商店", "微软应用商店"], ["控制面板", "Control Panel"], ["任务管理器", "Task Manager"], ["媒体播放器", "Media Player"], ["录音机", "Sound Recorder", "Voice Recorder"], ["地图", "Maps"], ["天气", "Weather"],
  ["命令提示符", "Command Prompt", "cmd"], ["终端", "Terminal", "Windows Terminal"], ["Word", "Microsoft Word", "文字处理"], ["Excel", "Microsoft Excel", "表格软件"], ["PowerPoint", "Microsoft PowerPoint", "幻灯片", "ppt"], ["Outlook", "Outlook (classic)", "Outlook (new)"], ["Visual Studio Code", "vscode", "vs code", "vs"],
  ["微信", "WeChat", "Weixin"], ["企业微信", "WXWork", "WeCom"], ["QQ", "腾讯QQ"], ["钉钉", "DingTalk"], ["飞书", "Feishu", "Lark"], ["腾讯会议", "Tencent Meeting", "VooV Meeting", "WeMeet"], ["网易云音乐", "NetEase Cloud Music", "CloudMusic", "网易云"], ["QQ音乐", "QQMusic"], ["酷狗音乐", "KuGou"], ["WPS Office", "wps"], ["百度网盘", "BaiduNetdisk"], ["迅雷", "Thunder"], ["Microsoft Teams", "teams"], ["Telegram", "Telegram Desktop", "电报"],
];
/** The same on a Mac: its own programs by both names, and what stands there for the ones only Windows has. */
const MAC_APPS: readonly { names: readonly string[]; also?: readonly string[] }[] = [
  { names: ["文本编辑", "TextEdit"], also: ["记事本", "Notepad", "写字板"] }, { names: ["备忘录", "Notes"], also: ["笔记"] }, { names: ["访达", "Finder"], also: ["文件资源管理器", "File Explorer", "资源管理器", "我的电脑", "此电脑", "文件管理器"] },
  { names: ["系统设置", "System Settings"], also: ["设置", "Settings", "电脑设置", "控制面板", "Control Panel", "系统偏好设置"] }, { names: ["活动监视器", "Activity Monitor"], also: ["任务管理器", "Task Manager"] }, { names: ["终端", "Terminal"], also: ["命令提示符", "Command Prompt", "cmd"] },
  { names: ["App Store"], also: ["应用商店", "Microsoft Store"] }, { names: ["截屏", "Screenshot"], also: ["截图工具", "Snipping Tool", "截图"] }, { names: ["便笺", "Stickies"], also: ["便签", "Sticky Notes"] }, { names: ["QuickTime Player"], also: ["媒体播放器", "Media Player"] },
  { names: ["语音备忘录", "Voice Memos"], also: ["录音机", "Sound Recorder", "Voice Recorder"] }, { names: ["计算器", "Calculator"] }, { names: ["照片", "Photos"], also: ["相册"] }, { names: ["预览", "Preview"] }, { names: ["提醒事项", "Reminders"], also: ["提醒"] }, { names: ["邮件", "Mail"], also: ["邮箱"] },
  { names: ["信息", "Messages"], also: ["短信"] }, { names: ["音乐", "Music"] }, { names: ["日历", "Calendar"] }, { names: ["时钟", "Clock"], also: ["闹钟"] }, { names: ["地图", "Maps"] }, { names: ["天气", "Weather"] }, { names: ["通讯录", "Contacts"] }, { names: ["快捷指令", "Shortcuts"] },
];
const plain = (text: string): string => strip(text).toLowerCase().normalize("NFKC").replace(/\s+/g, " ").replace(/^(?:一个|一下|那个|这个|我的)/u, "").replace(/(?:的)?(?:官网|网站|网页版?|首页|主页|app|应用|软件|程序)$/u, "") || strip(text).toLowerCase();
const siteOf = new Map(SITES.flatMap(([link, names]) => names.map((name) => [plain(name), link] as const))), appOf = new Map<string, readonly string[]>();
for (const names of APPS) for (const name of names) if (!appOf.has(plain(name))) appOf.set(plain(name), names);

const macAppOf = new Map(MAC_APPS.flatMap(({ names, also = [] }) => [...names, ...also].map((name) => [plain(name), names] as const)));

/** Names of programs that are just as well the name of a button or a page in the window in front. */
const COMMON = new Set(["设置", "settings", "日历", "calendar", "照片", "photos", "相册", "地图", "maps", "天气", "weather", "时钟", "clock", "闹钟", "相机", "camera", "音乐", "music", "信息", "messages", "短信", "邮件", "mail", "邮箱", "备忘录", "notes", "笔记", "提醒", "提醒事项", "reminders", "通讯录", "contacts", "预览", "preview", "终端", "terminal", "截图"]);
/** "打开微信" means the program, whatever stands on the screen; "打开设置" may mean the button in front of the person. */
export const isProgram = (name: string): boolean => { const said = plain(name); return isAnyBrowser(name) || siteOf.has(said) || (appOf.has(said) || macAppOf.has(said)) && !COMMON.has(said); };
export const isAnyBrowser = (name: string): boolean => BROWSER.has(strip(name).toLowerCase().normalize("NFKC"));
export const siteLink = (name: string): string | null => siteOf.get(plain(name)) ?? null;

/**
 * What `open "name"` may mean, the likeliest first. `browser`: the name of the browser that opens links here, where the system
 * says it. A name nobody knows here stays as it is.
 */
export function targetsOf(name: string, { platform, browser }: { platform: string; browser: string | null }): Target[] {
  const said = strip(name), out: Target[] = [], add = (value: string, kind: Target["kind"]): void => { if (value && !out.some((row) => row.name.toLowerCase() === value.toLowerCase())) out.push({ name: value, kind }); };
  if (isAnyBrowser(said)) { if (browser) add(browser, "app"); for (const known of platform === "darwin" ? ["Safari", "Google Chrome"] : ["Microsoft Edge", "Google Chrome", "Firefox"]) add(known, "app"); return out; }
  if (instantLink(said)) return [{ name: said, kind: "link" }];
  const site = siteLink(said);
  if (site && (!APP_TOO.has(plain(said)) || /网页|网站|官网|首页|主页/u.test(said))) return [{ name: site, kind: "link" }];
  add(said, "app");
  for (const known of (platform === "darwin" ? macAppOf.get(plain(said)) : undefined) ?? appOf.get(plain(said)) ?? []) add(known, "app");
  if (site) add(site, "link");
  return out;
}
