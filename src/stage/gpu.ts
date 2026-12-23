// The WebGPU engine. The page sends 336 bytes a frame: where it is scrolled to
// and which two stops the blocks are between. A compute shader works out all
// 1,024 poses on the graphics chip, and two draws read them from there.
import { box, FLOOR, LIGHT, type Make } from "./engine"
import { BIN, hash, POSE, type Frame, type Side } from "./pose"
import { COUNT, STRIDE } from "./shapes"

const structs = /* wgsl */ `
struct Side { place: vec4f, turn: vec4f, slot: u32, before: u32, morph: f32, grow: f32, flat: f32, odd: f32, strands: f32, pad: f32, colours: array<vec4f, 3> }
struct Frame { view: vec4f, time: vec4f, hand: vec4f, thread: vec4f, canvas: vec4f, light: vec4f, span: vec4f, a: Side, b: Side }
struct Pose { at: vec4f, size: vec4f, turn: vec4f, colour: vec4f }
@group(0) @binding(0) var<uniform> f: Frame;
fn rotate(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`

// pose.ts explains the steps; the names match.
const compute = /* wgsl */ `${structs}
@group(0) @binding(1) var<storage, read> shapes: array<f32>;
@group(0) @binding(2) var<storage, read> hash: array<vec4f>;
@group(0) @binding(3) var<storage, read> lanes: array<vec2f>;
@group(0) @binding(4) var<storage, read> was: array<Pose>;
@group(0) @binding(5) var<storage, read_write> lift: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> poses: array<Pose>;
const PI = 3.14159265;
struct Block { at: vec3f, size: vec3f, colour: vec3f }
fn range(x: f32, a: f32, b: f32) -> f32 { let k = saturate((x - a) / max(b - a, 1e-6)); return k * k * (3.0 - 2.0 * k); }
fn blend(a: vec4f, b: vec4f, k: f32) -> vec4f { return normalize(a * (1.0 - k) + b * select(k, -k, dot(a, b) < 0.0)); }
fn stored(slot: u32, i: u32) -> Block {
  let k = (slot * ${COUNT}u + i) * ${STRIDE}u;
  return Block(vec3f(shapes[k], shapes[k + 1], shapes[k + 2]), vec3f(shapes[k + 3], shapes[k + 4], shapes[k + 5]), vec3f(shapes[k + 6], shapes[k + 7], shapes[k + 8]));
}
fn standing(s: Side, i: u32) -> Block {
  var p = stored(s.slot, i);
  if (s.morph < 1.0) {
    let o = stored(s.before, i);
    let late = hash[i].y * 0.45;
    let m = range(s.morph, late, late + 0.55);
    p.at = mix(o.at, p.at, m); p.size = mix(o.size, p.size, m); p.colour = mix(o.colour, p.colour, m);
    p.at.z += sin(PI * m) * (0.08 + 0.12 * hash[i].z);
  }
  var grow = 1.0;
  if (s.grow < 1.0) { grow = 1.0 - pow(1.0 - saturate(s.grow * 1.8 - length(p.at.xy) * 1.1), 3.0); }
  let scale = vec3f(s.place.z, s.place.w, s.place.z * grow);
  p.at = rotate(s.turn, vec3f(p.at.xy, p.at.z + p.size.z / 2.0) * scale) + vec3f(s.place.xy, 0.0);
  p.size *= scale;
  return p;
}
fn lane(y: f32) -> vec2f {
  let at = clamp(y / ${BIN}.0, 0.0, f.canvas.w - 1.001);
  let i = u32(at);
  return mix(lanes[i], lanes[i + 1], fract(at));
}
fn middle(y: f32) -> f32 { let l = lane(y); return l.x + (l.y - l.x) * (0.5 + 0.17 * sin(y / f.thread.z)); }

@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let W = f.view.x; let H = f.view.y; let t = f.time.x; let dt = f.time.y; let opening = f.time.z;
  let near = f.view.w / (f.view.w - 60.0);
  var p = standing(f.a, i);
  var q = f.a.turn;
  var lit = 1.0 - f.a.flat;
  var c = 0.0;
  if (t > 0.0) {
    let left = p;
    var to = standing(f.b, i);
    let row = f32(i) / ${COUNT}.0;
    let lead = mix(1.0 - row, row, f.a.odd);
    let out = f.span.x + lead * f.span.y;
    let home = 1.0 - f.span.w - (1.0 - lead) * f.span.z;
    let k = saturate((t - out) / (home - out));
    if (f.a.flat > 0.0) { let up = range(t, out - f.span.x, out); p.size.z *= up; p.at.z = p.size.z / 2.0; lit = up; }
    let down = range(t, home + f.span.w * 0.3, home + f.span.w) * f.b.flat;
    if (f.b.flat > 0.0) { to.size.z *= 1.0 - down; to.at.z = to.size.z / 2.0; }
    let m = range(k, 0.3, 0.7);
    c = range(k, 0.0, 0.2) * range(1.0 - k, 0.0, 0.2);
    let ty = mix(left.at.y, to.at.y, saturate((k - 0.12) / 0.76));
    let page = H / 2.0 - ty * near + f.view.z;
    let l = lane(page);
    let R = min(f.thread.x, (l.y - l.x) * 0.17);
    let turn = 2.0 * PI / f.thread.y;
    let strand = i % 3u;
    let phase = page * turn + f32(strand) * 2.0 * PI / 3.0;
    let twist = f32((i / 3u) % 4u) * PI / 2.0 + phase * 1.5;
    let on = vec3f((middle(page) - W / 2.0) / near + R * sin(phase) + R * 0.27 * cos(twist), ty, 60.0 + R * 0.6 * sin(phase * 2.0) + R * 0.27 * sin(twist));
    let slope = (middle(page + 12.0) - middle(page - 12.0)) / 24.0 + R * cos(phase) * turn;
    let bead = max(3.0, R * 0.36);
    let long = clamp(abs(to.at.y - left.at.y) * (12.0 / ${COUNT}.0) * mix(f.span.y, f.span.z, k) / (home - out) * length(vec2f(1.0, slope)), bead, bead * 4.5);
    p.at = mix(mix(p.at, to.at, m), on, c);
    p.size = mix(mix(p.size, to.size, m), vec3f(bead, long, bead), c);
    p.colour = mix(p.colour, to.colour, m);
    if (f.b.strands > 0.0) {
      let last = f.b.colours[strand].rgb;
      let first = mix(last, f.a.colours[strand].rgb, f.a.strands);
      p.colour = mix(p.colour, mix(first, last, range(k, 0.35, 0.65)), c);
    }
    lit = max(mix(lit, 1.0 - down, m), c);
    let lean = atan(slope) / 2.0;
    q = blend(blend(f.a.turn, f.b.turn, m), vec4f(0.0, 0.0, sin(lean), cos(lean)), c);
  }
  var want = 0.0;
  if (f.hand.z > 0.0 && lit > 0.5) {
    let away = vec2f(p.at.x + W / 2.0, H / 2.0 - p.at.y) - f.hand.xy;
    let close = saturate(1.0 - dot(away, away) / (f.hand.z * f.hand.z));
    want = close * close * f.hand.z * 0.26 * (1.0 - c);
  }
  var s = lift[i];
  s.y += f.hand.w * want * 20.0 + ((want - s.x) * 130.0 - s.y * 20.0) * dt;
  s.x += s.y * dt;
  lift[i] = s;
  p.at += rotate(f.a.turn, vec3f(0.0, 0.0, s.x));
  if (f.time.w > 0.0 && opening < 1.0) {
    let o = was[i];
    let late = hash[i].x * 0.35;
    let m = range(opening, late, 0.65 + late);
    p.at = mix(o.at.xyz, p.at, m) + vec3f(0.0, 0.0, sin(PI * m) * (40.0 + hash[i].y * 120.0));
    lit = mix(o.at.w, lit, m);
    p.size = mix(o.size.xyz, p.size, m);
    q = blend(o.turn, q, m);
    p.colour = mix(o.colour.rgb, p.colour, m);
  }
  poses[i] = Pose(vec4f(p.at, lit), vec4f(p.size.xy, max(p.size.z, 0.01), 0.0), q, vec4f(p.colour, 0.0));
}`

