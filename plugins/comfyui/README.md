# ComfyUI 画室

在自己的电脑上画图、做视频：文本模型写提示词、选工作流、连节点，本机的 ComfyUI 生成。使用说明、边界和验证范围见 Xueness 仓库的 [docs/xueness-comfyui-studio.md](https://github.com/xuediner-source/xueness/blob/main/docs/xueness-comfyui-studio.md)。

ComfyUI 是 GPL-3.0 的独立程序，这里没有它的代码，只经本机回环接口使用。第三方说明见 [backend/assets/NOTICE.md](backend/assets/NOTICE.md)。

## 目录

| 路径 | 内容 |
| :-- | :-- |
| `backend/src` | 后端；模块说明见上面的文档 |
| `backend/assets/catalog.json` | 生成的模型目录：家族、文件、工作流，不要手改 |
| `frontend` | 界面；每段文字中英文写在一起（`l("中文", "English")`） |
| `scripts` | 生成目录的脚本，不进插件包 |

## 启动和寻找 ComfyUI

- `engine.ts`：Windows 上直接启动，标准输入不接任何东西，跟着 Xueness 退出靠系统的作业对象。**不要在 Windows 上再加一个读标准输入的线程**：有人在读那条管道时，别处一碰它（包括启动一个会继承它的子进程）就一起停住，ComfyUI 载入时正好会这样，端口永远不开。
- 设成「不跟着退出」时，输出写进文件（`run-log.ts`），不用管道：Xueness 退出后管道没有人读，ComfyUI 下一次输出就会出错。
- `locate.ts` 和 `find.ts`：每次看硬盘都是异步的，不能改回同步的读法。睡着的硬盘或断开的网络盘要几秒到几十秒才回答，同步地看会让整个 Xueness 停住。
- 提交给 ComfyUI 的文件名要用它自己列出来的写法（`work.ts` 的 `asListed`）：Windows 上是反斜杠。

## LoRA 市场

- 来源：Civitai、Hugging Face、魔搭的公开接口，浏览不需要账号。要登录才能下载的，用户可以填自己的 Key（`accounts.ts`），只发给那个网站自己。
- 底模清单实时读（`community.ts`），`lora-bases.ts` 里的名字表只是起点；合不合模型由 `lora-fit.ts` 拿文件里的层去量，不靠名单。
- 安装前先审查：`lora-review.ts` 按规则检查页面和文件头，再由用户选的文本模型判断。通过才能装。
- 没选文本模型，或者模型出错、答得不清楚时，可以换一个模型，也可以签协议自己承担风险。
- 被模型拒绝的不能靠签协议安装，只能换模型再审；规则拦下的（`stop`）谁都不能放行。
- 下载后再核对一次 SHA-256 和文件头，不一致就删掉。装在 ComfyUI 的 `loras/xueness` 里，记录在 `<state>/comfyui/loras.json`。
- 这些判断都在后端 `loras.ts`，页面只负责显示。

## 自己练 LoRA

- `train.ts` 管素材、交接、进度和挑选；`train-sets.ts` 把素材存成普通文件夹（`0001.jpg` + `0001.txt`）；`train-plan.ts` 算步数、查问题。
- `toolkit.ts` 经本机 8675 端口使用 ai-toolkit，走它自己页面用的接口，没有文档，任何意外的回答都要落到一句说得清的话。`toolkit-list.ts` 读它的模型清单：那是一段程序，只当文字读，**不要改成运行它**。
- `train-comfy.ts` 用 ComfyUI 自带的训练节点。里面每个写死的设置都是为了避开一个已知的坑，改之前先看旁边的说明。
- 看图的模型都走 `eyes.ts`：Xueness 的文本模型，或 ComfyUI 文件夹里的看图模型。

## 新出的模型

用户在「模型」页点「加进来」时，`learned.ts` 用 `draft.ts` 把官方模板整理成工作流，和生成目录的脚本是同一份代码。所以目录旧一点也不会缺新模型；重新生成目录的意义是有人核对过、有分数和准确的显存估计。

## 更新模型目录

每次发布前重新生成一次。三样输入：

- 官方模板：`git clone --depth 1 https://github.com/Comfy-Org/workflow_templates`
- ComfyUI 源码（只读取版本号和显存系数）：`git clone --depth 1 https://github.com/Comfy-Org/ComfyUI`
- 一份节点定义：从运行中的同版本 ComfyUI 保存 `http://127.0.0.1:8188/object_info`

```sh
node plugins/comfyui/scripts/build-catalog.ts --templates <workflow_templates>/templates --nodes <object_info.json> --comfyui <ComfyUI>
```

约一分钟，只访问 Hugging Face 的公开接口，不下载模型。加 `--check` 只检查不写文件，加 `--check --only <家族>` 看单个家族。它会报告：

- 哪个模板不能干净地简化，为什么（这一条不进目录）
- 上游许可证和种子数据不一致
- 文件不见了，或没有可以核对的摘要

Hugging Face 没有回应时会重试，仍然失败就不写文件，以免目录缺项。

## 加一个模型

1. 确认官方有它的模板，并打开模型页读许可证。
2. 在 `scripts/catalog-seeds.ts` 的 `FAMILY_SEEDS` 加一条：名称、许可证、一句话说明、提示词写法、ComfyUI 的模型类名、模板名。
3. 分数只填公开盲测榜上读到的（`board`），或写明依据的推算（`derived`）。没有就不填，不要凭印象写。
4. 运行上面的命令，看报告，再跑私有验证库的 `models.test.ts`：每个工作流都会按真实节点定义检查。

推荐用的权重和门槛在 `backend/src/advice.ts` 开头。
