/** The lessons. Short sentences, one thing at a time, with examples that fill the form. */
import type { Making } from "./api";
import type { Text } from "./i18n";

const w = (zh: string, en: string): Text => ({ zh, en });
export type Block = { h: Text } | { p: Text } | { steps: readonly Text[] } | { tip: Text } | { examples: readonly string[] } | { /** What this computer is advised to use, read live. */ suits: readonly Making[] } | { pairs: readonly (readonly [Text, Text])[] } | { table: { head: readonly Text[]; rows: readonly (readonly Text[])[] } } | { go: { view?: "models" | "engine" | "create" | "loras" | "flows"; train?: boolean; drawer?: "settings" | "stages" | "nodes"; label: Text } };
export interface Lesson { id: string; group: "start" | "make" | "better" | "deeper"; title: Text; lead: Text; minutes: number; blocks: readonly Block[] }

export const LESSONS: readonly Lesson[] = [
  {
    id: "start", group: "start", minutes: 3, title: w("开始之前：三样东西", "Before you start: three things"), lead: w("画图要有人想、有人画、还要有颜料。", "Drawing takes someone to think, someone to draw, and paint."),
    blocks: [
      { pairs: [
        [w("ComfyUI（画的人）", "ComfyUI (the one who draws)"), w("一个独立的程序，装在你的电脑上，用显卡把噪点变成画面。Xueness 负责启动它、给它派活、把结果拿回来。它只听这台电脑的，不对外开放。", "A separate program on your computer that turns noise into pictures on your graphics card. Xueness starts it, gives it work and fetches the results. It listens to this computer only.")],
        [w("模型文件（颜料）", "Model files (the paint)"), w("几 GB 到几十 GB 的大文件，学过很多图片。不同的模型擅长不同的事。只下载一次。", "Large files, from a few to tens of gigabytes, that have learned from many pictures. Each is good at different things. You download them once.")],
        [w("文本模型（想的人）", "A text model (the one who thinks)"), w("就是你在 Xueness 里聊天用的模型。它把你的一句话写成完整的提示词，挑工作流，定尺寸和时长。没有它也能画，只是要自己写提示词。", "The model you chat with in Xueness. It turns your sentence into a full prompt, picks the workflow and sets size and length. You can draw without it by writing the prompt yourself.")],
      ] },
      { h: w("你的电脑适合什么", "What suits your computer") },
      { suits: ["t2i", "edit", "t2v", "i2v"] },
      { p: w("看两个数字：显存决定模型能不能整个放进显卡，内存决定放不下的部分有没有地方待。做视频最好有 32 GB 内存，最大的几个模型要 64 GB。", "Two numbers matter. Video memory decides whether the whole model fits on the card; RAM decides whether there is room for the rest. For video 32 GB of RAM is good, and the largest models want 64 GB.") },
      { tip: w("没有独立显卡也能跑，但一张图可能要很多分钟，视频基本不行。这些都是按文件大小算的，不是实测；画过一次以后，模型页会显示你这台电脑真正用了多久。", "Without a graphics card it still works, but one picture can take many minutes and video is out of reach. These are estimates from file sizes, not measurements; once you have drawn something, the Models page shows how long it really took here.") },
      { go: { view: "models", label: w("看看我的电脑适合哪些", "See what suits my computer") } },
    ],
  },
  {
    id: "first-picture", group: "start", minutes: 4, title: w("第一张图", "Your first picture"), lead: w("从一句话到一张图。", "From a sentence to a picture."),
    blocks: [
      { steps: [w("在输入框写一句你想要的画面。中文就好，不用学什么格式。", "Write the picture you want in the box. Plain words will do."), w("点「构思」。文本模型会写出完整的提示词，选好工作流和尺寸，列成一张计划。", "Press \"Plan it\". The text model writes the full prompt, chooses a workflow and a size, and lays them out as a plan."), w("看一眼计划。哪里不对就直接改字，或者点「重新想」。", "Read the plan. Change the words where they are wrong, or press \"Think again\"."), w("点「开始画」。画面会从一片噪点里慢慢显出来，这就是扩散模型的工作方式。", "Press Draw. The picture slowly appears out of noise; that is how a diffusion model works."), w("不满意就点「换个种子再来」。同样的描述，每个种子都是另一张画。", "Not happy? Press \"Another one\". Every seed gives another picture for the same words.")] },
      { examples: ["lighthouse", "hawker", "poster", "product"] },
      { h: w("一次要多几张", "Several at once") },
      { p: w("第一次很少刚刚好。把「1 份」改成 4 份，挑最好的一张，再从它继续改，比一直重写描述快得多。", "The first one is rarely right. Set the count to 4, pick the best and go on from there. That is faster than rewriting the description again and again.") },
      { tip: w("第一次用一个模型时，前面会停一阵子，那是在把几 GB 的文件读进内存。第二张就快了。", "The first run with a model pauses at the start, while gigabytes are read from disk. The second is faster.") },
    ],
  },
  {
    id: "choose", group: "start", minutes: 4, title: w("怎么挑模型", "Choosing a model"), lead: w("先说要做什么，再看这台电脑，最后看许可证。", "Say what you want to make, look at the computer, then at the licence."),
    blocks: [
      { p: w("画图、改图、做视频用的是不同的模型，每个月都有新的。你不用全部认识：「模型」页会按你的显卡，为每件事挑三个。", "Drawing, editing and video take different models, and new ones appear every month. You need not know them all: the Models page picks three for each job, to suit your card.") },
      { pairs: [[w("α 推荐", "α Recommended"), w("分数、速度和下载大小放在一起最划算。不想研究就用它", "The best balance of score, speed and download. Take it if you would rather not think about it")], [w("β 更快", "β Faster"), w("至少快一半，适合试想法", "At least half again as fast; good for trying ideas")], [w("γ 更强", "γ Stronger"), w("盲测分数更高，但更慢或更大，适合最后出成品", "Scores higher, but slower or larger; good for the final piece")]] },
      { h: w("那张星图怎么看", "Reading the star chart") },
      { steps: [w("越高，画质的盲测分数越高：很多人在不知道是谁画的情况下，两张里挑一张，挑出来的分数。", "Higher is a better score. It comes from many people choosing between two pictures without knowing which model made them."), w("越靠右越快。圆越大，要的显存越多。", "Further right is faster. A larger circle needs more video memory."), w("圆里实心的部分，是放得进你的显存的部分。没填满的会借用内存，慢一些。", "The solid part of a circle is what fits in your video memory. The rest borrows RAM and is slower."), w("虚线下面的模型没有公开的盲测成绩，不代表不好，只是没有数字可以比。", "Models below the dashed line have no public score. That does not make them bad; there is just nothing to compare.")] },
      { h: w("下载之前看三件事", "Three things to check before a download") },
      { steps: [w("大小：几 GB 到几十 GB，磁盘要多留一些。", "Size: from a few to tens of gigabytes; leave some disk space free."), w("许可证：标着「不可商用」的只能自己玩。要接单、要卖，就打开「只推荐可以商用的」。", "Licence: \"Non-commercial\" is for yourself only. For paid work turn on \"Only for commercial use\"."), w("要不要登录：有些模型要先在 Hugging Face 登录并同意许可证。同意以后填上你自己的 Token，就能在这里下载。", "Account: some models ask you to sign in to Hugging Face and accept a licence. After that add your own token and they download here.")] },
      { tip: w("同一个模型常有几种精度。int8 或 fp8 是压缩过的，小一半，画质几乎一样，默认就下载这种。显存很宽裕才需要 bf16。", "One model often comes in several precisions. int8 and fp8 are compressed: half the size, nearly the same quality, and what is downloaded by default. bf16 is only worth it with plenty of video memory.") },
      { go: { view: "models", label: w("去挑模型", "Choose a model") } },
    ],
  },
  {
    id: "words", group: "start", minutes: 5, title: w("怎么说，它才听得懂", "How to say it"), lead: w("说你看得见的东西，不要说感觉。", "Say what can be seen, not what is felt."),
    blocks: [
      { p: w("模型没有想象力，只有见过的画面。「一张震撼的图」它不知道怎么画；「仰拍，乌云压在教堂尖顶上」它就懂。", "A model has no imagination, only pictures it has seen. \"A stunning image\" tells it nothing; \"seen from below, dark clouds over a church spire\" does.") },
      { h: w("五件事，按这个顺序", "Five things, in this order") },
      { pairs: [[w("谁或什么", "Who or what"), w("一只橘猫，坐着，眼睛看镜头", "An orange cat, sitting, looking at the camera")], [w("在哪里", "Where"), w("旧书店的窗台上，后面是书架", "On the window sill of an old bookshop, shelves behind")], [w("怎么拍或怎么画", "How it is shot or drawn"), w("35 毫米胶片照片，浅景深；或者水彩、像素画、版画", "35 mm film photograph, shallow depth of field; or watercolour, pixel art, linocut")], [w("什么光", "What light"), w("下午的斜光，灰尘在光里飘", "Low afternoon light with dust in it")], [w("怎么摆", "How it is arranged"), w("猫在左边三分之一，右边留空", "The cat in the left third, empty space on the right")]] },
      { h: w("常见的误会", "Common mistakes") },
      { steps: [w("写「不要有人」，反而容易出现人。直接写「空无一人的街道」。", "\"No people\" often brings people. Write \"an empty street\"."), w("一句话里塞五个主角，它会混在一起。先画一两个，其它的用「局部重画」加进去。", "Five characters in one sentence get mixed up. Draw one or two and add the others with Repaint."), w("要出现的字用引号括起来，越短越准。", "Put lettering in quotes; the shorter, the more accurate."), w("「杰作、8K、超清」对新模型基本没用，不如多写一句光线。", "\"Masterpiece, 8K\" does nothing for newer models; one more phrase about light does.")] },
      { tip: w("文本模型会替你做这些。看它写的提示词，就是最快的学习方法。", "The text model does all this for you. Reading what it writes is the quickest way to learn.") },
      { examples: ["icon", "poster"] },
    ],
  },
  {
    id: "change", group: "make", minutes: 5, title: w("改一张图：三种改法", "Changing a picture: three ways"), lead: w("改图、重画、局部重画，看起来像，用处不同。", "Edit, Redraw and Repaint look alike but do different things."),
    blocks: [
      { table: { head: [w("想要", "You want"), w("用", "Use"), w("说什么", "What to say")], rows: [
        [w("换颜色、换背景、换衣服，人不能变", "Another colour, background or outfit, the same person"), w("改图", "Edit"), w("一句命令：把……换成……，其余不动", "An order: change … to …, keep the rest")],
        [w("整张变成另一种风格", "Another style for the whole picture"), w("重画", "Redraw"), w("新的样子：水墨画，留白多", "The new look: ink painting, much empty space")],
        [w("只动一小块，别处一个像素都不变", "Only one spot, not a pixel elsewhere"), w("局部重画", "Repaint"), w("那一块应该是什么：空的木桌面", "What should be there: an empty wooden table")],
      ] } },
      { h: w("局部重画的步骤", "How to repaint") },
      { steps: [w("放一张图，点「涂出要重画的地方」。", "Add a picture and press \"Paint the part to redraw\"."), w("涂得比那样东西稍大一圈，连影子一起涂。", "Paint slightly beyond the object, and its shadow too."), w("描述写的是涂过之后那里应该有什么，不要写「去掉」。", "Describe what should be there afterwards; do not write \"remove\"."), w("接缝明显，就把「扩边」调大；改得不够，就把「改动幅度」调高。", "If the seam shows, raise \"Grow the area\". If it changed too little, raise \"Amount of change\".")] },
      { examples: ["bag", "background", "repaint"] },
      { tip: w("改图最多可以放两张（Qwen 可以四张）：「把图 2 的外套穿到图 1 的人身上」。", "Edit takes up to two pictures (Qwen up to four): \"Put the coat from image 2 on the person in image 1\".") },
    ],
  },
  {
    id: "style", group: "make", minutes: 4, title: w("换风格", "Another style"), lead: w("关键只有一个数字：改动幅度。", "One number decides: the amount of change."),
    blocks: [
      { table: { head: [w("改动幅度", "Amount of change"), w("会怎样", "What happens")], rows: [[w("0.2 – 0.35", "0.2 – 0.35"), w("只动质感，几乎认得出每个细节", "Only the texture; nearly every detail stays")], [w("0.45 – 0.6", "0.45 – 0.6"), w("风格换了，构图还在。从这里开始试", "A new style with the old composition. Start here")], [w("0.7 – 0.85", "0.7 – 0.85"), w("只留大概的位置和颜色", "Only rough positions and colours remain")], [w("1", "1"), w("等于重新画一张", "The same as a new picture")]] } },
      { examples: ["ink"] },
      { h: w("用 LoRA 固定一种风格", "Keep one style with a LoRA") },
      { p: w("LoRA 是一个小文件，教会模型某种画风或某个人物。到「LoRA 市场」装一个，在「更多设置」里打开它，强度从 0.8 试起。它必须和主模型是同一系列：SDXL 的 LoRA 不能用在 Z-Image 上。", "A LoRA is a small file that teaches a model one style or one character. Install one from the LoRA market, switch it on under More settings and start at a strength of 0.8. It must belong to the same family: an SDXL LoRA does not work with Z-Image.") },
      { tip: w("要一套风格统一的图，就固定种子、固定风格那半句话，只换主角。", "For a consistent set, keep the seed and the style half of the sentence, and change only the subject.") },
    ],
  },
  {
    id: "lora", group: "make", minutes: 5, title: w("用 LoRA 换风格", "Another style with a LoRA"), lead: w("一个小文件，给模型加一种画风。", "A small file that gives the model a style."),
    blocks: [
      { p: w("主模型什么都会一点，LoRA 只教它一件事：一种画风、一种材质，或者一个人物。它不能单独画图，而且只配它自己的那个模型：给 Krea 2 做的，Z-Image 用不了。", "The main model knows a little of everything; a LoRA teaches it one thing: a style, a material or a character. It can not draw alone, and it only works with the model it was made for: one for Krea 2 does nothing for Z-Image.") },
      { h: w("找一个，装上", "Find one and install it") },
      { steps: [w("打开「LoRA」，先选底模：你有的、画室会画的，或者社区里任何一个。再搜「水彩」「剪纸」这样的词，英文词能找到更多；成人/NSFW 题材也可以直接搜。", "Open LoRA and choose the base model: one you have, one the studio draws with, or any the community uses. Search any keywords including adult/NSFW ones."), w("点开看它的说明、许可证和触发词。要拿去卖的图，先看能不能商用。有的文件要登录才给下载，填上你自己的 Key 就行。", "Open one and read its description, licence and trigger words. For work you sell, check that commercial use is allowed. Some files want an account; your own key opens them."), w("安装前只做病毒与代码注入安全检查（不审题材），通过后点「安装」即可。在对话里也可以直接让模型用 comfyui_lora 工具自己搜索安装。", "Before installing it only runs a virus and code-injection safety check (never topic review); press Install once it passes. In chat, the model can also search and install LoRAs itself with comfyui_lora.")] },
      { h: w("只查安全，不查题材", "Safety only, never topic") },
      { p: w("安全检查只拦病毒、可执行代码注入、非 safetensors 文件或损坏夹带的文件，不限制画风、题材或用途，也不需要签字。", "The safety check only blocks viruses, executable code injection, non-safetensors files or corrupted payloads. It never limits style, subject matter or use, and never asks for a signature.") },
      { h: w("用起来", "Use it") },
      { steps: [w("在「更多设置」的 LoRA 里点它的名字，它就打开了。最多同时用 5 个。", "Under LoRA in More settings press its name to switch it on. Up to 5 work at once."), w("λ 是强度，从 0.8 试起。太重就降到 0.6，不明显就加到 1。", "λ is the strength; start at 0.8. Go down to 0.6 when it is too much, up to 1 when it hardly shows."), w("点它的触发词，加进你的描述。很多 LoRA 要看到这个词才会起作用。", "Press its trigger words to add them to your text. Many LoRAs only act when they see that word."), w("固定种子，开和不开各画一张，差别就清楚了。", "Keep the seed and draw once with it and once without; then the difference is clear.")] },
      { h: w("没有效果？", "No effect?") },
      { steps: [w("看它下面有没有写「不是给这个模型做的」。有的话，这次根本没用它。", "See whether it says that it was not made for this model. If so, it was left out."), w("看触发词在不在描述里；用文本模型构思的话，也看看计划里的提示词还有没有它。", "See whether the trigger word is in your text, and still in the plan's prompt when a text model wrote one."), w("一次只开一个，几个画风叠在一起会互相抵消。", "Use one at a time; several styles together cancel each other out.")] },
      { go: { view: "loras", label: w("打开 LoRA 市场", "Open the LoRA market") } },
    ],
  },
  {
    id: "train", group: "make", minutes: 6, title: w("用自己的图片练一个 LoRA", "Making a LoRA from your own pictures"), lead: w("教模型认识一个人物、一样东西或一种画风。", "Teach the model a character, a thing or a style."),
    blocks: [
      { p: w("市场里找不到的，可以自己练：你的原创角色、家里的猫、店里的产品、你自己的画风。二十张左右的图就够，要紧的是图挑得好。", "What the market does not have you can make: your own character, your cat, the product you sell, the way you draw. About twenty pictures will do; what counts is choosing them well.") },
      { h: w("挑图", "Choosing the pictures") },
      { pairs: [[w("人物或物品", "A character or thing"), w("同一个对象，角度、表情、远近、背景都要有变化。背景老是一样，它会连背景一起记住", "The same one, with varied angles, expressions, distances and backgrounds. If the background never changes it is learned as well")], [w("画风", "A style"), w("画的东西越杂越好，画法要一致", "As many different subjects as you can, all drawn the same way")], [w("动作或概念", "A pose or idea"), w("每张都有那个动作，人、衣服和场景都不同", "The pose in every picture, with other people, clothes and places")]] },
      { h: w("三步", "Three steps") },
      { steps: [w("打开「LoRA」里的「自己练」，说清楚教什么、给哪个模型用。触发词会自动编一个，画图时靠它叫出来。", "Open LoRA, Make your own, and say what it is to learn and for which model. A trigger word is made up for you; it calls up what you taught."), w("把图片拖进来，点「自动写说明」，再读一遍。写出来的以后都能换，没写的会学进 LoRA。所以练猫的时候，别写它的花纹。", "Drop the pictures in, press Write captions, and read them through. What a caption names can change later; what it leaves out becomes the LoRA. So for your cat, do not mention its markings."), w("选在哪里练，点开始。步数已经按图片数量算好，不用改。", "Choose where to train and press Start. The number of steps follows from your pictures; leave it.")] },
      { h: w("在哪里练", "Where to train") },
      { table: { head: [w("用什么", "With"), w("好处", "Good"), w("要留意", "Mind")], rows: [
        [w("ai-toolkit", "ai-toolkit"), w("效果好，会的模型多，中途存很多份给你挑", "Good results, many models, many saves to choose from"), w("要另外装，要 NVIDIA 显卡，会再下载一份底模", "A separate program; needs an NVIDIA card and downloads the base model again")],
        [w("ComfyUI", "ComfyUI"), w("不用另外装，适合试手", "Nothing to install; good for a first try"), w("实验功能，中途没有存档，停下就没了", "Experimental; no saves on the way, stopping loses all")],
        [w("别的训练器", "Another trainer"), w("素材文件夹拿去就能用", "The folder works as it is"), w("要自己设定", "You set it up yourself")],
      ] } },
      { h: w("挑一份", "Choosing a save") },
      { p: w("练久了会变成照抄。所以 ai-toolkit 中途会存大约十份，练完以后点「每份画一张来比」，同一句话每份画一张，挑像你要的、又没有照搬训练图的那份。", "Trained for too long it only copies. That is why ai-toolkit saves about ten times on the way. Afterwards press Draw one with each: the same words for every save. Take the one that looks right and does not copy your pictures.") },
      { steps: [w("每张都像训练图，或者颜色过火：选早一点的。", "All look like the training pictures, or the colours burn: take an earlier one."), w("和不用 LoRA 差不多：选晚一点的，或者多加几张图再练。", "It looks like the one without: take a later one, or add pictures and train again."), w("用的时候太重就把 λ 降到 0.8。", "If it is too strong in use, lower λ to 0.8.")] },
      { p: w("ai-toolkit 的页面默认没有密码，同一个网络里的人都能打开，请在信得过的网络里用。", "ai-toolkit's page has no password by default, and everybody on the same network can open it; use it on networks you trust.") },
      { tip: w("练一次要几十分钟到几个小时，这段时间显卡是满的，先别画图或玩游戏。", "One training takes from some tens of minutes to hours, and the graphics card is busy all along; leave drawing and games for later.") },
      { h: w("哪些图不能用", "Pictures you may not use") },
      { p: w("只用你自己的，或者得到允许的。里面有真人，要本人同意。底模的许可证也管着练出来的 LoRA：底模不可商用，它也不可以。MiniMax H3 生成的图不能拿来练别的模型。", "Use only your own, or ones you were given leave for. Real people have to agree. The base model's licence also covers the LoRA: if one may not be used commercially, neither may the other. Pictures made with MiniMax H3 may not train other models.") },
      { go: { view: "loras", train: true, label: w("去练一个", "Make one") } },
    ],
  },
  {
    id: "reverse", group: "make", minutes: 3, title: w("从图片反推提示词", "From a picture to a prompt"), lead: w("看到喜欢的图，让模型说出它该怎么写。", "See a picture you like and let a model put it into words."),
    blocks: [
      { p: w("这里要用看得懂图片的模型：Xueness 里的文本模型，或者本机 ComfyUI 里的看图模型，后者的图片不会离开这台电脑。它看完图，写出一段可以直接拿来画的提示词。", "This needs a model that can see pictures: a text model of Xueness, or the vision model in ComfyUI here, with which the picture never leaves this computer. It looks at yours and writes a prompt you can draw with.") },
      { steps: [w("在「创作」里点「从图片反推」，把图片拖进去。", "Under Create press \"From a picture\" and drop your picture there."), w("选要什么：「整张复现」把内容和画风都写下来；「只要画风」只写颜色、光线和笔触；「只要构图」只写东西怎么摆。", "Choose what to take: the whole picture, with content and style; only the style, meaning colour, light and brushwork; or only the layout, meaning where things are."), w("读一遍，把看错的地方改掉。数量、文字和左右最容易错。", "Read it and correct what it got wrong. Counts, lettering and left or right go wrong most often."), w("点使用，它就进了描述框，再照平常那样画。", "Use it: it goes into your text, and you draw as usual.")] },
      { tip: w("想画自己的内容、用那张图的味道，就选「只要画风」，再在前面写上你要画什么。", "To draw your own subject in that look, take only the style and write your subject in front of it.") },
      { h: w("它做不到的", "What it can not do") },
      { p: w("它写的是看到的样子，不是原作者真正用的提示词，也猜不出用了哪个模型、种子或 LoRA。所以画出来会像，不会一模一样。想保留原图、只改一点，请用「改图」。", "It describes what it sees. It does not know the prompt, model, seed or LoRA the maker used, so the result is alike, never the same. To keep the picture and change only a part, use Edit.") },
      { p: w("ComfyUI 存的 PNG 往往带着原来的工作流，用「打开文件」读它，比反推准得多。", "A PNG saved by ComfyUI often carries its own workflow; \"Open a file\" reads it, which is far more exact.") },
      { go: { view: "create", label: w("去试一试", "Try it") } },
    ],
  },
  {
    id: "bigger", group: "make", minutes: 2, title: w("放大和修复", "Upscaling and restoring"), lead: w("先画小，满意了再放大。", "Draw small, enlarge once you like it."),
    blocks: [
      { p: w("直接画很大的图又慢又容易出怪事，例如两个头，因为模型是用一百万像素左右的图学的。正确的顺序是先画 1024，再放大两倍。", "Drawing very large straight away is slow and goes wrong, with two heads for instance, because models learned at about one megapixel. Draw at 1024 and then enlarge twice.") },
      { steps: [w("在结果下面点「放大」，或者选「放大」再放一张图。", "Press Upscale below a result, or choose Upscale and add a picture."), w("倍数先用 2。4 倍的像素是 16 倍，显存和时间也跟着涨。", "Start with 2. Four times the size is sixteen times the pixels, and memory and time grow with it."), w("旧照片、模糊截图也可以放进来，它会补上合理的细节。补出来的是猜的，不是原来就有的。", "Old photos and blurry screenshots work too. The detail it adds is a good guess, not what was really there.")] },
      { examples: ["sharp"] },
    ],
  },
  {
    id: "first-video", group: "make", minutes: 5, title: w("第一段视频", "Your first video"), lead: w("一个动作，一个镜头，五秒。", "One motion, one camera move, five seconds."),
    blocks: [
      { p: w("视频是几十到一百多张互相连贯的图，所以比画图慢几十倍。先用小尺寸、三秒，看动作对不对，再做正式的。", "A video is dozens of pictures that must agree with each other, so it takes many times longer than one picture. Try it small and three seconds long first; make the real one when the motion is right.") },
      { h: w("用哪个模型", "Which model") },
      { suits: ["t2v", "i2v"] },
      { p: w("视频模型差别很大：有的几秒一段、画面精细，有的连声音一起做。带声音的有 MiniMax H3 和 LTX 系列；显存只有 6 到 8 GB，就从 Wan 2.1 1.3B 或 Wan 2.2 5B 试起。", "Video models differ a lot: some make fine pictures for a few seconds, some make sound as well. MiniMax H3 and the LTX series have sound; with 6 to 8 GB of video memory start with Wan 2.1 1.3B or Wan 2.2 5B.") },
      { h: w("怎么写", "How to write it") },
      { steps: [w("先说谁在哪里，再说什么在动，最后说镜头。", "Say who is where, then what moves, then what the camera does."), w("动作要能在几秒里做完。「她走进房间坐下开始弹琴」太多了。", "The motion must fit the seconds. \"She enters, sits down and starts to play\" is too much."), w("镜头只选一个：慢慢推近、缓缓右移、跟着走，或者不动。", "Choose one camera move: slow push-in, gentle pan, following, or none."), w("用 H3 的话，可以写声音：「雨声，远处有车」；说话的内容放在引号里。", "With H3 you can write sound: \"rain, distant traffic\"; put spoken words in quotes.")] },
      { examples: ["tea", "street"] },
      { tip: w("HappyWan 是阿里 2026 年 12 月推出的云端模型，没有公开的模型文件，所以不能在这里用。能在自己电脑上跑的最新一代 Wan 是 2.2。", "HappyWan is a cloud model Alibaba launched in December 2026. It has no public model files, so it cannot run here. The newest Wan that runs on your own computer is 2.2.") },
    ],
  },
  {
    id: "animate", group: "make", minutes: 4, title: w("让一张图动起来", "Bringing a picture to life"), lead: w("想控制画面，就先画好第一帧。", "To control the look, draw the first frame first."),
    blocks: [
      { p: w("直接从文字做视频，画面长什么样要碰运气。先画一张满意的图，再让它动，成功率高得多，这也是做短片的人常用的顺序。", "From text alone, the look of a video is a matter of luck. Draw a picture you like and then animate it; that works far more often, and it is how most short films are made.") },
      { steps: [w("在结果下面点「让它动起来」。", "Press Animate below a result."), w("只写接下来什么在动，不要再描述画面里已经有的东西。", "Write only what moves next, not what the picture already shows."), w("形状选和原图一样的，不然会被裁掉一部分。", "Choose the same shape as the picture, or part of it is cut off."), w("H3 还可以加「最后一帧」，它会把中间补出来。", "With H3 you can also add a last frame, and it fills in what lies between.")] },
      { examples: ["portrait", "landscape"] },
      { h: w("想做更长的", "Making it longer") },
      { p: w("一次做十几秒以上，脸和衣服会慢慢走样。拆成几段：把每段最后一帧存下来，当作下一段的第一帧，再用剪辑软件接起来，在变样之前切镜头。", "Beyond some ten seconds faces and clothes begin to drift. Split it: save the last frame of each part as the first frame of the next, join them in an editor, and cut before the drift shows.") },
    ],
  },
  {
    id: "faster", group: "better", minutes: 4, title: w("快一点、省一点", "Faster and lighter"), lead: w("时间和显存都花在像素上。", "Time and memory go into pixels."),
    blocks: [
      { steps: [w("尺寸：长宽各减四分之一，时间差不多省一半。", "Size: a quarter off each side saves about half the time."), w("步数：Z-Image 用 8 步，Klein 用 4 步，再多几乎看不出差别。", "Steps: 8 for Z-Image, 4 for Klein; more makes hardly any difference."), w("视频的「快速」：Wan 14B 从 20 步变成 4 步，H3 从 20 步变成 8 步。", "Fast for video: Wan 14B goes from 20 steps to 4, H3 from 20 to 8."), w("「省显存」：把读提示词的模型放到处理器上，画图的模型就更宽裕。", "\"Save video memory\" reads the prompt on the processor and leaves the card to the picture model."), w("用完记得在「引擎」里点「释放显存」，再去玩游戏或跑本机文本模型。", "Press \"Free video memory\" under Engine before a game or a local text model.")] },
      { tip: w("文本模型如果也跑在这张显卡上，两个会抢显存。先让它写好计划，再开始画；或者文本模型用云端的。", "If the text model runs on the same card, the two compete for memory. Let it finish the plan before drawing, or use a cloud model for text.") },
      { p: w("网上常见的一长串启动参数大多是旧版本留下的。ComfyUI 官方现在的建议是全部去掉，让它自己安排。", "Long lists of start options found online are mostly left over from old versions. ComfyUI's own advice today is to remove them all.") },
      { go: { drawer: "settings", label: w("打开更多设置", "Open More settings") } },
    ],
  },
  {
    id: "again", group: "better", minutes: 2, title: w("复现、比较、一点点改", "Repeat, compare, change a little"), lead: w("种子是这张图的身份证。", "The seed is a picture's identity."),
    blocks: [
      { p: w("每张图都从一片噪点开始，种子决定是哪一片。种子、设置和模型都一样，画出来就是同一张。所以想知道某个设置有什么用，就固定种子，只改那一项。", "Every picture starts from noise, and the seed decides which noise. With the same seed, settings and model you get the same picture. To learn what a setting does, keep the seed and change only that.") },
      { steps: [w("在「仓库」里点开一张，看得到它的种子、全部设置，和每一段采样的画面。", "Open a piece in the gallery to see its seed, all settings and the picture of every stage."), w("「原样重做」得到同一张；「换个种子再来」得到另一张。", "\"Make it again\" gives the same one, \"Another one\" a different one."), w("「改设置再画」会把所有设置放回创作台，种子也固定住。", "\"Change settings\" puts everything back into the form, with the seed kept.")] },
      { tip: w("换了显卡、驱动或 ComfyUI 版本，同样的种子也可能有细小差别，这是正常的。", "After a new card, driver or ComfyUI version the same seed can differ slightly. That is normal.") },
    ],
  },
  {
    id: "stages", group: "better", minutes: 5, title: w("一采、二采是什么", "First and second sampling"), lead: w("先把构图定下来，再把细节画出来。", "Settle the picture first, then draw the detail."),
    blocks: [
      { p: w("采样就是从一片噪点里把画面画出来。画完一次叫一采。在画好的图上重新加一点噪点，再画一遍，就是二采：大的构图留着，细节和质感重新画。", "Sampling is drawing a picture out of noise. Doing it once is the first sampling. Putting some noise back on the finished picture and drawing again is the second: the layout stays, detail and texture are drawn anew.") },
      { p: w("两次可以用不同的模型。例如 MOSS-Image 听话、会写字，让它定构图；Krea 2 的光影和质感好，让它收尾。这就是大家说的「MOSS 一采，Krea 2 二采」。", "The two can use different models. MOSS-Image, for one, follows the prompt and writes well, so it settles the picture; Krea 2 has the better light and texture, so it finishes. That is what people mean by \"MOSS first, Krea 2 second\".") },
      { h: w("最要紧的一个数字：denoise", "The number that matters most: denoise") },
      { table: { head: [w("denoise", "denoise"), w("会怎样", "What happens")], rows: [[w("0.15 到 0.25", "0.15 to 0.25"), w("几乎和一采一样，只补一点细节", "Almost the same picture with a little more detail")], [w("0.3 到 0.45", "0.3 to 0.45"), w("构图不变，质感换成二采的模型；大多数人用这一段", "Same layout with the second model's texture; where most people are")], [w("0.5 到 0.65", "0.5 to 0.65"), w("细节会改，脸可能变样", "Details change, and faces may")], [w("0.7 以上", "0.7 and more"), w("差不多重新画，只留大概的构图", "Nearly a new picture that keeps only the rough layout")]] } },
      { steps: [w("到「工作流」页挑一个，点「用它」。创作页的画布会把它排成一条线，每次采样各有一张图。", "Pick one on the Workflows page and press \"Use it\". The canvas on the Create page lays it out as one line, with a picture for every sampling."), w("点开「二采」，拖 denoise，点「照原文画」或「构思」。", "Open the second sampling, drag denoise, then press \"Draw as written\" or \"Plan it\"."), w("画完以后点开「一采」，就看得到它的画面。在「二采」上点对比图标，左右拉着比；旁边的图标会把改动过的地方点亮。", "When it is done, open the first sampling to see its picture. On the second one, the compare icon lays both over each other, and the icon beside it lights up what changed."), w("想比较不同的 denoise，先把种子固定，每次只改这一项。", "To compare values of denoise, keep the seed and change only that."), w("调好了就点存盘图标，下次在「我的」里直接用。", "Once it suits you, press the save icon; it waits under \"Mine\" from then on.")] },
      { h: w("要更大的图", "For a larger picture") },
      { p: w("一采用小尺寸，放大，再二采。小图构图稳，放大以后重画，细节是画出来的，不是拉出来的。显存不够就打开「分块画」，这时 denoise 要低一点，不然每一块各画各的。", "Draw small, enlarge, then sample again. A small picture settles the layout, and detail is then drawn at the larger size and not stretched. When memory is short, draw in tiles; denoise has to be lower then, or every tile goes its own way.") },
      { tip: w("二采不是越多越好。多一次采样就多等一次，也多占一个模型的硬盘。没有哪一种搭配保证更好看，自己比过才算。", "More samplings are not always better. Each takes its time, and each further model its disk space. No pairing is sure to look better; your own comparison is what counts.") },
      { go: { view: "flows", label: w("去看值得试的工作流", "See workflows worth trying") } },
    ],
  },
  {
    id: "graph", group: "deeper", minutes: 6, title: w("看懂节点图", "Reading the node graph"), lead: w("每个方块做一件事，光线从左走到右。", "Each box does one thing, and light travels from left to right."),
    blocks: [
      { p: w("工作流就是一条流水线。把它想成光学实验台：左边是光源（模型文件），中间是加工，右边是底片。光线的颜色代表传的是什么。", "A workflow is a production line. Think of an optical bench: light sources (model files) on the left, instruments in the middle, film on the right. A beam's colour says what it carries.") },
      { pairs: [[w("主模型、文本编码器、VAE", "Main model, text encoder, VAE"), w("三个文件：会画的、会读字的、负责把压缩的画面还原成像素的", "Three files: one draws, one reads, one turns the compressed picture into pixels")], [w("Prompt", "Prompt"), w("把文字变成模型懂的数字", "Turns words into numbers the model understands")], [w("Canvas", "Canvas"), w("一张空的、充满噪点的画布，尺寸在这里定", "An empty canvas full of noise; its size is set here")], [w("Sampler", "Sampler"), w("真正在画的地方，步数、种子都在这里", "Where the drawing happens; steps and seed live here")], [w("Decode、Save", "Decode, Save"), w("还原成图片，存起来", "Turn it into a picture and store it")]] },
      { steps: [w("平常看「步骤」就够了。想看每个节点，在工作流上面切到「节点图」。", "\"Stages\" is enough for most things. To see every node, switch to \"Nodes\" above the workflow."), w("点一个节点，下面会出现它的设置和连线。", "Click a node to see its settings and connections."), w("用一句话改最省事：「保存之前放大两倍」。每次改动都会先检查，跑不通就退回去重想。", "Changing it with a sentence is easiest: \"enlarge twice before saving\". Every change is checked first and sent back when it would not run."), w("改坏了就撤销，最多能退四十步。", "Undo takes back up to forty steps."), w("红边的节点有问题，上面会说缺什么。", "A red edge marks a problem, with what is missing.")] },
      { go: { drawer: "nodes", label: w("打开节点图", "Open the node graph") } },
    ],
  },
  {
    id: "share", group: "deeper", minutes: 3, title: w("模板、扩展和别人的工作流", "Templates, extensions and other people's workflows"), lead: w("别人做好的，拿来就能用，但先看清楚。", "Use what others made, after a careful look."),
    blocks: [
      { steps: [w("「官方模板」里有几百个 ComfyUI 官方做好的工作流，按用途找。", "\"Templates\" holds hundreds of official workflows, sorted by purpose."), w("「打开文件」可以读 .json，也可以读 ComfyUI 存的 PNG 图片，里面藏着做它的工作流。", "\"Open a file\" reads .json files and PNG pictures saved by ComfyUI, which carry their workflow."), w("打开后先检查：缺模型会给你下载地址，缺节点会告诉你属于哪个扩展。", "It is checked first: missing models come with an address, missing nodes with the extension they belong to."), w("存成文件以后，在 ComfyUI 自己的界面里也能打开。", "A saved file opens in ComfyUI's own interface as well.")] },
      { tip: w("扩展是别人写的程序，会以你的身份在电脑上运行。只装作者信得过、很多人在用的。这里每次都会先问你，而且只装你看到的那个版本。", "An extension is someone else's program and runs with your rights. Install only what comes from people you trust and many use. You are asked every time, and only the version you saw is installed.") },
    ],
  },
  {
    id: "chat", group: "deeper", minutes: 2, title: w("在对话里用", "Using it in a chat"), lead: w("不用离开对话，也能要图。", "Ask for pictures without leaving the chat."),
    blocks: [
      { p: w("在普通对话里直接说「给这篇文章配三张插图，存到 images 文件夹」，主模型会自己写提示词、调用画室、把结果存进工作区。每一步都照你选的权限模式来问你。", "Say \"make three illustrations for this article and save them in images\" in an ordinary chat. The model writes the prompts, uses the studio and saves the results to the workspace, asking you as your permission mode says.") },
      { steps: [w("它可以用工作区里的图片做来源，也可以运行和修改工作流。", "It can use pictures from the workspace, and run or change workflows."), w("它做的东西也会放进「仓库」，标着「对话」。", "What it makes is kept in the gallery as well, marked \"chat\"."), w("它不会自己下载模型或安装扩展，那些要你在这里确认。", "It never downloads models or installs extensions; you confirm those here.")] },
    ],
  },
  {
    id: "rights", group: "deeper", minutes: 3, title: w("能不能用：许可证和分寸", "May I use it: licences and good sense"), lead: w("图是你做的，规矩还是要看。", "You made it, but there are rules."),
    blocks: [
      { table: { head: [w("能商用吗", "Commercial use"), w("例如", "For example")], rows: [[w("可以", "Yes"), w("Z-Image、FLUX.2 Klein 4B、Ming-Image、Wan 2.2、SeedVR2（Apache-2.0 或 MIT）；SDXL 1.0 另有使用限制", "Z-Image, FLUX.2 Klein 4B, Ming-Image, Wan 2.2, SeedVR2 (Apache-2.0 or MIT); SDXL 1.0 with use restrictions")], [w("有条件", "With conditions"), w("年营收低于某个数才免费：Krea 2 是 100 万美元，LTX 是 1000 万，MiniMax H3 是 2000 万。H3 还不适用于欧盟、英国、韩国和美国", "Free below a yearly revenue: USD 1M for Krea 2, 10M for LTX, 20M for MiniMax H3. H3 also leaves out the EU, the UK, South Korea and the USA")], [w("不可以", "No"), w("Qwen Image 2.1、FLUX.2 Dev、Fibo 2.0、Ideogram 4.6：只限研究和非商业用途", "Qwen Image 2.1, FLUX.2 Dev, Fibo 2.0, Ideogram 4.6: research and non-commercial use only")]] } },
      { p: w("每个模型的许可证都写在「模型」页，打开「只推荐可以商用的」，不能商用的就不会出现。", "Each model's licence is on the Models page. Turn on \"Only for commercial use\" and the others disappear.") },
      { p: w("这是 2026 年 12 月 24 日读到的情况，许可证会变，商用之前请再看一次原文。", "This is as read on 24 December 2026. Licences change, so read the original before commercial use.") },
      { steps: [w("不要拿真人的照片去做他没有同意的事，尤其是会让人误会的画面。", "Do not use a real person's photo for something they have not agreed to, least of all something misleading."), w("发布时说明是 AI 生成的。很多平台和地方有这个要求。", "Say that it was made with AI when you publish it. Many platforms and places require it."), w("模仿在世画家的个人风格，各地的说法不一样，拿去发布或卖之前请三思。", "Rules on imitating a living artist's own style differ from place to place; think twice before publishing or selling.")] },
    ],
  },
];
export const LESSON_GROUPS: readonly { id: Lesson["group"]; name: Text }[] = [{ id: "start", name: w("入门", "First steps") }, { id: "make", name: w("按任务学", "By task") }, { id: "better", name: w("更快更准", "Faster and more precise") }, { id: "deeper", name: w("进阶", "Going deeper") }];
