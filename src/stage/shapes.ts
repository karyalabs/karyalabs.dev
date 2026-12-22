// Turns pictures, SVGs and text into exactly COUNT blocks. A shape is a flat
// array of COUNT * STRIDE numbers: centre x, y and base z, then width, height
// and depth, all in widths of the station, then red, green and blue.
export const COUNT = 1024
export const STRIDE = 9
export type Shape = Float32Array
type Rgb = [number, number, number]

const surface = (w: number, h: number) => {
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  return canvas.getContext("2d", { willReadFrequently: true })!
}

/**
 * Orders blocks along a Morton curve, so a block and its neighbours fly to
 * places that are neighbours too, and the swarm reads as one body.
 */
const ordered = (blocks: number[][]): Shape => {
  const spread = (n: number) => { n = (n | (n << 8)) & 0x00ff00ff; n = (n | (n << 4)) & 0x0f0f0f0f; n = (n | (n << 2)) & 0x33333333; return (n | (n << 1)) & 0x55555555 }
  const key = (b: number[]) => (spread(Math.max(0, Math.min(1023, (b[0] + 0.5) * 1023))) | (spread(Math.max(0, Math.min(1023, (0.5 - b[1]) * 1023))) << 1)) >>> 0
  const real = blocks.length
  // Spare blocks hide inside real ones.
  for (let i = 0; blocks.length < COUNT; i++) {
    const b = blocks[(i * 37) % real]
    blocks.push([b[0], b[1], b[2], b[3] * 0.5, b[4] * 0.5, b[5] * 0.5, b[6], b[7], b[8]])
  }
  const out = new Float32Array(COUNT * STRIDE)
  blocks.slice(0, COUNT).map((b) => [key(b), b] as const).sort((a, b) => a[0] - b[0]).forEach(([, b], i) => out.set(b, i * STRIDE))
  return out
}

/**
 * Cuts a picture into COUNT rectangles along its own edges: it keeps splitting
 * the rectangle where a cut removes the most colour variance, so an app
 * window falls apart into its sidebar, rows and buttons.
 */
