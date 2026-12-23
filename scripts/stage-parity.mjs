// The blocks' poses are worked out by a compute shader (src/stage/gpu.ts) and,
// for WebGL 2 and page changes, in TypeScript (src/stage/pose.ts). This runs
// both in Chromium on the same frames and compares every number:
//
//   node scripts/stage-parity.mjs      (needs bun and a Playwright with Chromium)
import { execFileSync } from "node:child_process"
import http from "node:http"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"

const load = () => {
  for (const from of [import.meta.url, "/usr/lib/node_modules/"]) try { return createRequire(from)("playwright") } catch { /* Try the next place. */ }
  throw new Error("Playwright isn't installed: npm i -g playwright")
}
const { chromium } = load()
const dir = mkdtempSync(join(tmpdir(), "stage-"))
const stage = resolve(import.meta.dirname, "../src/stage")
writeFileSync(join(dir, "in.ts"), `
import { webgpu } from "${stage}/gpu"
import { pose, POSE, hash, type Frame, type Store } from "${stage}/pose"
import { COUNT, STRIDE } from "${stage}/shapes"
const random = (n: number, a: number, b: number) => Float32Array.from({ length: n }, () => a + Math.random() * (b - a))
export const run = async () => {
  const shape = () => { const s = random(COUNT * STRIDE, 0, 1); for (let i = 0; i < COUNT; i++) { s[i * STRIDE] -= .5; s[i * STRIDE + 1] -= .5; for (let j = 2; j < 6; j++) s[i * STRIDE + j] *= .05 } return s }
  const quat = () => { const q = random(4, -1, 1), l = Math.hypot(...q); return [...q].map((v) => v / l) as any }
  const worst: Record<string, number> = {}
  const store: Store = { shapes: [shape(), shape(), shape(), shape()], lane: Float32Array.from({ length: 1200 }, (_, i) => i & 1 ? 1100 + 300 * Math.sin(i / 40) : 500 + 300 * Math.sin(i / 60)), lift: new Float32Array(COUNT * 2), carried: random(COUNT * POSE, .1, 1) }
  const engine = await webgpu(true)(store, 4) as any
  if (!engine) return "no WebGPU here"
  engine.size(64, 64); engine.places(); for (let i = 0; i < 4; i++) engine.shape(i)
  const cpu = new Float32Array(COUNT * POSE)
  for (let n = 0; n < 60; n++) {
    const flat = (k: number) => (n >> k) % 2 === 1
    const side = (slot: number, flat: boolean, odd: boolean): any => ({ x: 100 - slot * 90, y: 300 - slot * 700, wide: 600, tall: flat ? 400 : 600, turn: flat ? [0, 0, 0, 1] : quat(), slot, before: slot + 1, morph: n % 5 ? 1 : Math.random(), flat, odd, grow: n % 7 ? 1 : Math.random(), strands: n % 4 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : [] })
    const f: Frame = { W: 1440, H: 900, top: n * 60, far: 1950, t: n % 6 ? n / 60 : 0, dt: .016, opening: n % 3 ? 1 : Math.random(), carried: n % 3 === 0, hand: { x: 700, y: 400, reach: n % 2 ? 180 : 0, push: n % 9 ? 0 : 1 }, thread: { radius: 36, pitch: 240, bend: 560 }, tall: 1080, shift: 0, shade: .16, span: n % 4 ? { up: .1, go: .3, come: .35, down: .15 } : { up: 0, go: .5, come: .5, down: 0 }, a: side(0, flat(0), flat(2)), b: side(2, flat(1), !flat(2)) }
    pose(f, store, cpu); engine.draw(f)
    const d = engine.device, out = d.createBuffer({ size: cpu.byteLength, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), e = d.createCommandEncoder()
    e.copyBufferToBuffer(engine.poses, 0, out, 0, cpu.byteLength); d.queue.submit([e.finish()])
    await out.mapAsync(GPUMapMode.READ)
    const gpu = new Float32Array(out.getMappedRange())
    for (let i = 0; i < COUNT; i++) {
      const o = i * POSE, same = gpu[o + 8] * cpu[o + 8] + gpu[o + 9] * cpu[o + 9] + gpu[o + 10] * cpu[o + 10] + gpu[o + 11] * cpu[o + 11] < 0 ? -1 : 1
      for (let j = 0; j < POSE; j++) { const name = ["position", "size", "turning", "colour"][j >> 2] + (j === 3 ? " light" : ""), off = Math.abs(gpu[o + j] - cpu[o + j] * (j >> 2 === 2 ? same : 1)); if (!(off <= (worst[name] ?? 0))) worst[name] = off }
    }
  }
  return worst
}`)
execFileSync("bun", ["build", join(dir, "in.ts"), "--target=browser", "--format=esm", "--outfile", join(dir, "out.js")], { stdio: "pipe" })
const server = http.createServer((q, s) => { const js = q.url === "/out.js"; s.setHeader("Content-Type", js ? "text/javascript" : "text/html"); s.end(js ? readFileSync(join(dir, "out.js")) : "<!doctype html>") }).listen(0)
const browser = await chromium.launch({ args: ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"] })
const page = await browser.newPage()
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.log(m.text()) })
await page.goto(`http://localhost:${server.address().port}/`)
const worst = await page.evaluate(() => import("/out.js").then((m) => m.run()))
await browser.close()
server.close()
rmSync(dir, { recursive: true })
console.log("largest difference, in pixels or from 0 to 1:", worst)
const most = { position: 0.05, "position light": 0.01, size: 0.05, turning: 0.01, colour: 0.01 }
if (typeof worst === "string" || Object.entries(most).some(([k, v]) => !(worst[k] <= v))) process.exitCode = 1
