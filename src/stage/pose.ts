// Where every block is, for one moment of one page. The same sums run twice:
// here for the WebGL 2 engine and for carrying blocks to the next page, and in
// WGSL (gpu.ts) as a compute shader. Change both; scripts/stage-parity.mjs
// compares them.
import { COUNT, STRIDE } from "./shapes"

/** Numbers kept for each block: x y z lit, w h d 0, quaternion, r g b 0. */
export const POSE = 16

export type Quat = [number, number, number, number]
export type Rgb = [number, number, number]

/** One stop, as the blocks see it. Lengths are CSS pixels from the middle of the screen, up and towards the reader. */
export type Side = {
  x: number; y: number; wide: number; tall: number
  turn: Quat
  /** Where its blocks are in the store, and what it is changing from. */
  slot: number; before: number; morph: number
  flat: boolean
  /** Its blocks are kept from the bottom row up. */
  odd: boolean
  /** The first solid rises once out of the page. */
  grow: number
  /** The colour of each strand. Empty means the blocks keep their own. */
  strands: Rgb[]
}

/** How the way between two stops is shared out, in parts of it: a tile stands up, all leave one by one, all land one by one, a tile sinks in. */
export type Span = { up: number; go: number; come: number; down: number }

export type Frame = {
  W: number; H: number; top: number; far: number
  /** 0 on stop a, 1 on stop b. */
  t: number; dt: number; opening: number; carried: boolean
  hand: { x: number; y: number; reach: number; push: number }
  /** The braid's half width, the length of one turn, and of one bend. */
  thread: { radius: number; pitch: number; bend: number }
  /** The canvas: its height, and how far its middle is above the screen's. */
  tall: number; shift: number; shade: number
  span: Span
  a: Side; b: Side
}

/** What the engines keep between frames. */
export type Store = {
  /** COUNT * STRIDE numbers a slot. */
  shapes: (Float32Array | undefined)[]
  /** Left and right edge of the free space, every BIN pixels down the page. */
  lane: Float32Array
  carried?: Float32Array
  /** How far each block is lifted by the pointer, and how fast it moves. */
  lift: Float32Array
}

export const BIN = 16
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x)
export const smooth = (x: number) => x * x * (3 - 2 * x)
export const range = (x: number, a: number, b: number) => smooth(clamp((x - a) / Math.max(b - a, 1e-6)))
export const mix = (a: number, b: number, k: number) => a + (b - a) * k

export const hash = new Float32Array(COUNT * 4)
let seed = 7
for (let i = 0; i < hash.length; i++) hash[i] = ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646

/** How far block i is through a change of shape. */
export const turned = (m: number, i: number) => range(m, hash[i * 4 + 1] * 0.45, hash[i * 4 + 1] * 0.45 + 0.55)

const v = [0, 0, 0], lean = [0, 0, 0, 1]
const rotate = (q: ArrayLike<number>) => {
  const x = v[0], y = v[1], z = v[2], tx = q[1] * z - q[2] * y + q[3] * x, ty = q[2] * x - q[0] * z + q[3] * y, tz = q[0] * y - q[1] * x + q[3] * z
  v[0] = x + 2 * (q[1] * tz - q[2] * ty); v[1] = y + 2 * (q[2] * tx - q[0] * tz); v[2] = z + 2 * (q[0] * ty - q[1] * tx)
}
/** Between two turnings, the short way. */
const blend = (a: ArrayLike<number>, b: ArrayLike<number>, k: number, to: number[]) => {
  const way = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -k : k
  for (let j = 0; j < 4; j++) to[j] = a[j] * (1 - k) + b[j] * way
  const l = Math.sqrt(to[0] * to[0] + to[1] * to[1] + to[2] * to[2] + to[3] * to[3])
  for (let j = 0; j < 4; j++) to[j] /= l
}

/** Block i standing at a stop: x y z, w h d, r g b. */
const standing = (s: Side, shapes: Store["shapes"], i: number, to: Float32Array) => {
  const k = i * STRIDE, now = shapes[s.slot]!
  for (let j = 0; j < 9; j++) to[j] = now[k + j]
  if (s.morph < 1) {
    const was = shapes[s.before]!, m = turned(s.morph, i)
    for (let j = 0; j < 9; j++) to[j] = mix(was[k + j], to[j], m)
    to[2] += Math.sin(Math.PI * m) * (0.08 + 0.12 * hash[i * 4 + 2])
  }
  const grow = s.grow < 1 ? 1 - (1 - clamp(s.grow * 1.8 - Math.hypot(to[0], to[1]) * 1.1)) ** 3 : 1
  v[0] = to[0] * s.wide; v[1] = to[1] * s.tall; v[2] = (to[2] + to[5] / 2) * s.wide * grow
  rotate(s.turn)
  to[0] = v[0] + s.x; to[1] = v[1] + s.y; to[2] = v[2]
  to[3] *= s.wide; to[4] *= s.tall; to[5] *= s.wide * grow
}

