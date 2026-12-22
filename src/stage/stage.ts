// The stage: 1,024 lit blocks that build a logo, then fly to the next thing on
// the page and assemble it. One canvas, two draw calls, and no frame is drawn
// while nothing moves.
//
// A page marks its stations in the HTML, in reading order:
//
//   data-stage="solid"  a 3D object made from the picture, SVG or text inside.
//   data-stage="flat"   a picture the blocks assemble. They land exactly on it
//                       and the real picture fades in over them.
//
// What is on screen depends on the scroll position and nothing else: there is
// one set of blocks, so a thing is whole while they are there and gone while
// they are away, and scrolling back plays the same flight in reverse.
//
// Everything is progressive: without this script, WebGL 2 or motion, the page
// shows the same pictures. README.md in this folder has the attributes.
import {
  BoxGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LessDepth, Mesh,
  PerspectiveCamera, Quaternion, Scene, ShaderMaterial, Euler, Vector3, WebGLRenderer,
} from "three"
import { bars, fromPicture, fromSilhouette, plates, type Shape, COUNT, STRIDE } from "./shapes"

const SOLID = 0
const FLAT = 1
type Station = {
  el: HTMLElement
  kind: typeof SOLID | typeof FLAT
  /** Box in the page, in CSS pixels. */
  x: number; y: number; w: number; h: number
  shape?: Shape
  /** What a solid is changing from, and how far along it is. */
  before?: Shape; morph: number
  rest: Quaternion
  /** Scroll positions where the blocks have arrived here, and start to leave. */
  land: number; leave: number
  /** How much of a flat's real picture shows, and whether the keyboard is in it. */
  shown: number; held: boolean
  /** Top and bottom of what a sticky station travels along. */
  rail?: number[]
  /** Width over height of what a solid shows. */
  aspect: number
  flight: [number, number, number][]
  loading?: Promise<void>
}

const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x)
const smooth = (x: number) => x * x * (3 - 2 * x)
const range = (x: number, a: number, b: number) => smooth(clamp((x - a) / (b - a)))
const out = (x: number) => 1 - (1 - x) ** 3

const vertex = /* glsl */ `
attribute vec3 iPos; attribute vec3 iSize; attribute vec4 iQuat; attribute vec4 iColor;
varying vec3 vNormal; varying vec4 vColor; varying vec3 vAt; varying float vUp;
#ifdef SHADOW
uniform vec3 light; uniform float floorZ;
#endif
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  float r = min(min(iSize.x, iSize.y) * 0.18, 5.0) * iColor.a;
  r = min(r, iSize.z * 0.5);
  vec3 p = turn(iQuat, position * (iSize - 2.0 * r) * 2.0 * 0.5 + normal * r) + iPos;
  vNormal = turn(iQuat, normal);
  vColor = iColor;
#ifdef SHADOW
  float up = max(p.z - floorZ, 0.0);
  vUp = up;
  p.xy -= light.xy / light.z * up * 0.6;
  p.z = floorZ;
#endif
  vAt = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`

const fragment = /* glsl */ `
varying vec3 vNormal; varying vec4 vColor; varying vec3 vAt;
uniform vec3 light; uniform vec3 eye;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(eye - vAt);
  float d = dot(n, light);
  float shade = 0.5 + 0.58 * clamp(d, 0.0, 1.0) + 0.12 * clamp(n.y, -1.0, 1.0);
  float shine = pow(clamp(dot(n, normalize(light + v)), 0.0, 1.0), 48.0) * 0.28;
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0) * 0.16;
  vec3 lit = vColor.rgb * shade + shine + rim;
  gl_FragColor = vec4(mix(vColor.rgb, lit, vColor.a), 1.0);
}`

const shade = /* glsl */ `
varying vec4 vColor; varying float vUp;
uniform float strength;
void main() {
  float a = strength * clamp(vColor.a * 1.4 - 0.2, 0.0, 1.0) * (1.0 - 0.75 * smoothstep(90.0, 300.0, vUp));
  if (a < 0.005) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.02 * a, a);
}`

