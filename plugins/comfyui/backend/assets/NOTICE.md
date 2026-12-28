# Notices for the ComfyUI plugin

## ComfyUI

[ComfyUI](https://github.com/Comfy-Org/ComfyUI) is licensed under GPL-3.0. This plugin does not contain, link to or
modify any of its code. ComfyUI runs as a separate program on the user's computer and is reached over its HTTP and
WebSocket interface. When the user asks for it, the official build is downloaded unchanged from its own release page.

## Workflow templates

The node wiring of the recipes written by hand (`src/recipes-image.ts`, `src/recipes-video.ts`) follows workflows from
[Comfy-Org/workflow_templates](https://github.com/Comfy-Org/workflow_templates). The workflows in `assets/catalog.json`
are templates of that library, simplified by `scripts/build-catalog.ts`: selectors and bundled prompt writers are taken
out and sample texts and pictures removed. The default negative prompts are the ones in those templates. The rest of the
template library is read from the user's own ComfyUI and from that repository.

> MIT License
>
> Copyright (c) 2023-present Comfy Org
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
> permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Suggested workflows

`assets/workflows.json` describes ways of working in this plugin's own form: which recipe draws first, which one goes on,
and with how much noise. No workflow file of anybody is included; the wiring is put together from the recipes above. Each
entry names where its idea and settings were read and when, and the studio shows that with a link. Read were, among
others, [ifever/moss-krea2-workflow](https://huggingface.co/ifever/moss-krea2-workflow) and
[lvladikov/MOSS-PiD-SuperFast-HighRes](https://huggingface.co/lvladikov/MOSS-PiD-SuperFast-HighRes) (both Apache-2.0),
[simonxluo/moss-krea2-4k](https://github.com/simonxluo/moss-krea2-4k) (MIT), ComfyUI's documentation, examples and official
templates, and pages on Civitai, note.com and Substack that state no licence for reuse, of which only the described way of
working and its numbers were taken. The list of workflows people use now is read live from Civitai's public interface.

`RealESRGAN_x4plus` ([Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), BSD-3-Clause) is offered as a download for
enlarging; it is not included.

## Numbers in the model catalogue

`assets/catalog.json` holds facts read by the same script: file names, sizes and digests from Hugging Face's public API,
and, as plain numbers, the memory factors and latent grids ComfyUI's source states for its model classes. Quality scores
are Elo values from the public leaderboards of [Artificial Analysis](https://artificialanalysis.ai), read on the date
the catalogue gives; scores marked as derived name what they were carried over from.

## Models

No model is included. Each model has its own licence, shown before a download. MiniMax H3 is licensed under the
MiniMax H3 Community License Agreement, Copyright © 2026 MiniMax. All Rights Reserved.

## Training

The trainers are separate programs; none of their code is in this package.

[ai-toolkit](https://github.com/ostris/ai-toolkit) (MIT License, Copyright (c) 2024 Ostris, LLC) is reached over its HTTP
interface on the user's computer. The job `src/toolkit.ts` hands over uses the field names and usual values of its own
page, and the settings of each model are read from the copy the user runs. ComfyUI's training nodes are used like any
others, through a workflow.

How often each picture should be seen, and training past that point to choose among saves, follows the published source
of [Civitai](https://github.com/civitai/civitai)'s Training Studio (Apache License 2.0). The instructions for captions are
this plugin's own.

## Community LoRAs

No LoRA is included. The LoRA market reads the public interfaces of [Civitai](https://civitai.com),
[Hugging Face](https://huggingface.co) and [ModelScope](https://modelscope.cn). Names, descriptions and covers belong to
their authors and are shown as those sites give them. Each LoRA has its own licence, shown before it is installed. This
plugin is not affiliated with any of these sites.