const draw = /* wgsl */ `${structs}
@group(0) @binding(1) var<storage, read> poses: array<Pose>;
const FLOOR = ${FLOOR}.0;
struct Out { @builtin(position) position: vec4f, @location(0) normal: vec3f, @location(1) colour: vec4f, @location(2) at: vec3f, @location(3) up: f32 }
fn corner(i: u32, at: vec3f, normal: vec3f, shadow: bool) -> Out {
  let b = poses[i];
  let r = min(min(min(b.size.x, b.size.y) * 0.18, 5.0) * b.at.w, b.size.z * 0.5);
  var p = rotate(b.turn, at * (b.size.xyz - 2.0 * r) + normal * r) + b.at.xyz;
  let up = max(p.z - FLOOR, 0.0);
  if (shadow) { p = vec3f(p.xy - f.light.xy / f.light.z * up * 0.6, FLOOR); }
  let away = f.view.w - p.z;
  let w = away / f.view.w;
  let far = f.view.w * 3.0;
  let screen = vec4f(p.x * 2.0 / f.view.x, (p.y - f.canvas.y * w) * 2.0 / f.canvas.x, far * (away - 50.0) / (far - 50.0) / f.view.w, w);
  return Out(screen, rotate(b.turn, normal), vec4f(b.colour.rgb, b.at.w), p, up);
}
@vertex fn block(@builtin(instance_index) i: u32, @location(0) at: vec3f, @location(1) normal: vec3f) -> Out { return corner(i, at, normal, false); }
@vertex fn dark(@builtin(instance_index) i: u32, @location(0) at: vec3f, @location(1) normal: vec3f) -> Out { return corner(i, at, normal, true); }
@fragment fn lit(o: Out) -> @location(0) vec4f {
  let n = normalize(o.normal);
  let v = normalize(vec3f(0.0, 0.0, f.view.w) - o.at);
  let shade = 0.5 + 0.58 * saturate(dot(n, f.light.xyz)) + 0.12 * n.y;
  let shine = pow(saturate(dot(n, normalize(f.light.xyz + v))), 48.0) * 0.28;
  let rim = pow(1.0 - saturate(dot(n, v)), 3.0) * 0.16;
  return vec4f(mix(o.colour.rgb, o.colour.rgb * shade + shine + rim, o.colour.a), 1.0);
}
@fragment fn shadow(o: Out) -> @location(0) vec4f {
  let a = f.canvas.z * saturate(o.colour.a * 1.4 - 0.2) * (1.0 - 0.75 * smoothstep(90.0, 300.0, o.up));
  if (a < 0.005) { discard; }
  return vec4f(0.0, 0.0, 0.02 * a, a);
}`

