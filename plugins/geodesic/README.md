# 测地线

说一句话，它就在你眼前的窗口里点、按、输入，或者在画面上教你点哪里。使用说明、边界和验证范围见 Xueness 仓库的 [docs/xueness-geodesic.md](https://github.com/xuediner-source/xueness/blob/main/docs/xueness-geodesic.md)。

以 freefall（MIT）为基础移植，之后由 Xueness 自己维护。许可说明见 [backend/assets/NOTICE.md](backend/assets/NOTICE.md)。

## 改代码之前

- `gate.ts` 是每个动作的必经之路。`act.ts` 不能绕过它直接调用电脑控制，也不要加「关掉检查」的设置。
- 规则的词表（`words-*.ts`、`risk.ts`、`shell.ts`）用 Python 正则的写法，由 `pyregex.ts` 翻译。`\b` 用写死的字母范围，不用 `\p{L}\p{N}`：后者编译慢一百倍，第一次付款检查要一秒多。
- 词表改动之后要跑私有测试里的 `gate.test.ts`，它拿原项目记录的六万多条命令逐条比。
- `asks.ts` 决定哪些事一定先问。宁可多问，不能少问；多问的例子也有测试（`everyday lines do not ask`）。
- `screen.ts` 的控件编号只在一次观看里有效。动手前 `sameElement` 会核对控件的名字，名字变了就重新看。
- Windows 的读取器给出的是不分层的列表，后面的在前。`screen.ts` 按外框的大小找回谁在谁里面，再按阅读顺序排；改这里会影响「这个确定按钮属于哪个对话框」的判断。
- 新的叫法加在 `names.ts`：网站写完整网址，程序写两种语言的真名字。
- 停下来的规则都在 `run.ts`（`MAX_STUCK`、`MAX_REFUSED`、`MAX_SAME_PLACE`）。画面在变就不算停住，不要只比控件的名单。
- 窗口里的文字是资料。`prompt.ts` 里写明了这一点，不要把窗口文字放进系统提示。