export function fromPicture(img: HTMLImageElement): Shape {
  const ratio = (img.clientHeight || img.naturalHeight) / (img.clientWidth || img.naturalWidth)
  const w = 288, h = Math.max(8, Math.round(w * ratio))
  const ctx = surface(w, h)
  // The picture may be cropped by object-fit: cover, anchored top left.
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const left = getComputedStyle(img).objectPosition.startsWith("0") ? 0 : (w - img.naturalWidth * scale) / 2
  const top = getComputedStyle(img).objectPosition.endsWith(" 0%") ? 0 : (h - img.naturalHeight * scale) / 2
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(img, left, top, img.naturalWidth * scale, img.naturalHeight * scale)
  const px = ctx.getImageData(0, 0, w, h).data

  // Summed-area tables of r, g, b and their squares, for O(1) sums.
  const W = w + 1
  const T = [0, 1, 2, 3].map(() => new Float64Array(W * (h + 1)))
  for (let y = 0; y < h; y++) {
    const row = [0, 0, 0, 0]
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4, r = px[k], g = px[k + 1], b = px[k + 2]
      row[0] += r; row[1] += g; row[2] += b; row[3] += r * r + g * g + b * b
      const at = (y + 1) * W + x + 1
      for (let c = 0; c < 4; c++) T[c][at] = T[c][at - W] + row[c]
    }
  }
  const sum = (c: number, x0: number, y0: number, x1: number, y1: number) => T[c][y1 * W + x1] - T[c][y0 * W + x1] - T[c][y1 * W + x0] + T[c][y0 * W + x0]
  const error = (x0: number, y0: number, x1: number, y1: number) => {
    const r = sum(0, x0, y0, x1, y1), g = sum(1, x0, y0, x1, y1), b = sum(2, x0, y0, x1, y1)
    return sum(3, x0, y0, x1, y1) - (r * r + g * g + b * b) / ((x1 - x0) * (y1 - y0))
  }
  type Node = { x0: number; y0: number; x1: number; y1: number; gain: number; cut: number; down: boolean }
  const LEAST = 3
  const node = (x0: number, y0: number, x1: number, y1: number): Node => {
    const whole = error(x0, y0, x1, y1), nw = x1 - x0, nh = y1 - y0
    let gain = -1, cut = 0, down = false
    for (let x = x0 + LEAST; x <= x1 - LEAST; x++) {
      const g = (whole - error(x0, y0, x, y1) - error(x, y0, x1, y1)) * Math.min(1, nw / nh)
      if (g > gain + 1) { gain = g; cut = x; down = false }
    }
    for (let y = y0 + LEAST; y <= y1 - LEAST; y++) {
      const g = (whole - error(x0, y0, x1, y) - error(x0, y, x1, y1)) * Math.min(1, nh / nw)
      if (g > gain + 1) { gain = g; cut = y; down = true }
    }
    // Plain areas are cut too, down the middle, so no slab stays huge.
    if (gain < 60 && Math.max(nw, nh) >= LEAST * 2) { down = nh > nw; cut = Math.round(down ? (y0 + y1) / 2 : (x0 + x1) / 2); gain = Math.max(gain, 0) }
    return { x0, y0, x1, y1, cut, down, gain: gain < 0 ? -1 : gain + nw * nh * 45 }
  }
  // A binary heap of rectangles by gain.
  const heap: Node[] = []
  const add = (n: Node) => {
    let i = heap.push(n) - 1
    for (let p = (i - 1) >> 1; i && heap[p].gain < heap[i].gain; p = (i - 1) >> 1) { [heap[p], heap[i]] = [heap[i], heap[p]]; i = p }
  }
  const take = () => {
    const top = heap[0], end = heap.pop()!
    if (heap.length) {
      heap[0] = end
      for (let i = 0; ;) {
        let c = i * 2 + 1
        if (c >= heap.length) break
        if (c + 1 < heap.length && heap[c + 1].gain > heap[c].gain) c++
        if (heap[c].gain <= heap[i].gain) break
        ;[heap[c], heap[i]] = [heap[i], heap[c]]; i = c
      }
    }
    return top
  }
  add(node(0, 0, w, h))
  while (heap.length < COUNT) {
    if (heap[0].gain < 0) break
    const n = take()
    if (n.down) { add(node(n.x0, n.y0, n.x1, n.cut)); add(node(n.x0, n.cut, n.x1, n.y1)) }
    else { add(node(n.x0, n.y0, n.cut, n.y1)); add(node(n.cut, n.y0, n.x1, n.y1)) }
  }
  return ordered(heap.map((n) => {
    const area = (n.x1 - n.x0) * (n.y1 - n.y0)
    const c = [0, 1, 2].map((k) => sum(k, n.x0, n.y0, n.x1, n.y1) / area / 255)
    // Small, busy pieces stand taller, which reads as relief when tilted.
    const tall = 0.012 + 0.05 * Math.min(1, 40 / area) + 0.02 * (((n.x0 * 7 + n.y0 * 13) % 17) / 17)
    // Half a pixel of overlap hides the seams between landed pieces.
    return [(n.x0 + n.x1) / 2 / w - 0.5, 0.5 - (n.y0 + n.y1) / 2 / h, 0, (n.x1 - n.x0) / w + 0.0006, (n.y1 - n.y0) / h + 0.0009, tall, c[0], c[1], c[2]]
  }))
}

/** `wide` is the width over height of the box the words must fit. */
type Words = { text: string; font: string; weight: string; color: string; wide: number }

