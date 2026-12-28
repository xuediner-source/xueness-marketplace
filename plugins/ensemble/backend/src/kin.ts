/**
 * Words that mean the same kind of thing: who asks what it remembers about 浏览器 also means Edge, a web page or 哔哩哔哩.
 * Only for finding what is remembered; a word that is really there always counts more.
 */
const KIN: readonly (readonly string[])[] = [
  ["浏览器", "网页", "网站", "网址", "上网", "标签页", "书签", "browser", "browse", "website", "web", "edge", "chrome", "firefox", "safari", "brave", "opera", "火狐", "谷歌浏览器", "哔哩哔哩", "b站", "bilibili", "知乎", "微博", "小红书", "油管", "youtube", "github"],
  ["视频", "看片", "追剧", "电影", "番剧", "video", "movie", "哔哩哔哩", "b站", "bilibili", "油管", "youtube", "抖音", "netflix"], ["音乐", "歌", "歌单", "听歌", "music", "song", "playlist", "网易云", "spotify", "qq音乐"],
  ["邮件", "邮箱", "收件箱", "发信", "mail", "email", "inbox", "gmail", "outlook"], ["日历", "日程", "会议", "开会", "约会", "行程", "calendar", "schedule", "meeting", "appointment"], ["聊天", "消息", "群", "微信", "wechat", "telegram", "whatsapp", "飞书", "钉钉", "slack", "teams", "chat", "message"],
  ["钱", "花销", "花费", "账", "账单", "记账", "预算", "价格", "报销", "发票", "付款", "bill", "bills", "expense", "budget", "price", "invoice", "receipt", "money"], ["文件", "文档", "文件夹", "目录", "报告", "word", "pdf", "file", "files", "folder", "document", "report"], ["表格", "表", "数据", "excel", "csv", "sheet", "spreadsheet", "table"],
  ["代码", "仓库", "提交", "分支", "程序", "code", "repo", "repository", "commit", "branch", "github", "git"], ["图片", "照片", "截图", "画", "image", "picture", "photo", "screenshot"], ["电脑", "屏幕", "窗口", "鼠标", "键盘", "computer", "screen", "window", "windows"],
  ["吃", "菜", "饭", "餐厅", "外卖", "口味", "忌口", "food", "meal", "restaurant", "lunch", "dinner"], ["家", "家人", "妈妈", "爸爸", "孩子", "老婆", "老公", "family", "mother", "father"], ["旅行", "旅游", "出差", "机票", "酒店", "travel", "trip", "flight", "hotel"], ["天气", "下雨", "气温", "weather", "rain"], ["语言", "中文", "英文", "语气", "称呼", "language", "chinese", "english", "tone"],
];
const LATIN = /^[a-z0-9 ]+$/;
/** Is this word in that text? Latin words whole, so that "edge" is not in "knowledge". */
export const holds = (text: string, word: string): boolean => LATIN.test(word) ? new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`).test(text) : text.includes(word);
export const plainText = (text: string): string => text.toLowerCase().normalize("NFKC");
/** Of the kinds of things the question is about, how many this text is about too. */
export function akin(query: string, text: string): number {
  const asked = plainText(query), said = plainText(text);
  let count = 0;
  for (const words of KIN) if (words.some((word) => holds(asked, word)) && words.some((word) => holds(said, word))) count += 1;
  return count;
}
