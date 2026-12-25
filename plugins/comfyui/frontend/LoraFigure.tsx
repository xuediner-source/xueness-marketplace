/** What a LoRA does to its model, H = H₀ + λV: the quiet wave is the model, the strong one the model with the LoRA, block by block. */
import type { LoraFacts } from "./loraApi";
import { useTr } from "./i18n";

export interface Block { name: string; weight: number }
const WIDTH = 640, MIDDLE = 58, HEIGHT = 16, PUSH = 30, FLOOR = 142, TALL = 30;

/** The strength at a point, blended between the middles of neighbouring blocks. */
export function weightAt(blocks: readonly Block[], x: number): number {
  if (!blocks.length) return 0;
  const at = Math.min(blocks.length - 1, Math.max(0, x * blocks.length - 0.5)), left = Math.floor(at), part = at - left, of = (index: number): number => Math.min(1, Math.max(0, blocks[Math.min(blocks.length - 1, index)]!.weight || 0));
  const ease = part * part * (3 - 2 * part);
  return of(left) * (1 - ease) + of(left + 1) * ease;
}
export function waves(blocks: readonly Block[]): { base: string; moved: string } {
  const points = 240, turns = 7, base: string[] = [], moved: string[] = [];
  for (let index = 0; index <= points; index += 1) {
    const x = index / points, phase = x * turns * 2 * Math.PI, rest = Math.sin(phase) * HEIGHT, push = weightAt(blocks, x) * PUSH * Math.sin(phase * 1.5 + 0.6), pen = `${index ? "L" : "M"}${(x * WIDTH).toFixed(1)} `;
    base.push(pen + (MIDDLE - rest).toFixed(1)); moved.push(pen + (MIDDLE - rest - push).toFixed(1));
  }
  return { base: base.join(""), moved: moved.join("") };
}
export const strongest = (blocks: readonly Block[]): Block | null => blocks.reduce<Block | null>((top, block) => !top || block.weight > top.weight ? block : top, null);

export function LoraFigure({ facts }: { facts: LoraFacts }) {
  const { l } = useTr(), { blocks } = facts, top = strongest(blocks);
  if (!top) return null;
  const { base, moved } = waves(blocks), step = WIDTH / blocks.length, bar = Math.max(1, Math.min(14, step * 0.6));
  return <figure className="xn-cu-lorafig">
    <svg viewBox={`0 0 ${WIDTH} 146`} role="img" aria-label={l(`这个 LoRA 改动了模型的 ${blocks.length} 段，改得最多的是 ${top.name}`, `This LoRA changes ${blocks.length} blocks of the model, most of all ${top.name}`)}>
      <path className="xn-cu-lorafig__base" d={base} /><path className="xn-cu-lorafig__moved" d={moved} />
      {blocks.map((block, index) => { const tall = Math.max(1, Math.min(1, Math.max(0, block.weight || 0)) * TALL); return <rect key={`${index} ${block.name}`} x={(index + 0.5) * step - bar / 2} y={FLOOR - tall} width={bar} height={tall}><title>{`${block.name} · ${Math.round(block.weight * 100)}%`}</title></rect>; })}
      <line x1="0" x2={WIDTH} y1={FLOOR} y2={FLOOR} />
    </svg>
    <figcaption><span className="xn-ph-formula">H = H₀ + λV</span><span>{l(`细线是原来的模型，粗线是加上它以后。下面每一竖是一段，越高改得越多，最多的是 ${top.name}。`, `The thin line is the model, the strong one is the model with this LoRA. Each bar is one block; taller means more change, most of all in ${top.name}.`)}</span></figcaption>
  </figure>;
}
