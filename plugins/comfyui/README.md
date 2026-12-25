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
