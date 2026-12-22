// The stage: 1,024 lit blocks that build a logo, then fly to the next thing on
// the page and assemble it. One canvas, two draw calls, and no frame is drawn
// while nothing moves.
//
// A page marks its stations in the HTML, in reading order:
//
//   data-stage="solid"  a 3D object made from the picture, SVG or text inside.
//   data-stage="flat"   a picture the blocks assemble. They land exactly on it,
//                       then the real picture takes over.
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
  /** Top and bottom of what a sticky station travels along. */
  rail?: number[]
  /** Width over height of what a solid shows. */
  aspect: number
  flight: [number, number, number][]
  grow: number
  land: number; leave: number
  landed: boolean
  loading?: Promise<void>
}

const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x)
const smooth = (x: number) => x * x * (3 - 2 * x)
const range = (x: number, a: number, b: number) => smooth(clamp((x - a) / (b - a)))
const out = (x: number) => 1 - (1 - x) ** 3

const vertex = /* glsl */ `
attribute vec3 iPos; attribute vec3 iSize; attribute vec4 iQuat; attribute vec4 iColor;
varying vec3 vNormal; varying vec4 vColor; varying vec3 vAt;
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
  p.xy -= light.xy / light.z * up;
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
varying vec4 vColor;
uniform float strength;
void main() {
  float a = strength * clamp(vColor.a * 1.4 - 0.2, 0.0, 1.0);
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
      x: 0, y: 0, w: 0, h: 0, morph: 1, grow: 0, aspect: 1, land: 0, leave: 0, landed: false,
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
    wake()
  }, () => { land(s) }))

  /** The real picture is in place; it never hides again. */
  const land = (s: Station) => {
    if (s.landed) return
    s.landed = true
    s.el.classList.add("landed")
    fading = performance.now() + 260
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
    if (s.kind === FLAT) s.el.addEventListener("focusin", () => land(s))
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
  /** Words the blocks fly around instead of behind. */
  let words: { y: number; tall: number; left: number; right: number }[] = []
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
    words = [...document.querySelectorAll("[data-stage-clear]")].map((el) => {
      // The text's own extent, which can be narrower than its box.
      text.selectNodeContents(el)
      const r = text.getBoundingClientRect()
      return { y: r.top + scroll + r.height / 2, tall: r.height / 2, left: r.left - 24, right: r.right + 24 }
    }).filter((r) => r.tall)
    stations.forEach((s, i) => {
      s.land = i ? Math.min((s.rail?.[0] ?? s.y) + Math.min(s.h, H) * 0.5 - H * 0.6, end - 2) : -1
      s.leave = (s.rail?.[1] ?? s.y + s.h) - H * (i ? 0.5 : 0.8)
    })
    wake()
  }
  let resting = false, rest = 0
  const scrolled = () => {
    resting = false
    clearTimeout(rest)
    rest = window.setTimeout(() => { resting = true; wake() }, 450)
    wake()
  }
  /** Where the page is on the way from station to station: 2.3 is 30% of the way from the third to the fourth. */
  const progress = (scroll: number) => {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i], b = stations[i + 1]
      const to = Math.max(b.land, a.land + H * 0.25)
      const from = Math.max(Math.min(Math.max(a.leave, to - H * 1.75), to - H * 0.5), a.land)
      if (scroll < to) {
        const t = clamp((scroll - from) / (to - from))
        // Nobody waits for a picture: once the page rests with one well on its
        // way, it lands, and one that has landed stays.
        return b.kind === FLAT && t > 0.42 && (resting || b.landed) ? i + 1 : i + t
      }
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

  let stopped = false, place = -1, last = 0, running = false, fading = 0, blank = false, slow = 0, drawn = 0, script = 0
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
    if (s.kind === SOLID && s.grow < 1) grow *= out(clamp(s.grow * 1.8 - Math.hypot(u, t) * 1.1))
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
    for (const s of stations) if (s.kind === FLAT && !s.landed && place > stations.indexOf(s) - 0.012) land(s)
    load(a); load(b)
    const later = stations[i0 + 2]
    if (later) requestAnimationFrame(() => load(later))

    let moving = goal !== place
    for (const s of [a, b]) {
      if (s.kind !== SOLID || !s.shape) continue
      if (s.grow === 0) s.el.classList.add("built")
      if (s.grow < 1 && (s === a || t > 0.4)) { s.grow = Math.min(1, s.grow + dt / 1.5); moving = true }
      if (s.morph < 1) { s.morph = Math.min(1, s.morph + dt / 0.75); moving = true }
    }

    for (const s of [a, b]) if (s.rail) s.y = s.el.getBoundingClientRect().top + top
    // Nothing to draw when the blocks rest under a real picture, or off screen.
    const seen = (s: Station) => s.y - top < H * 1.15 && s.y + s.h - top > -H * 0.15
    const parked = t < 0.004 && a.kind === FLAT && a.landed && now > fading
    const hidden = parked || !a.shape || (t > 0 && !b.shape) || (t === 0 && !seen(a)) || (!seen(a) && !seen(b))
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
    running = moving || now < fading + 40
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
    const palette = b.flight.length ? b.flight : a.flight
    const cube = Math.max(9, Math.min(W, 1400) * 0.013)
    const hit = 0.13 * Math.min(W, 1400)
    const flying = t > 0 && b.shape
    const far = camera.position.z
    const among = clamp(Math.min(t, 1 - t) * 14)
    const near = flying ? words.filter((r) => Math.abs(r.y - top - H / 2) < H / 2 + r.tall + 110) : []
    let stirred = false
    for (let i = 0; i < COUNT; i++) {
      const h1 = hash[i * 4], h2 = hash[i * 4 + 1], h3 = hash[i * 4 + 2], h4 = hash[i * 4 + 3]
      pose(a, i, qa, depthA, 1, top, A)
      let x = A[0], y = A[1], z = A[2], w = A[3], h = A[4], d = A[5], r = A[6], g = A[7], l = A[8]
      let lit = a.kind === FLAT ? depthA : 1
      qt.copy(qa)
      if (flying) {
        pose(b, i, qb, depthB, scaleB, top, B)
        // Each block leaves and lands in its own time.
        const k = range(t, 0.02 + h1 * 0.28, 0.52 + h1 * 0.3)
        const up = Math.sin(Math.PI * k)
        const s = cube * (0.6 + h2 * 0.9)
        const bend = up * W * 0.09
        x += (B[0] - x) * k + (h3 - 0.5) * 2 * bend
        y += (B[1] - y) * k + (h4 - 0.5) * 1.4 * bend
        z += (B[2] - z) * k + up * (90 + h2 * 330)
        w += (B[3] - w) * k; h += (B[4] - h) * k; d += (B[5] - d) * k
        const c = up * 0.92
        w += (s - w) * c; h += (s - h) * c; d += (s - d) * c
        r += (B[6] - r) * k; g += (B[7] - g) * k; l += (B[8] - l) * k
        if (palette.length) {
          const p = palette[(h4 * palette.length) | 0]
          r += (p[0] - r) * c; g += (p[1] - g) * c; l += (p[2] - l) * c
        }
        if (near.length) {
          // Words with room beside them push the blocks there. Where they fill
          // the line, blocks shrink away instead.
          const f = far / (far - z), sx = x * f + W / 2, sy = H / 2 - y * f + top
          const now = Math.min(1, up * 2.5)
          let edge = 0, gone = 0
          for (const word of near) {
            const soft = smooth(clamp(1.3 - Math.max(0, Math.abs(sy - word.y) - word.tall) / 130))
            if (word.right < W * 0.74) edge = Math.max(edge, word.right * soft)
            else gone = Math.max(gone, smooth(clamp(1.3 - Math.max(0, Math.abs(sy - word.y) - word.tall, word.left - sx, sx - word.right) / 40)))
          }
          if (edge) x += (edge + clamp(sx / W, -0.05, 1.05) * (W - edge) - sx) * now / f
          if (gone) { const left = 1 - gone * among; w *= left; h *= left; d *= left }
        }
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
      P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z
      S[i3] = w; S[i3 + 1] = h; S[i3 + 2] = Math.max(d, 0.01)
      Q[i4] = qt.x; Q[i4 + 1] = qt.y; Q[i4 + 2] = qt.z; Q[i4 + 3] = qt.w
      C[i4] = r; C[i4 + 1] = g; C[i4 + 2] = l; C[i4 + 3] = lit
    }
    push = 0
    if (stirred) stir(true)
    iPos.needsUpdate = iSize.needsUpdate = iQuat.needsUpdate = iColor.needsUpdate = true
  }

  function wake() {
    if (running || stopped) return
    running = true
    last = performance.now() - 16
    requestAnimationFrame(frame)
  }
  const report = () => document.dispatchEvent(new CustomEvent<Stats>("stage:frame", { detail: { blocks: COUNT, calls: shadows.visible ? 2 : 1, script, frames: drawn, asleep: !running } }))

  addEventListener("scroll", scrolled, { passive: true })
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
    removeEventListener("scroll", scrolled)
    clearTimeout(rest)
    removeEventListener("resize", measure)
    sizes.disconnect()
    renderer.dispose()
    document.documentElement.classList.remove("staged")
    canvas.remove()
  }
  document.documentElement.classList.add("staged")
  measure()
  return { stop }
}
