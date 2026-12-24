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
template library is read from the user's own ComfyUI.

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

## Numbers in the model catalogue

`assets/catalog.json` holds facts read by the same script: file names, sizes and digests from Hugging Face's public API,
and, as plain numbers, the memory factors and latent grids ComfyUI's source states for its model classes. Quality scores
are Elo values from the public leaderboards of [Artificial Analysis](https://artificialanalysis.ai), read on the date
the catalogue gives; scores marked as derived name what they were carried over from.

## Models

No model is included. Each model has its own licence, shown before a download. MiniMax H3 is licensed under the
MiniMax H3 Community License Agreement, Copyright © 2026 MiniMax. All Rights Reserved.