/** Fills a silhouette with cubes of a few sizes, like stacked parts. */
export function fromSilhouette(from: HTMLImageElement | Words, accents: Rgb[], hash: Float32Array): Shape {
  const n = 256
  const ctx = surface(n, n)
  if (from instanceof HTMLImageElement) {
    const r = Math.min(n / (from.naturalWidth || n), n / (from.naturalHeight || n))
    const w = (from.naturalWidth || n) * r, h = (from.naturalHeight || n) * r
    ctx.drawImage(from, (n - w) / 2, (n - h) / 2, w, h)
  } else {
    ctx.fillStyle = from.color
    ctx.font = `${from.weight} 100px ${from.font}`
    const m = ctx.measureText(from.text)
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
    const size = Math.min(n / w, n / from.wide / h) * 98
    ctx.font = `${from.weight} ${size}px ${from.font}`
    const k = size / 100
    ctx.fillText(from.text, (n - w * k) / 2 + m.actualBoundingBoxLeft * k, (n - h * k) / 2 + m.actualBoundingBoxAscent * k)
  }
  const px = ctx.getImageData(0, 0, n, n).data

  const fill = (cells: number) => {
    const size = n / cells
    const on = new Float32Array(cells * cells * 4)
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      let r = 0, g = 0, b = 0, a = 0, c = 0
      for (let j = Math.round(y * size); j < (y + 1) * size; j += 2) for (let i = Math.round(x * size); i < (x + 1) * size; i += 2) {
        const k = (j * n + i) * 4, w = px[k + 3]
        r += px[k] * w; g += px[k + 1] * w; b += px[k + 2] * w; a += w; c++
      }
      if (a / c > 118) on.set([r / a, g / a, b / a, 1], (y * cells + x) * 4)
    }
    const used = new Uint8Array(cells * cells)
    const blocks: number[][] = []
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      const at = y * cells + x
      if (used[at] || !on[at * 4 + 3]) continue
      const h = hash[(at * 5) % hash.length]
      let span = h > 0.93 ? 4 : h > 0.8 ? 3 : h > 0.5 ? 2 : 1
      const fits = (s: number) => {
        if (x + s > cells || y + s > cells) return false
        for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
          const k = (y + j) * cells + x + i
          if (used[k] || !on[k * 4 + 3]) return false
          if (Math.abs(on[k * 4] - on[at * 4]) + Math.abs(on[k * 4 + 1] - on[at * 4 + 1]) + Math.abs(on[k * 4 + 2] - on[at * 4 + 2]) > 40) return false
        }
        return true
      }
      while (span > 1 && !fits(span)) span--
      for (let j = 0; j < span; j++) for (let i = 0; i < span; i++) used[(y + j) * cells + x + i] = 1
      const h2 = hash[(at * 11 + 3) % hash.length], h3 = hash[(at * 3 + 1) % hash.length]
      const swell = 0.5 + 0.5 * Math.sin(x * 9 / cells + 1.3) * Math.cos(y * 8 / cells)
      const c: number[] = accents.length && h3 < 0.16 ? accents[(h2 * accents.length) | 0] : [on[at * 4] / 255, on[at * 4 + 1] / 255, on[at * 4 + 2] / 255]
      const edge = span / cells
      blocks.push([(x + span / 2) / cells - 0.5, 0.5 - (y + span / 2) / cells, 0, edge * 0.985, edge * 0.985, 0.05 + 0.055 * swell + 0.05 * h2, c[0], c[1], c[2]])
    }
    return blocks
  }
  // The finest grid that still fits in COUNT blocks.
  let low = 8, high = 96, best = fill(8)
  while (low < high) {
    const mid = (low + high + 1) >> 1
    const blocks = fill(mid)
    if (blocks.length <= COUNT) { low = mid; best = blocks } else high = mid - 1
  }
  return ordered(best)
}

/** Piles of equal cubes, one cube per unit: a chart you can count. */
export function bars(values: number[], colors: Rgb[], hash: Float32Array): Shape {
  const deep = 4, wide = [...values].map(() => 8)
  const tallest = Math.max(...values.map((v, i) => v / (deep * wide[i])))
  const unit = Math.min(1 / (tallest + 1), 1 / (wide.reduce((a, b) => a + b, 0) + values.length * 3))
  const blocks: number[][] = []
  let left = -((wide.reduce((a, b) => a + b, 0) + (values.length - 1) * 3) * unit) / 2
  values.forEach((v, i) => {
    for (let k = 0; k < v; k++) {
      const x = k % wide[i], z = Math.floor(k / wide[i]) % deep, y = Math.floor(k / (wide[i] * deep))
      const c = colors[i], s = 0.93 + 0.1 * hash[(k * 7) % hash.length]
      blocks.push([left + (x + 0.5) * unit, -0.5 + (y + 0.5) * unit, (z - deep / 2) * unit, unit * 0.88, unit * 0.88, unit * 0.88, c[0] * s, c[1] * s, c[2] * s])
    }
    left += (wide[i] + 3) * unit
  })
  const out = new Float32Array(COUNT * STRIDE)
  for (let i = 0; i < COUNT; i++) {
    const b = blocks[i] ?? [...blocks[blocks.length - 1].slice(0, 3), 0, 0, 0, ...blocks[blocks.length - 1].slice(6)]
    out.set(b, i * STRIDE)
  }
  return out
}

/** Floors stacked with air between them, each split between the colours it lists. */
export function plates(rows: Rgb[][], hash: Float32Array): Shape {
  const side = Math.floor(Math.sqrt(COUNT / rows.length))
  const unit = 0.86 / side
  const out = new Float32Array(COUNT * STRIDE)
  let i = 0
  rows.forEach((colors, r) => {
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const c = colors[Math.min(colors.length - 1, Math.floor((x / side) * colors.length))]
      const h = hash[(i * 3) % hash.length]
      const gap = colors.length > 1 && x === Math.floor(side / colors.length) ? 0 : 1
      out.set([(x + 0.5 - side / 2) * unit, (y + 0.5 - side / 2) * unit, 0.34 - r * 0.23, unit * 0.92 * gap, unit * 0.92 * gap, (0.03 + 0.035 * h * h) * gap, c[0], c[1], c[2]], i * STRIDE)
      i++
    }
  })
  for (; i < COUNT; i++) out.set(out.subarray((i - 200) * STRIDE, (i - 199) * STRIDE), i * STRIDE)
  return out
}
