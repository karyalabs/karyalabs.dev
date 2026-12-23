import type { Frame, Store } from "./pose"

/** Draws a frame. Both engines draw the same picture from the same numbers. */
export type Engine = {
  name: "WebGPU" | "WebGL 2"
  canvas: HTMLCanvasElement
  /** Something in the store changed: the blocks of one slot, or the rest. */
  shape(slot: number): void
  places(): void
  size(width: number, height: number): void
  draw(f: Frame): void
  /** Without shadows each frame draws the blocks once instead of twice. */
  shadows: boolean
  /** Called if the browser takes the graphics chip away. */
  lost?: () => void
  drop(): void
}
export type Make = (store: Store, slots: number) => Promise<Engine | undefined>

/** A unit box whose edges stay equally round at any size: the shader moves each corner, then steps out along the normal. */
export const box = () => {
  const at: number[] = [], index: number[] = []
  const steps = [-0.5, -1 / 6, 1 / 6, 0.5]
  for (let axis = 0; axis < 3; axis++) for (const side of [-0.5, 0.5]) {
    const first = at.length / 6
    for (const v of steps) for (const u of steps) {
      const p = [0, 0, 0]
      p[axis] = side; p[(axis + 1) % 3] = u; p[(axis + 2) % 3] = v
      const n = p.map((c) => c - Math.sign(c) / 6), l = Math.hypot(...n)
      at.push(...p.map((c) => Math.sign(c) / 2), ...n.map((c) => c / l))
    }
    for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) {
      const k = first + v * 4 + u, quad = [k, k + 1, k + 5, k, k + 5, k + 4]
      index.push(...(side > 0 ? quad : quad.reverse()))
    }
  }
  return { at: new Float32Array(at), index: new Uint16Array(index) }
}

/** Light from the upper left, towards the reader. */
export const LIGHT = [-0.42, 0.62, 0.72].map((v, _, l) => v / Math.hypot(...l))
export const FLOOR = -40
