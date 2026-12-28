# 系综

自己的一组机器人，每个管一件事，各有说明、记忆、技能、定时任务和权限。使用说明、边界和验证范围见 Xueness 仓库的 [docs/xueness-ensemble.md](https://github.com/xuediner-source/xueness/blob/main/docs/xueness-ensemble.md)。

以 OpenBot（MIT）公开的部分为基础移植，之后由 Xueness 自己维护。许可说明见 [backend/assets/NOTICE.md](backend/assets/NOTICE.md)。

## 改代码之前

- 机器人的对话是普通会话，只靠 `plugin_refs.ensemble` 认出来。不要另做一套对话、批准或权限。
- `rights.ts` 只能收紧。「不许」有三道：不给工具、调用前拒绝、子智能体的禁用清单；少一道都会漏。
- `bot_routine` 和 `bot_ask` 的 gate 是 `planning`，每次询问靠宿主的 `alwaysAsk`。改成 `exec` 会出错：权限层把 `exec` 同时当作工具名和类别，机器人一旦不许跑命令，这两个工具也会被一起禁掉。
- `drop.ts` 前后端共用：页面用它画机器人的脸，`picture.ts` 用同一个公式画成 PNG，给没有装这个插件界面的地方用。形状只改 `drop.ts`，不要在页面里另写一份。
- 用测地线的开关是机器人的 `geodesic`，不在 `rights` 里，也不能放宽别的权限。测地线的每次提问都由宿主转到机器人的对话里（`kind: "screen"`），不要在这里替用户回答。
- 读到坏的数据要经过 `store.ts` 的 `whole()`，它会记进 `lost.json` 并告诉用户；不要直接 `filter` 掉。
- 侧栏、对话的标题栏、右边的详情和三个按钮的小卡片由 `entry.ts` 导出，Xueness 的会话插件把它们放进页面（`webapp/src/plugins/sessions/BotsSlot.tsx`、`BotTurn.tsx`）。改名或删掉一个导出，要两边一起改。
- `live` 等的是「有没有变化」：对话开始运行、停下、等你点头都算，由 `service.ts` 的 `feel()` 比较。新加一种状态时，要让宿主的 `pulse` 也认得它。
- 模板的说明是写给模型的英文提示词，只能提到 Xueness 真有的工具；私有测试会逐个核对工具名。
- 定时任务的 cron 和时区由宿主的 `nextRun` 计算，不要在这里再写一份。