const FLOATS = 84, SAMPLES = 4
// Browsers that know it keep the drawing's scratch memory on the chip.
const SCRATCH = "TRANSIENT_ATTACHMENT" in GPUTextureUsage ? (GPUTextureUsage.TRANSIENT_ATTACHMENT as number) : 0

/** `any` also takes a software adapter, which is slower than WebGL 2 would be. */
export const webgpu = (any: boolean): Make => async (store, slots) => {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "low-power" })
  if (!adapter || (adapter.info.isFallbackAdapter && !any)) return
  const device = await adapter.requestDevice()
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("webgpu")
  if (!context) return
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format, alphaMode: "premultiplied" })

  const { COMPUTE, VERTEX, FRAGMENT } = GPUShaderStage
  const layout = (entries: [number, GPUBufferBindingType][]) => device.createBindGroupLayout({ entries: entries.map(([visibility, type], binding) => ({ binding, visibility, buffer: { type } })) })
  const moves = layout([[COMPUTE, "uniform"], ...Array(4).fill([COMPUTE, "read-only-storage"]), [COMPUTE, "storage"], [COMPUTE, "storage"]])
  const draws = layout([[VERTEX | FRAGMENT, "uniform"], [VERTEX, "read-only-storage"]])
  const module = device.createShaderModule({ code: draw })
  const pipeline = (vertex: string, fragment: string, blend?: GPUBlendState) => device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [draws] }),
    vertex: { module, entryPoint: vertex, buffers: [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }] }] },
    fragment: { module, entryPoint: fragment, targets: [{ format, blend }] },
    primitive: { cullMode: "back" },
    depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    multisample: { count: SAMPLES },
  })
  const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
  // Compiled off the page's thread, all at once.
  const [mover, blocks, shadows] = await Promise.all([
    device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [moves] }), compute: { module: device.createShaderModule({ code: compute }) } }),
    pipeline("block", "lit"),
    // Each pixel is shaded once however many shadows overlap: they share one
    // plane, and only the first to reach it passes the depth test.
    pipeline("dark", "shadow", { color: over, alpha: over }),
  ])

  const { UNIFORM, STORAGE, VERTEX: CORNERS, INDEX, COPY_DST, COPY_SRC } = GPUBufferUsage
  const buffer = (size: number, usage: number, data?: BufferSource) => {
    const b = device.createBuffer({ size, usage: usage | COPY_DST })
    if (data) device.queue.writeBuffer(b, 0, data)
    return b
  }
  const mesh = box()
  const corners = buffer(mesh.at.byteLength, CORNERS, mesh.at), index = buffer(mesh.index.byteLength, INDEX, mesh.index)
  const frame = buffer(FLOATS * 4, UNIFORM), shapes = buffer(slots * COUNT * STRIDE * 4, STORAGE), hashes = buffer(hash.byteLength, STORAGE, hash)
  const lift = buffer(COUNT * 8, STORAGE), poses = buffer(COUNT * POSE * 4, STORAGE | COPY_SRC), was = buffer(COUNT * POSE * 4, STORAGE)
  let lanes: GPUBuffer | undefined, moving: GPUBindGroup
  const group = (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) => device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) })
  const drawing = group(draws, [frame, poses])

  // The draws never change, so they are recorded once.
  const record = (both: boolean) => {
    const e = device.createRenderBundleEncoder({ colorFormats: [format], depthStencilFormat: "depth24plus", sampleCount: SAMPLES })
    e.setBindGroup(0, drawing)
    e.setVertexBuffer(0, corners)
    e.setIndexBuffer(index, "uint16")
    for (const p of both ? [blocks, shadows] : [blocks]) { e.setPipeline(p); e.drawIndexed(mesh.index.length, COUNT) }
    return [e.finish()]
  }
  const whole = record(true), plain = record(false)

  let colour: GPUTexture | undefined, depth: GPUTexture | undefined, views: GPUTextureView[] = []
  const words = new Float32Array(FLOATS), whole32 = new Uint32Array(words.buffer)
  const side = (s: Side, o: number) => {
    words.set([s.x, s.y, s.wide, s.tall, ...s.turn], o)
    whole32[o + 8] = s.slot; whole32[o + 9] = s.before
    words.set([s.morph, s.grow, +s.flat, +s.odd, +!!s.strands.length], o + 10)
    s.strands.forEach((c, k) => words.set(c, o + 16 + k * 4))
  }
  let gone = false
  device.lost.then(() => { if (!gone) { gone = true; engine.lost?.() } })

  const engine = {
    name: "WebGPU" as const, canvas, shadows: true, device, poses,
    lost: undefined as (() => void) | undefined,
    shape(slot: number) { device.queue.writeBuffer(shapes, slot * COUNT * STRIDE * 4, store.shapes[slot]! as Float32Array<ArrayBuffer>) },
    places() {
      if (!lanes || lanes.size !== store.lane.byteLength) {
        lanes?.destroy()
        lanes = buffer(store.lane.byteLength, STORAGE)
        moving = group(moves, [frame, shapes, hashes, lanes, was, lift, poses])
      }
      device.queue.writeBuffer(lanes, 0, store.lane as Float32Array<ArrayBuffer>)
      if (store.carried) device.queue.writeBuffer(was, 0, store.carried as Float32Array<ArrayBuffer>)
    },
    size(width: number, height: number) {
      canvas.width = width; canvas.height = height
      colour?.destroy(); depth?.destroy()
      const texture = (format: GPUTextureFormat) => device.createTexture({ size: [width, height], format, sampleCount: SAMPLES, usage: GPUTextureUsage.RENDER_ATTACHMENT | SCRATCH })
      colour = texture(format); depth = texture("depth24plus")
      views = [colour.createView(), depth.createView()]
    },
    draw(f: Frame) {
      words.set([
        f.W, f.H, f.top, f.far, f.t, f.dt, f.opening, +f.carried, f.hand.x, f.hand.y, f.hand.reach, f.hand.push,
        f.thread.radius, f.thread.pitch, f.thread.bend, 0, f.tall, f.shift, f.shade, store.lane.length / 2, ...LIGHT, 0, f.span.up, f.span.go, f.span.come, f.span.down,
      ])
      side(f.a, 28); side(f.b, 56)
      device.queue.writeBuffer(frame, 0, words)
      const work = device.createCommandEncoder()
      const move = work.beginComputePass()
      move.setPipeline(mover)
      move.setBindGroup(0, moving)
      move.dispatchWorkgroups(COUNT / 64)
      move.end()
      const pass = work.beginRenderPass({
        colorAttachments: [{ view: views[0], resolveTarget: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "discard", clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: views[1], depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
      })
      pass.executeBundles(engine.shadows ? whole : plain)
      pass.end()
      device.queue.submit([work.finish()])
    },
    drop() { gone = true; device.destroy() },
  }
  return engine
}
