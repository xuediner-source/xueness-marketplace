# 测地线

说一句话，它就在屏幕上替你点、按、输入，或者在画面上教你点哪里。使用说明、边界和验证范围见 Xueness 仓库的 [docs/xueness-geodesic.md](https://github.com/xuediner-source/xueness/blob/main/docs/xueness-geodesic.md)。

以 freefall（MIT）为基础移植，之后由 Xueness 自己维护。许可说明见 [backend/assets/NOTICE.md](backend/assets/NOTICE.md)。

## 改代码之前

- `gate.ts` 是每个动作的必经之路。`act.ts` 不能绕过它直接调用电脑控制，也不要加「关掉检查」的设置。
- 规则的词表（`words-*.ts`、`risk.ts`、`shell.ts`）用 Python 正则的写法，由 `pyregex.ts` 翻译。`\b` 用写死的字母范围，不用 `\p{L}\p{N}`：后者编译慢一百倍，第一次付款检查要一秒多。
- 词表改动之后要跑私有测试里的 `gate.test.ts`，它拿原项目记录的六万多条命令逐条比。
- `asks.ts` 决定哪些事一定先问。宁可多问，不能少问；多问的例子也有测试（`everyday lines do not ask`）。
- `screen.ts` 的控件编号只在一次观看里有效。动手前 `sameElement` 会核对控件的名字，名字变了就重新看。
- Windows 的读取器给出的是不分层的列表，后面的在前。`screen.ts` 按外框的大小找回谁在谁里面，再按阅读顺序排；改这里会影响「这个确定按钮属于哪个对话框」的判断。
- 画面可以是整个屏幕（1.2.0 起默认），也可以只有一个窗口；控件的坐标永远是窗口里的点。两边只在 `screen.ts` 的 `toWindow` 和 `toPicture` 里换算，别处不要自己乘比例。
- 点到另一个窗口时，`run.ts` 的 `reach` 先读那个窗口的控件，再过 `gate.ts`。这个顺序不能反：不然别的窗口里的「付款」就不会先问。
- `frontend/TalkBar.tsx` 是屏幕下方的说话条，窗口和麦克风由宿主借给它。它不能自己答应任何问题：说「可以」不算点「允许」。
- 新的叫法加在 `names.ts`：网站写完整网址，程序写两种语言的真名字。
- 动手之前看的画面必须是上一步之后读的。`run.ts` 的 `answered` 先给程序一点时间，再读；模型写字的时间可以抵掉等待，但不能趁模型写字时提前把画面读好留着用：等下一行写出来，那里可能已经换成「付款」，而检查看的还是旧画面（2026-12-31 收到的 1.2.1 就是这样，`stale-screen-20261231.test.ts` 会拦住）。
- `named.ts` 和 `proof.ts` 宁可不认。`named.ts` 只认画面上唯一的、名字完全一样的控件；`proof.ts` 有一个词对不上就交给模型。放宽之前先在 `named-proof-20261231.test.ts` 里加一条「不该认」的例子。
- 按名字做的步骤也走 `run.ts` 的 `act`，和模型写的一样过 `gate.ts`，不要另开一条路。
- 模型用名字写的步骤（`run.ts` 的 `toName`）在执行那一刻才变成带编号的普通命令，然后过 `gate.ts`。不要提前解析，也不要让旧画面的编号在新画面上执行（`foreign`）。例子在 `ahead-20261231.test.ts`。
- 没有名字的输入框里按回车，只有同时满足这些才不问：用户自己说了搜索、打进去的就是用户说的那几个字、这个页面上没有任何「发送」「评论」之类的按钮（`gate.ts` 的 `looksFor`）。
- 浏览器的页面是一点一点交出来的：先没有，再有骨架，最后才全。`run.ts` 的 `page` 等到连续两次看到的差不多才算数。
- 停下来的规则都在 `run.ts`（`MAX_STUCK`、`MAX_REFUSED`、`MAX_SAME_PLACE`）。画面在变就不算停住，不要只比控件的名单。
- 窗口里的文字是资料。`prompt.ts` 里写明了这一点，不要把窗口文字放进系统提示。