const A = new Float32Array(9), B = new Float32Array(9)
export function pose(f: Frame, store: Store, to: Float32Array) {
  const { a, b, t, W, H, top, dt, thread, span } = f
  const bins = store.lane.length / 2
  const lane = (y: number, side: number) => {
    const at = clamp(y / BIN, 0, bins - 1.001), i = Math.floor(at)
    return mix(store.lane[i * 2 + side], store.lane[i * 2 + 2 + side], at - i)
  }
  const middle = (y: number) => { const l = lane(y, 0); return l + (lane(y, 1) - l) * (0.5 + 0.17 * Math.sin(y / thread.bend)) }
  const near = f.far / (f.far - 60)
  const q = [0, 0, 0, 1]
  for (let i = 0; i < COUNT; i++) {
    standing(a, store.shapes, i, A)
    let x = A[0], y = A[1], z = A[2], w = A[3], h = A[4], d = A[5], r = A[6], g = A[7], l = A[8]
    let lit = a.flat ? 0 : 1, c = 0
    for (let j = 0; j < 4; j++) q[j] = a.turn[j]
    if (t > 0) {
      standing(b, store.shapes, i, B)
      const lead = a.odd ? i / COUNT : 1 - i / COUNT
      const out = span.up + lead * span.go, home = 1 - span.down - (1 - lead) * span.come
      const k = clamp((t - out) / (home - out))
      // A picture's blocks stand up before they leave, and sink in after they land.
      if (a.flat) { const up = range(t, out - span.up, out); d *= up; z = A[5] * up / 2; lit = up }
      const down = b.flat ? range(t, home + span.down * 0.3, home + span.down) : 0
      if (b.flat) { B[5] *= 1 - down; B[2] = B[5] / 2 }
      const m = range(k, 0.3, 0.7)
      c = smooth(clamp(k / 0.2)) * smooth(clamp((1 - k) / 0.2))
      // On the thread: three strands of four fibres, plaited, fixed to the page.
      // A block goes along its row first, then down, then along its new row.
      const ty = mix(A[1], B[1], clamp((k - 0.12) / 0.76)), page = H / 2 - ty * near + top
      const wide = lane(page, 1) - lane(page, 0), R = Math.min(thread.radius, wide * 0.17)
      const turn = (2 * Math.PI) / thread.pitch, strand = i % 3, fibre = Math.floor(i / 3) % 4
      const phase = page * turn + (strand * 2 * Math.PI) / 3, twist = (fibre * Math.PI) / 2 + phase * 1.5
      const tx = (middle(page) - W / 2) / near + R * Math.sin(phase) + R * 0.27 * Math.cos(twist)
      const tz = 60 + R * 0.6 * Math.sin(phase * 2) + R * 0.27 * Math.sin(twist)
      const slope = (middle(page + 12) - middle(page - 12)) / 24 + R * Math.cos(phase) * turn
      const bead = Math.max(3, R * 0.36), long = clamp(Math.abs(B[1] - A[1]) * (12 / COUNT) * mix(span.go, span.come, k) / (home - out) * Math.sqrt(1 + slope * slope), bead, bead * 4.5)
      x = mix(mix(x, B[0], m), tx, c); y = mix(mix(y, B[1], m), ty, c); z = mix(mix(z, B[2], m), tz, c)
      w = mix(mix(w, B[3], m), bead, c); h = mix(mix(h, B[4], m), long, c); d = mix(mix(d, B[5], m), bead, c)
      r = mix(r, B[6], m); g = mix(g, B[7], m); l = mix(l, B[8], m)
      if (b.strands.length) {
        const to = b.strands[strand], from = a.strands[strand] ?? to, n = range(k, 0.35, 0.65)
        r = mix(r, mix(from[0], to[0], n), c); g = mix(g, mix(from[1], to[1], n), c); l = mix(l, mix(from[2], to[2], n), c)
      }
      lit = Math.max(mix(lit, 1 - down, m), c)
      blend(a.turn, b.turn, m, q)
      const half = Math.atan(slope) / 2
      lean[2] = Math.sin(half); lean[3] = Math.cos(half)
      blend(q, lean, c, q)
    }
    // Blocks near the pointer rise, and a press sends a wave out.
    let want = 0
    if (f.hand.reach && lit > 0.5) {
      const px = x + W / 2 - f.hand.x, py = H / 2 - y - f.hand.y, close = 1 - (px * px + py * py) / (f.hand.reach * f.hand.reach)
      if (close > 0) want = close * close * f.hand.reach * 0.26 * (1 - c)
    }
    const s = i * 2
    store.lift[s + 1] += f.hand.push * want * 20 + ((want - store.lift[s]) * 130 - store.lift[s + 1] * 20) * dt
    store.lift[s] += store.lift[s + 1] * dt
    if (store.lift[s]) {
      v[0] = v[1] = 0; v[2] = store.lift[s]
      rotate(a.turn)
      x += v[0]; y += v[1]; z += v[2]
    }
    if (f.carried && f.opening < 1) {
      // From where they were on the page before this one.
      const was = store.carried!, o = i * POSE, h1 = hash[i * 4], m = range(f.opening, h1 * 0.35, 0.65 + h1 * 0.35)
      x = mix(was[o], x, m); y = mix(was[o + 1], y, m); z = mix(was[o + 2], z, m) + Math.sin(Math.PI * m) * (40 + hash[i * 4 + 1] * 120)
      lit = mix(was[o + 3], lit, m)
      w = mix(was[o + 4], w, m); h = mix(was[o + 5], h, m); d = mix(was[o + 6], d, m)
      blend(was.subarray(o + 8, o + 12), q, m, q)
      r = mix(was[o + 12], r, m); g = mix(was[o + 13], g, m); l = mix(was[o + 14], l, m)
    }
    const o = i * POSE
    to[o] = x; to[o + 1] = y; to[o + 2] = z; to[o + 3] = lit
    to[o + 4] = w; to[o + 5] = h; to[o + 6] = Math.max(d, 0.01); to[o + 7] = 0
    to[o + 8] = q[0]; to[o + 9] = q[1]; to[o + 10] = q[2]; to[o + 11] = q[3]
    to[o + 12] = r; to[o + 13] = g; to[o + 14] = l; to[o + 15] = 0
  }
}