const FOV = 26
const hash = new Float32Array(COUNT * 4)
let seed = 7
for (let i = 0; i < hash.length; i++) hash[i] = ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.trim().slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const CARRY = "karya-blocks"
/** The blocks as the last page left them, if that was a moment ago. */
const arriving = () => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(CARRY) ?? "null")
    sessionStorage.removeItem(CARRY)
    if (!kept || Date.now() - kept.at > 8000 || kept.page === location.pathname || scrollY > innerHeight) return
    const all = new Int16Array(Uint8Array.from(atob(kept.blocks), (c) => c.charCodeAt(0)).buffer)
    if (all.length !== COUNT * 14) return
    return Float32Array.from(all, (v, i) => { const k = i % 14; return k < 3 ? v : k < 6 ? v / 16 : k < 10 ? v / 32000 : v / 255 })
  } catch { return }
}

export type Stats = { blocks: number; calls: number; script: number; frames: number; asleep: boolean }

export function start() {
  const all = [...document.querySelectorAll<HTMLElement>("[data-stage]")]
  if (!all.length) return
  const canvas = document.createElement("canvas")
  canvas.className = "stage-canvas"
  canvas.setAttribute("aria-hidden", "true")
  let renderer: WebGLRenderer
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "default", failIfMajorPerformanceCaveat: false })
  } catch {
    return
  }
  document.body.append(canvas)
  renderer.setClearColor(0x000000, 0)

  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 10, 20000)
  const light = new Vector3(-0.42, 0.62, 0.72).normalize()

  // A unit box whose corners stay round at any size: the vertex shader moves
  // each vertex from its corner along its normal.
  const box = new BoxGeometry(1, 1, 1, 3, 3, 3)
  const geometry = new InstancedBufferGeometry()
  const at = box.getAttribute("position")
  const to = box.getAttribute("normal")
  const n = new Vector3()
  for (let i = 0; i < at.count; i++) {
    n.fromBufferAttribute(at, i)
    const s = [Math.sign(n.x), Math.sign(n.y), Math.sign(n.z)]
    n.set(n.x - s[0] / 6, n.y - s[1] / 6, n.z - s[2] / 6).normalize()
    at.setXYZ(i, s[0] / 2, s[1] / 2, s[2] / 2)
    to.setXYZ(i, n.x, n.y, n.z)
  }
  geometry.index = box.index
  geometry.setAttribute("position", at)
  geometry.setAttribute("normal", to)
  const attribute = (name: string, size: number) => {
    const a = new InstancedBufferAttribute(new Float32Array(COUNT * size), size)
    a.setUsage(DynamicDrawUsage)
    geometry.setAttribute(name, a)
    return a
  }
  const iPos = attribute("iPos", 3)
  const iSize = attribute("iSize", 3)
  const iQuat = attribute("iQuat", 4)
  const iColor = attribute("iColor", 4)
  geometry.instanceCount = COUNT

  const uniforms = { light: { value: light }, eye: { value: new Vector3() }, floorZ: { value: -40 }, strength: { value: 0.16 } }
  const blocks = new Mesh(geometry, new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms }))
  // Each pixel is shaded once however many shadows overlap: they share one
  // plane, and only the first to reach it passes the depth test.
  const shadows = new Mesh(geometry, new ShaderMaterial({ vertexShader: vertex, fragmentShader: shade, uniforms, defines: { SHADOW: "" }, transparent: true, premultipliedAlpha: true, depthFunc: LessDepth }))
  blocks.frustumCulled = shadows.frustumCulled = false
  shadows.renderOrder = 1
  scene.add(blocks, shadows)

  // Stations ------------------------------------------------------------------

  const stations: Station[] = all.map((el) => {
    const tilt = (el.dataset.stageTilt ?? "0 0 0").split(" ").map((d) => (Number(d) * Math.PI) / 180)
    return {
      el, kind: el.dataset.stage === "flat" ? FLAT : SOLID,
      x: 0, y: 0, w: 0, h: 0, morph: 1, aspect: 1, land: 0, leave: 0, shown: -1, held: false,
      rest: new Quaternion().setFromEuler(new Euler(tilt[0], tilt[1], tilt[2])),
      flight: (el.dataset.stageFlight ?? "").split(",").filter(Boolean).map(rgb),
    }
  })

  /** The picture on show, where a page has one for each theme. */
  const shown = (el: Element) => { const all = [...el.querySelectorAll("img")]; return all.find((i) => i.offsetWidth) ?? all[0] }
  // Drawings in currentColor take the ink of the section they are shown in,
  // unless they carry a colour of their own (data-stage-own).
  const ink = (s: Station) => getComputedStyle(s.el.parentElement!).color
  const picture = async (from: Element, colour = ""): Promise<HTMLImageElement> => {
    const img = from instanceof HTMLImageElement ? from : shown(from)
    if (img) {
      img.loading = "eager"
      await img.decode()
      return img
    }
    const svg = from instanceof SVGSVGElement ? from : from.querySelector("svg")!
    const copy = svg.cloneNode(true) as SVGSVGElement
    const style = getComputedStyle(svg)
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg")
    copy.setAttribute("width", "256")
    copy.setAttribute("height", "256")
    for (const k of ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"]) copy.setAttribute(k, svg.getAttribute(k) ?? style.getPropertyValue(k).replace(style.color, "currentColor"))
    copy.setAttribute("color", svg.hasAttribute("data-stage-own") ? style.color : colour)
    const made = new Image()
    made.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
    await made.decode()
    return made
  }

  const build = async (s: Station, from: Element): Promise<Shape> => {
    const kind = s.el.dataset.stageShape
    if (kind?.startsWith("bars:")) return bars(kind.slice(5).split(",").map(Number), s.flight, hash)
    if (kind?.startsWith("plates:")) return plates(kind.slice(7).split(",").map((r) => r.split("|").map(rgb)), hash)
    if (s.kind === FLAT) return fromPicture(await picture(from))
    const accents = (s.el.dataset.stageAccents ?? "").split(",").filter(Boolean).map(rgb)
    if (s.el.dataset.stageText !== undefined) {
      const style = getComputedStyle(from)
      await document.fonts.load(`${style.fontWeight} 100px ${style.fontFamily}`, from.textContent!)
      aspect(s)
      return fromSilhouette({ text: from.textContent!.trim(), font: style.fontFamily, weight: style.fontWeight, color: ink(s), wide: s.aspect }, accents, hash)
    }
    return fromSilhouette(await picture(from, ink(s)), accents, hash)
  }

  const aspect = (s: Station) => {
    if (s.kind === SOLID && s.el.dataset.stageText !== undefined) s.aspect = Math.max(1, s.w / s.h)
  }
  const load = (s: Station) => (s.loading ??= build(s, s.el).then((shape) => {
    s.shape = shape
    s.el.classList.add("built")
    wake()
  }, () => {}))
  /** Fades the real picture (--shown in the page's CSS). Without blocks to build it, or with the keyboard in it, it shows. */
  const show = (s: Station, i: number) => {
    const to = s.shape && !s.held ? 1 - range(Math.abs(place - i), 0.004, 0.07) : 1
    if (to !== s.shown) s.el.style.setProperty("--shown", String(+(s.shown = to).toFixed(3)))
  }

  // A page asks a solid to become something else, such as the icon under the
  // pointer, by sending it "stage:shape" with the element to copy.
  const wanted = new WeakMap<Station, Element>()
  for (const s of stations) {
    s.el.addEventListener("stage:shape", async (e) => {
      const from = ((e as CustomEvent).detail as Element | null) ?? s.el
      wanted.set(s, from)
      await load(s)
      const shape = await build(s, from).catch(() => undefined)
      if (!shape || wanted.get(s) !== from) return
      s.before = s.morph < 1 && s.before ? between(s) : s.shape
      s.shape = shape
      s.morph = 0
      wake()
    })
    // The keyboard can reach a window before its blocks do.
    if (s.kind === FLAT) for (const on of ["focusin", "focusout"]) s.el.addEventListener(on, () => { s.held = on === "focusin"; wake() })
    s.el.addEventListener("pointerdown", (e) => {
      if (s.kind === SOLID && e.pointerType !== "touch") { push = 1; wake() }
    })
  }
  /** A shape caught halfway through a change. */
  const between = (s: Station): Shape => {
    const a = s.before!, b = s.shape!, mid = new Float32Array(a.length)
    for (let i = 0; i < COUNT; i++) {
      const k = turnOf(s.morph, i)
      for (let j = 0; j < STRIDE; j++) mid[i * STRIDE + j] = a[i * STRIDE + j] + (b[i * STRIDE + j] - a[i * STRIDE + j]) * k
    }
    return mid
  }
  const turnOf = (m: number, i: number) => range(m, hash[i * 4 + 1] * 0.45, hash[i * 4 + 1] * 0.45 + 0.55)

  // Layout --------------------------------------------------------------------

  let W = 0, H = 0, ratio = 0, cap = 2, end = 0
  // The channel the blocks fly through, every BIN pixels down the page: the
  // widest space beside the words and cards there. It narrows and bends but
  // never closes, so the stream is never cut.
  const BIN = 16
  let laneL: Float32Array = new Float32Array(1), laneR: Float32Array = new Float32Array(1)
  const text = document.createRange()
  const measure = () => {
    const w = document.documentElement.clientWidth, h = window.innerHeight
    // Mobile browsers change the height as their toolbar hides; keep the canvas.
    if (w !== W || h > H || h < H * 0.75 || !ratio) {
      W = w; H = h
      ratio = Math.min(devicePixelRatio, W < 720 ? Math.min(cap, 1.75) : cap)
      renderer.setPixelRatio(ratio)
      renderer.setSize(W, H)
      camera.aspect = W / H
      camera.position.z = H / 2 / Math.tan((FOV * Math.PI) / 360)
      camera.near = 50
      camera.far = camera.position.z * 3
      camera.updateProjectionMatrix()
      uniforms.eye.value.copy(camera.position)
    }
    const scroll = window.scrollY
    end = Math.max(1, document.documentElement.scrollHeight - H)
    for (const s of stations) {
      const r = (s.kind === FLAT ? s.el.querySelector("[data-stage-box]") ?? shown(s.el) ?? s.el : s.el).getBoundingClientRect()
      s.x = r.left; s.y = r.top + scroll; s.w = r.width; s.h = r.height
      const rail = s.el.closest("[data-stage-sticky]")?.parentElement?.getBoundingClientRect()
      s.rail = rail && [rail.top + scroll, rail.bottom + scroll]
    }
    channel(scroll)
    const n = stations.length
    stations.forEach((s, i) => {
      const middle = (s.rail?.[0] ?? s.y) + Math.min(s.h, H) * 0.5
      s.land = i ? Math.max(Math.min(middle - H * (s.kind === FLAT ? 0.7 : 0.6), end - 2), stations[i - 1].land + H * 0.25) : -1
      s.leave = (s.rail?.[1] ?? s.y + s.h) - H * (i ? 0.6 : 0.8)
    })
    // Stops near the foot of the page still get their turn before it ends.
    for (let i = n - 1, last = end - 2; i > 0; i--) last = (stations[i].land = Math.min(stations[i].land, last)) - H * 0.12
    // A flight takes between half a screen of scrolling and two and a half.
    stations.forEach((s, i) => {
      const to = stations[i + 1]?.land ?? Infinity
      s.leave = Math.max(Math.min(Math.max(s.leave, to - H * 2.5), to - H * 0.5), s.land + (to - s.land) * (i ? 0.2 : 0))
    })
    wake()
  }
  const channel = (scroll: number) => {
    const bins = Math.ceil((end + H) / BIN) + 1
    const taken: [number, number][][] = Array.from({ length: bins }, () => [])
    for (const el of document.querySelectorAll("[data-stage-clear]")) {
      // The text's own extent, which can be narrower than its box.
      text.selectNodeContents(el)
      const r = text.getBoundingClientRect()
      if (!r.height) continue
      // Taller than it is, so that easing the bends doesn't cut its corners.
      for (let i = Math.max(0, Math.floor((r.top + scroll - H * 0.11) / BIN)); i < Math.min(bins, (r.bottom + scroll + H * 0.11) / BIN); i++) taken[i].push([r.left - 20, r.right + 20])
    }
    const least = W < 720 ? 26 : Math.max(36, W * 0.032)
    const L = new Float32Array(bins), R = new Float32Array(bins)
    for (let i = 0; i < bins; i++) {
      // The gap on the right, or a much wider one on the left or in between.
      const t = taken[i].sort((a, b) => a[0] - b[0])
      let from = 0, best = 0
      L[i] = 0; R[i] = W
      for (const [left, right] of t) {
        if (left - from > best) { best = left - from; L[i] = from; R[i] = left }
        from = Math.max(from, right)
      }
      if (t.length && best < Math.max((W - from) * 1.3, W * 0.12)) { L[i] = Math.min(from, W - least); R[i] = W }
    }
    // Bends are eased over about a third of a screen, by three box blurs.
    laneL = ease(L); laneR = ease(R)
  }
  const ease = (from: Float32Array) => {
    const reach = Math.max(4, Math.round(H * 0.07 / BIN)), n = from.length
    let a = from
    for (let pass = 0; pass < 3; pass++) {
      const b = new Float32Array(n)
      let sum = 0
      for (let i = -reach; i <= reach; i++) sum += a[clamp(i, 0, n - 1)]
      for (let i = 0; i < n; i++) {
        b[i] = sum / (reach * 2 + 1)
        sum += a[Math.min(n - 1, i + reach + 1)] - a[Math.max(0, i - reach)]
      }
      a = b
    }
    return a
  }
  /** Where the page is on the way from station to station: 2.3 is 30% of the way from the third to the fourth. */
  const progress = (scroll: number) => {
    for (let i = 0; i < stations.length - 1; i++) {
      const to = stations[i + 1].land, from = stations[i].leave
      if (scroll < to) return i + clamp((scroll - from) / (to - from))
    }
    return stations.length - 1
  }

  // Pointer -------------------------------------------------------------------

  const pointer = { x: -1e4, y: -1e4, on: 0 }
  const lean = { x: 0, y: 0 }
  let push = 0
  const lift = new Float32Array(COUNT)
  const speed = new Float32Array(COUNT)
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.on = 1
    const near = stations[Math.round(place)]
    if (near?.kind === SOLID && near.y - scrollY < H && near.y + near.h > scrollY) wake()
  }, { passive: true })
  document.documentElement.addEventListener("pointerleave", () => { pointer.on = 0; pointer.x = pointer.y = -1e4; wake() })

  // Frames --------------------------------------------------------------------

  let stopped = false, place = -1, last = 0, running = false, blank = false, slow = 0, drawn = 0, script = 0
  /** The first solid's entrance, 0 to 1, and what it is made from. */
  let opening = 0, drawnAt = 0
  const carried = arriving()
  const q = new Quaternion(), qa = new Quaternion(), qb = new Quaternion(), qt = new Quaternion(), axis = new Vector3(), v = new Vector3()
  const iso = new Quaternion().setFromEuler(new Euler(-0.95, 0.18, 0.42))
  const flatOut = new Quaternion().setFromEuler(new Euler(-0.5, 0, 0.08))
  const none = new Quaternion(), spin = new Quaternion()

  /** One station's view of block i, written to `to`: position, size and colour. */
  const A = new Float32Array(9), B = new Float32Array(9)
  const pose = (s: Station, i: number, turned: Quaternion, depth: number, scale: number, top: number, into: Float32Array) => {
    const k = i * STRIDE
    const b = s.shape!
    let u = b[k], t = b[k + 1], z = b[k + 2], w = b[k + 3], h = b[k + 4], d = b[k + 5], r = b[k + 6], g = b[k + 7], l = b[k + 8]
    if (s.morph < 1 && s.before) {
      const a = s.before, m = turnOf(s.morph, i), hop = Math.sin(Math.PI * m)
      u = a[k] + (u - a[k]) * m; t = a[k + 1] + (t - a[k + 1]) * m
      z = a[k + 2] + (z - a[k + 2]) * m + hop * (0.12 + 0.2 * hash[i * 4 + 2])
      w = a[k + 3] + (w - a[k + 3]) * m; h = a[k + 4] + (h - a[k + 4]) * m; d = a[k + 5] + (d - a[k + 5]) * m
      r = a[k + 6] + (r - a[k + 6]) * m; g = a[k + 7] + (g - a[k + 7]) * m; l = a[k + 8] + (l - a[k + 8]) * m
    }
    // Shapes are measured in widths of a square, or of the picture.
    const size = s.kind === FLAT ? s.w : Math.min(s.w, s.h * s.aspect)
    const tall = s.kind === FLAT ? s.h : size
    let grow = depth
    // The first solid rises out of the page once, as it opens.
    if (s === stations[0] && opening < 1 && !carried) grow *= out(clamp(opening * 1.8 - Math.hypot(u, t) * 1.1))
    v.set(u * size * scale, t * tall * scale, (z + d / 2) * size * scale * grow).applyQuaternion(turned)
    into[0] = v.x + s.x + s.w / 2 - W / 2
    into[1] = v.y + H / 2 - (s.y - top + s.h / 2)
    into[2] = v.z
    into[3] = w * size * scale; into[4] = h * tall * scale; into[5] = d * size * scale * grow
    into[6] = r; into[7] = g; into[8] = l
  }

  const frame = (now: number) => {
    if (stopped) return
    const began = performance.now()
    // A frame can be stamped earlier than the moment that asked for it.
    const dt = clamp((now - last) / 1000 || 0.016, 0.001, 0.05)
    last = now
    const top = window.scrollY
    const goal = progress(top)
    if (place < 0) place = goal
    // Long jumps skip the flights in between.
    if (Math.abs(goal - place) > 1.6) place = goal - Math.sign(goal - place) * 1.6
    place += (goal - place) * (1 - Math.exp(-dt * 11))
    if (Math.abs(goal - place) < 0.0008) place = goal

    const i0 = Math.min(Math.floor(place), stations.length - 1)
    const a = stations[i0], b = stations[Math.min(i0 + 1, stations.length - 1)]
    const t = place - i0
    for (const near of [a, b, stations[i0 - 1], stations[i0 + 2]]) if (near) load(near)
    stations.forEach((s, i) => { if (s.kind === FLAT) show(s, i) })

    let moving = goal !== place
    if (opening < 1 && a.shape) { opening = Math.min(1, opening + dt / 1.4); moving = true }
    for (const s of [a, b]) if (s.morph < 1) { s.morph = Math.min(1, s.morph + dt / 0.75); moving = true }

    for (const s of [a, b]) if (s.rail) s.y = s.el.getBoundingClientRect().top + top
    // Nothing to draw when the blocks rest under a real picture, or off screen.
    const seen = (s: Station) => s.y - top < H * 1.15 && s.y + s.h - top > -H * 0.15
    const parked = a.kind === FLAT && a.shown === 1 && t < 0.004 && opening === 1
    const hidden = parked || !a.shape || (t > 0 && !b.shape) || (t === 0 && !seen(a)) || (!seen(a) && !seen(b) && t === 0)
    if (hidden) {
      if (!blank) { renderer.clear(); blank = true }
    } else {
      blank = false
      draw(a, b, t, top, dt, (m) => { moving ||= m })
      renderer.render(scene, camera)
      drawn++
    }
    script = script * 0.9 + (performance.now() - began) * 0.1
    // A device that can't keep up gets fewer pixels, then no shadows.
    slow = !hidden && dt > 0.024 ? slow + 1 : Math.max(0, slow - 0.5)
    if (slow > 24) {
      slow = 0
      if (cap > 1) { cap = Math.max(1, cap - 0.5); ratio = 0; measure() } else shadows.visible = false
    }
    running = moving
    if (running) requestAnimationFrame(frame)
    report()
  }

  const draw = (a: Station, b: Station, t: number, top: number, dt: number, stir: (m: boolean) => void) => {
    const P = iPos.array as Float32Array, S = iSize.array as Float32Array, Q = iQuat.array as Float32Array, C = iColor.array as Float32Array
    // Solids lean towards the pointer.
    const wantX = pointer.on ? clamp((pointer.y - H / 2) / H, -0.5, 0.5) * 0.5 : 0
    const wantY = pointer.on ? clamp((pointer.x - W / 2) / W, -0.5, 0.5) * 0.7 : 0
    lean.x += (wantX - lean.x) * (1 - Math.exp(-dt * 5)); lean.y += (wantY - lean.y) * (1 - Math.exp(-dt * 5))
    const solid = (a.kind === SOLID && t < 1) || (b.kind === SOLID && t > 0)
    if (solid && Math.abs(wantX - lean.x) + Math.abs(wantY - lean.y) > 0.002) stir(true)
    q.setFromEuler(new Euler(lean.x, lean.y, 0))

    const arrive = range(t, 0.5, 0.97), depart = range(t, 0, 0.35)
    const depthA = a.kind === FLAT ? depart : 1, depthB = b.kind === FLAT ? 1 - arrive : 1
    if (a.kind === FLAT) qa.slerpQuaternions(none, flatOut, depart); else qa.copy(q).multiply(a.rest)
    if (b.kind === FLAT) qb.slerpQuaternions(iso, none, arrive); else qb.copy(q).multiply(b.rest)
    const scaleB = b.kind === FLAT ? 0.72 + 0.28 * arrive : 1
    const from = a.flight, into = b.flight.length ? b.flight : from
    const cube = Math.max(9, Math.min(W, 1400) * 0.013)
    const hit = 0.13 * Math.min(W, 1400)
    const flying = t > 0 && b.shape
    const far = camera.position.z
    let stirred = false
    for (let i = 0; i < COUNT; i++) {
      const h1 = hash[i * 4], h2 = hash[i * 4 + 1], h3 = hash[i * 4 + 2], h4 = hash[i * 4 + 3]
      pose(a, i, qa, depthA, 1, top, A)
      let x = A[0], y = A[1], z = A[2], w = A[3], h = A[4], d = A[5], r = A[6], g = A[7], l = A[8]
      let lit = a.kind === FLAT ? depthA : 1
      qt.copy(qa)
      if (flying) {
        pose(b, i, qb, depthB, scaleB, top, B)
        // The end nearest the next stop leaves first and the rest follow, so
        // the blocks pour from one thing into the next.
        const lead = clamp(0.5 + a.shape![i * STRIDE + 1]) * 0.7 + h1 * 0.3
        const k = range(t, 0.05 + lead * 0.27, 0.55 + lead * 0.27)
        const up = Math.sin(Math.PI * k)
        const s = cube * (0.6 + h2 * 0.9)
        const bend = up * Math.min(W, 1600) * 0.06
        x += (B[0] - x) * k + (h3 - 0.5) * 2 * bend
        y += (B[1] - y) * k + (h4 - 0.5) * 1.4 * bend
        z += (B[2] - z) * k + up * (90 + h2 * 330)
        w += (B[3] - w) * k; h += (B[4] - h) * k; d += (B[5] - d) * k
        const c = up * 0.92
        w += (s - w) * c; h += (s - h) * c; d += (s - d) * c
        r += (B[6] - r) * k; g += (B[7] - g) * k; l += (B[8] - l) * k
        // They leave in the colours of what they were and arrive in those of
        // what they become.
        if (into.length) {
          const p = into[(h4 * into.length) | 0], o = from.length ? from[(h4 * from.length) | 0] : [A[6], A[7], A[8]]
          const m = range(k, 0.3, 0.6)
          r += (o[0] + (p[0] - o[0]) * m - r) * c; g += (o[1] + (p[1] - o[1]) * m - g) * c; l += (o[2] + (p[2] - o[2]) * m - l) * c
        }
        // Into the channel, on the screen: across it as they were across the
        // page, and smaller where it is narrow.
        const f = far / (far - z), sx = x * f + W / 2
        const bin = clamp((H / 2 - y * f + top) / BIN, 0, laneL.length - 1) | 0
        const L = laneL[bin], wide = laneR[bin] - L
        // In it as soon as it is clear of the thing it left or is going to.
        const free = Math.min(Math.abs(y - A[1]), Math.abs(y - B[1])) / 60
        const now = smooth(Math.min(1, Math.max(up * 1.6, free)))
        x += (L + clamp(sx / W, -0.04, 1.04) * wide - sx) * now / f
        const small = 1 + (clamp(wide / (W * 0.36), 0.34, 1) - 1) * now
        w *= small; h *= small; d *= small
        const litB = b.kind === FLAT ? depthB : 1
        lit += (litB - lit) * k
        lit = Math.max(lit, up)
        qt.slerpQuaternions(qa, qb, k)
        axis.set(h1 - 0.5, h2 - 0.5, h3 - 0.5).normalize()
        qt.multiply(spin.setFromAxisAngle(axis, smooth(k) * Math.PI * 2 * (h4 > 0.5 ? 1 : -1)))
      }
      // Blocks near the pointer rise, and a press sends a wave out.
      let want = 0
      if (solid && pointer.on && lit > 0.5) {
        const px = x + W / 2 - pointer.x, py = H / 2 - y - pointer.y
        const close = 1 - (px * px + py * py) / (hit * hit)
        if (close > 0) want = close * close * hit * 0.42
      }
      if (push && want) speed[i] += push * want * 22
      const force = (want - lift[i]) * 150 - speed[i] * 15
      speed[i] += force * dt
      lift[i] += speed[i] * dt
      if (Math.abs(speed[i]) > 0.6 || Math.abs(want - lift[i]) > 0.3) stirred = true
      if (lift[i]) { v.set(0, 0, lift[i]).applyQuaternion(qa); x += v.x; y += v.y; z += v.z }
      const i3 = i * 3, i4 = i * 4
      if (carried && opening < 1) {
        // From where they were on the page before this one.
        const c = i * 14, m = range(opening, h1 * 0.35, 0.65 + h1 * 0.35), up = Math.sin(Math.PI * m)
        x = carried[c] + (x - carried[c]) * m + (h3 - 0.5) * up * W * 0.12
        y = carried[c + 1] + (y - carried[c + 1]) * m + (h4 - 0.5) * up * W * 0.08
        z = carried[c + 2] + (z - carried[c + 2]) * m + up * (60 + h2 * 260)
        w = carried[c + 3] + (w - carried[c + 3]) * m; h = carried[c + 4] + (h - carried[c + 4]) * m; d = carried[c + 5] + (d - carried[c + 5]) * m
        qb.set(carried[c + 6], carried[c + 7], carried[c + 8], carried[c + 9])
        qt.copy(qb.slerp(qt, m))
        r = carried[c + 10] + (r - carried[c + 10]) * m; g = carried[c + 11] + (g - carried[c + 11]) * m; l = carried[c + 12] + (l - carried[c + 12]) * m
        lit = carried[c + 13] + (lit - carried[c + 13]) * m
      }
      P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z
      S[i3] = w; S[i3 + 1] = h; S[i3 + 2] = Math.max(d, 0.01)
      Q[i4] = qt.x; Q[i4 + 1] = qt.y; Q[i4 + 2] = qt.z; Q[i4 + 3] = qt.w
      C[i4] = r; C[i4 + 1] = g; C[i4 + 2] = l; C[i4 + 3] = lit
    }
    push = 0
    drawnAt = top
    if (stirred) stir(true)
    iPos.needsUpdate = iSize.needsUpdate = iQuat.needsUpdate = iColor.needsUpdate = true
  }

  // From page to page ---------------------------------------------------------

  // The Karya Labs sites share an origin. The blocks' places are kept for the
  // next page of theirs, whose first solid is built from them.
  function carry() {
    if (!drawn) return
    const all = new Int16Array(COUNT * 14)
    for (let i = 0; i < COUNT; i++) {
      const c = i * 14
      for (let j = 0; j < 3; j++) { all[c + j] = clamp(iPos.array[i * 3 + j] + (j === 1 ? scrollY - drawnAt : 0), -32000, 32000); all[c + 3 + j] = iSize.array[i * 3 + j] * 16 }
      for (let j = 0; j < 4; j++) { all[c + 6 + j] = iQuat.array[i * 4 + j] * 32000; all[c + 10 + j] = iColor.array[i * 4 + j] * 255 }
    }
    let bytes = ""
    for (const b of new Uint8Array(all.buffer)) bytes += String.fromCharCode(b)
    try { sessionStorage.setItem(CARRY, JSON.stringify({ at: Date.now(), page: location.pathname, blocks: btoa(bytes) })) } catch { /* The next page opens as usual. */ }
  }

  function wake() {
    if (running || stopped) return
    running = true
    last = performance.now() - 16
    requestAnimationFrame(frame)
  }
  const report = () => document.dispatchEvent(new CustomEvent<Stats>("stage:frame", { detail: { blocks: COUNT, calls: shadows.visible ? 2 : 1, script, frames: drawn, asleep: !running } }))

  addEventListener("scroll", wake, { passive: true })
  addEventListener("resize", measure, { passive: true })
  const sizes = new ResizeObserver(measure)
  sizes.observe(document.body)
  // Colours follow the theme: read the pictures again when it changes.
  const again = () => {
    for (const s of stations) if (s.loading) { s.loading = undefined; if (!wanted.has(s) || wanted.get(s) === s.el) load(s) }
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => setTimeout(again, 60))
  document.addEventListener("stage:theme", again)
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); stop() })
  const stop = () => {
    stopped = true
    removeEventListener("scroll", wake)
    removeEventListener("pagehide", carry)
    removeEventListener("resize", measure)
    sizes.disconnect()
    renderer.dispose()
    document.documentElement.classList.remove("staged")
    for (const s of stations) { s.el.classList.remove("built"); s.el.style.removeProperty("--shown") }
    canvas.remove()
  }
  addEventListener("pagehide", carry)
  document.documentElement.classList.add("staged")
  measure()
  return { stop }
}
