/** Where somebody stands above a plane without edges: an offset in pixels and a scale. Only arithmetic. */
export interface Camera { x: number; y: number; z: number }
export interface Box { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }
export const LEAST = 0.15, MOST = 4;
const clamp = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/** All of `what` in the middle of the part of the window that nothing covers. */
export function fit(what: Box, room: Box, most = 1.1): Camera {
  const z = clamp(Math.min(room.width / Math.max(1, what.width), room.height / Math.max(1, what.height)), LEAST, most);
  return { z, x: room.x + (room.width - what.width * z) / 2 - what.x * z, y: room.y + (room.height - what.height * z) / 2 - what.y * z };
}
/** All of it while that can still be read; otherwise the part that matters, large enough, with its neighbours beside it. */
export function aim(all: Box, part: Box | null, room: Box, readable = 0.46, most = 1.1): Camera {
  const whole = fit(all, room, most);
  if (whole.z >= readable || !part) return whole;
  const z = clamp(Math.min(room.height / Math.max(1, all.height), room.width * 0.8 / Math.max(1, part.width)), readable, most), end = room.x + room.width - (all.x + all.width) * z, start = room.x - all.x * z;
  return { z, x: clamp(room.x + room.width / 2 - (part.x + part.width / 2) * z, Math.min(end, start), Math.max(end, start)), y: room.y + (room.height - all.height * z) / 2 - all.y * z };
}
/** Closer or further away; what is under the pointer stays there. */
export function zoomAt(camera: Camera, factor: number, at: Point): Camera {
  const z = clamp(camera.z * factor, LEAST, MOST), by = z / camera.z;
  return { z, x: at.x - (at.x - camera.x) * by, y: at.y - (at.y - camera.y) * by };
}
/** The plane has no edges, but what is on it does not get lost: some of it stays in the window. */
export function hold(camera: Camera, all: Box, room: Box, rest = 90): Camera {
  const { z } = camera;
  return { z, x: clamp(camera.x, room.x + rest - (all.x + all.width) * z, room.x + room.width - rest - all.x * z), y: clamp(camera.y, room.y + rest - (all.y + all.height) * z, room.y + room.height - rest - all.y * z) };
}
/** What a turn of the wheel means: a mouse zooms, two fingers on a touchpad move, and pinching them zooms again. */
export function wheelSays(event: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey?: boolean; shiftKey: boolean }): { zoom: number } | { move: Point } {
  const lines = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 400 : 1, x = event.deltaX * lines, y = event.deltaY * lines;
  if (event.ctrlKey || event.metaKey) return { zoom: Math.exp(-y * (Math.abs(y) < 40 ? 0.01 : 0.0018)) };
  if (event.shiftKey) return { move: { x: -(x || y), y: 0 } };
  return x !== 0 || Math.abs(y) < 40 ? { move: { x: -x, y: -y } } : { zoom: Math.exp(-y * 0.0018) };
}
