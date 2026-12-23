// The stage: 1,024 lit blocks that build a logo, then run down the page as one
// plaited thread and knit the next thing on it. One canvas, and no frame is
// drawn while nothing moves.
//
// A page marks its stations in the HTML, in reading order:
//
//   data-stage="solid"  a 3D object made from the picture, SVG or text inside.
//   data-stage="flat"   a picture the blocks knit from the top and unravel from
//                       the bottom. The real picture shows down to that edge.
//
// A picture is held in the middle of the screen for a while (data-stage-sticky),
// so all of its knitting and unravelling happens where a reader is looking.
//
// What is on screen depends on the scroll position and nothing else: there is
// one set of blocks, so a thing is whole while they are there and gone while
// they are away, and scrolling back plays the same flight in reverse.
//
// Everything is progressive: without this script, a graphics chip or motion,
// the page shows the same pictures. README.md in this folder has the attributes.
import type { Engine } from "./engine"
import { webgl } from "./gl"
import { webgpu } from "./gpu"
import { BIN, clamp, hash, mix, pose, POSE, turned, type Frame, type Quat, type Rgb, type Side, type Span, type Store } from "./pose"
import { bars, COUNT, edges, fromPicture, fromSilhouette, knit, plates, STRIDE, type Shape } from "./shapes"

/** A sticky element, where its track starts on the page, how far it can travel, and how far it has. */
type Rail = { el: Element; top: number; hold: number; at: number }

type Station = {
  el: HTMLElement
  flat: boolean; odd: boolean
  /** Box in the page, in CSS pixels. */
  x: number; y: number; w: number; h: number
  /** Its top before anything holds it. */
  first: number
  shape?: Shape
  /** For a flat, how far down it is whole for each number of blocks in place. */
  whole?: Float32Array
  /** How far a solid is through changing into another shape. */
  morph: number
  rest: Quat
  /** Scroll positions: the first block lands, all is whole, the first block stirs, the last has left. */
  start: number; land: number; leave: number; gone: number
  /** The timing of the way from here to the next. */
  span: Span
  /** How much of a flat's real picture shows, and whether the keyboard is in it. */
  shown: number; held: boolean
  /** What holds it on the screen, if something does. */
  rail?: Rail
  /** Width over height of what a solid shows. */
  aspect: number
  strands: Rgb[]
  loading?: Promise<void>
}

const FOV = 26
/** Room for the navigation, how long a picture is held in screens, and the part of its knitting in which a tile sinks into place. */
const NAV = 84, HOLD = 0.8, SETTLE = 0.3
const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.trim().slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
/** The turning for angles around x, then y, then z. */
const euler = (x: number, y: number, z: number): Quat => {
  const [a, b, c, d, e, f] = [Math.cos(x / 2), Math.cos(y / 2), Math.cos(z / 2), Math.sin(x / 2), Math.sin(y / 2), Math.sin(z / 2)]
  return [d * b * c + a * e * f, a * e * c - d * b * f, a * b * f + d * e * c, a * b * c - d * e * f]
}
const times = (a: Quat, b: Quat): Quat => [
  a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1], a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
  a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
const FLAT: Quat = [0, 0, 0, 1]

const CARRY = "karya-blocks"
/** What a kept number is multiplied by to fit in 16 bits. */
const FINE = [1, 1, 1, 255, 16, 16, 16, 1, 32000, 32000, 32000, 32000, 255, 255, 255, 1]
/** The blocks as the last page left them, if that was a moment ago. */
const arriving = () => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(CARRY) ?? "null")
    sessionStorage.removeItem(CARRY)
    if (!kept || Date.now() - kept.at > 8000 || kept.page === location.pathname || scrollY > innerHeight) return
    const all = new Int16Array(Uint8Array.from(atob(kept.blocks), (c) => c.charCodeAt(0)).buffer)
    if (all.length !== COUNT * POSE) return
    return Float32Array.from(all, (v, i) => v / FINE[i % POSE])
  } catch { return }
}

/** Every block packed into the page's motion control, a small cube that they come out of and go back into. */
const packed = (el: Element) => {
  const r = el.getBoundingClientRect(), all = new Float32Array(COUNT * POSE), turn = euler(-0.21, -0.45, 0.05)
  const x = r.left + r.width / 2 - document.documentElement.clientWidth / 2, y = innerHeight / 2 - r.top - r.height / 2
  // A colour can be written in many ways, and a canvas reads them all.
  const dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
  dot.fillStyle = getComputedStyle(el).color
  dot.fillRect(0, 0, 1, 1)
  const ink = [...dot.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => c / 255)
  for (let i = 0; i < COUNT; i++) {
    const at = [0, 1, 2].map((k) => (hash[i * 4 + k] - 0.5) * 13)
    all.set([x + at[0], y + at[1], at[2], 1, 4, 4, 4, 0, ...turn, ...ink], i * POSE)
  }
  return all
}
/** Ends a stage whose blocks are still on their way into the control, and says where they were. */
let leaving: (() => Float32Array) | undefined

export type Stats = { engine: Engine["name"]; blocks: number; calls: number; script: number; frames: number; asleep: boolean }

/** Starts the stage. The blocks come out of `from`, unless they are on their way from another page or still going into it. */
export function start(from?: Element) {
  const all = [...document.querySelectorAll<HTMLElement>("[data-stage]")]
  // `?stage=webgl` or `?stage=webgpu` picks the engine, to compare them.
  const asked = new URLSearchParams(location.search).get("stage")
  let halt = (_into?: Element) => {}
  let over = false
  // WebGPU where there is a graphics chip for it, or else WebGL 2, also when
  // the browser takes the first one away. Without either the pictures stay.
  const makers = asked === "webgl" ? [webgl] : [webgpu(asked === "webgpu"), webgl]
  const next = async (carried?: Float32Array): Promise<void> => {
    const make = makers.shift()
    if (!make || over) return
    // Every station has two slots: its blocks, and what they are changing from.
    const store: Store = { shapes: [], lane: new Float32Array(4), lift: new Float32Array(COUNT * 2), carried }
    const engine = await make(store, all.length * 2).catch(() => undefined)
    if (!engine) return next(carried)
    if (over) return engine.drop()
    const stop = halt = run(all, engine, store)
    engine.lost = () => { stop(); next() }
  }
  const caught = leaving?.()
  if (all.length) next(caught ?? arriving() ?? (from && packed(from)))
  /** Ends it. The blocks go into `into` first, if they are on show. */
  return { stop(into?: Element) { over = true; halt(into) } }
}

function run(all: HTMLElement[], engine: Engine, store: Store) {
  const canvas = engine.canvas
  canvas.className = "stage-canvas"
  canvas.setAttribute("aria-hidden", "true")
  // On the page, not on the screen: when the browser scrolls before the next
  // frame is ready, the blocks move with what they stand on.
  Object.assign(canvas.style, { position: "absolute", inset: "0 auto auto 0", visibility: "hidden", willChange: "transform" })
  document.body.append(canvas)

  // Stations ------------------------------------------------------------------

  const stations: Station[] = all.map((el, i) => {
    const tilt = (el.dataset.stageTilt ?? "0 0 0").split(" ").map((d) => (Number(d) * Math.PI) / 180)
    const colours = (el.dataset.stageFlight ?? "").split(",").filter(Boolean).map(rgb)
    return {
      el, flat: el.dataset.stage === "flat", odd: i % 2 === 1,
      x: 0, y: 0, w: 0, h: 0, first: 0, morph: 1, aspect: 1, start: 0, land: 0, leave: 0, gone: 0, span: { up: 0, go: 1, come: 1, down: 0 }, shown: -1, held: false,
      rest: euler(tilt[0], tilt[1], tilt[2]),
      strands: colours.length ? [0, 1, 2].map((k) => colours[k % colours.length]) : [],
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
    const flight = (s.el.dataset.stageFlight ?? "").split(",").filter(Boolean).map(rgb)
    if (kind?.startsWith("bars:")) return bars(kind.slice(5).split(",").map(Number), flight, hash)
    if (kind?.startsWith("plates:")) return plates(kind.slice(7).split(",").map((r) => r.split("|").map(rgb)), hash)
    if (s.flat) {
      const over = s.el.querySelector<HTMLImageElement>("[data-stage-over]")
      return fromPicture(await picture(from), over ? { img: await picture(over), from: parseFloat(getComputedStyle(over).getPropertyValue("--x")) / 100 } : undefined)
    }
    const accents = (s.el.dataset.stageAccents ?? "").split(",").filter(Boolean).map(rgb)
    if (s.el.dataset.stageText !== undefined) {
      const style = getComputedStyle(from)
      await document.fonts.load(`${style.fontWeight} 100px ${style.fontFamily}`, from.textContent!)
      if (s.w) s.aspect = Math.max(1, s.w / s.h)
      return fromSilhouette({ text: from.textContent!.trim(), font: style.fontFamily, weight: style.fontWeight, color: ink(s), wide: s.aspect }, accents, hash)
    }
    return fromSilhouette(await picture(from, ink(s)), accents, hash)
  }
  const slot = (s: Station) => stations.indexOf(s) * 2
  const keep = (s: Station, shape: Shape) => {
    s.shape = shape
    if (s.flat) s.whole = edges(shape, s.odd)
    store.shapes[slot(s)] = shape
    engine.shape(slot(s))
  }
  const load = (s: Station) => (s.loading ??= build(s, s.el).then((shape) => {
    if (stopped || closing) return
    keep(s, knit(shape, s.odd))
    s.el.classList.add("built")
    wake()
  }, () => {}))
  /** Shows the real picture down to where the blocks have it whole (--shown in the page's CSS). Without blocks to build it, or with the keyboard in it, all of it shows. */
  const show = (s: Station, i: number) => {
    let to = 1
    if (s.whole && !s.held && !closing) {
      const t = i > place ? place - i + 1 : place - i
      const there = i > place ? 1 - (1 - t) / stations[i - 1].span.come : 1 - t / s.span.go
      const n = clamp(there) * COUNT, k = Math.min(COUNT - 1, Math.floor(n))
      to = Math.round(mix(s.whole[k], s.whole[k + 1], n - k) * 1000) / 1000
    }
    if (to !== s.shown) s.el.style.setProperty("--shown", String(s.shown = to))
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
      if (!shape || stopped || wanted.get(s) !== from) return
      store.shapes[slot(s) + 1] = s.morph < 1 ? between(s) : s.shape
      engine.shape(slot(s) + 1)
      keep(s, knit(shape, s.odd))
      s.morph = 0
      wake()
    })
    // A slider that uncovers another picture changes what there is to unravel.
    if (s.flat) s.el.addEventListener("change", () => { if (s.loading) { s.loading = undefined; load(s) } })
    // The keyboard can reach a window before its blocks do.
    if (s.flat) for (const on of ["focusin", "focusout"]) s.el.addEventListener(on, () => { s.held = on === "focusin"; wake() })
    s.el.addEventListener("pointerdown", (e) => {
      if (!s.flat && e.pointerType !== "touch") { push = 1; stir() }
    })
  }
  /** A shape caught halfway through a change. */
  const between = (s: Station): Shape => {
    const a = store.shapes[slot(s) + 1]!, b = s.shape!, mid = new Float32Array(a.length)
    for (let i = 0; i < COUNT; i++) {
      const k = turned(s.morph, i)
      for (let j = 0; j < STRIDE; j++) mid[i * STRIDE + j] = mix(a[i * STRIDE + j], b[i * STRIDE + j], k)
    }
    return mid
  }

  // Layout --------------------------------------------------------------------

  const held = document.querySelectorAll<HTMLElement>("[data-stage-sticky]")
  let W = 0, H = 0, ratio = 0, cap = 2, end = 0, page = 0, tall = 0, far = 0
  const text = document.createRange()
  const measure = () => {
    if (stopped) return
    const w = document.documentElement.clientWidth, h = window.innerHeight
    // Mobile browsers change the height as their toolbar hides; keep the canvas.
    if (w !== W || h > H || h < H * 0.75 || !ratio) {
      W = w; H = h
      // Taller than the screen, so a fast scroll doesn't uncover its end.
      tall = Math.round(H * 1.2)
      // Sharp, but at most 6.5 million pixels, on very large screens too.
      ratio = Math.min(devicePixelRatio, W < 720 ? Math.min(cap, 1.75) : cap, Math.sqrt(6.5e6 / W / tall))
      far = H / 2 / Math.tan((FOV * Math.PI) / 360)
      engine.size(Math.round(W * ratio), Math.round(tall * ratio))
      canvas.style.width = `${W}px`
      canvas.style.height = `${tall}px`
    }
    // Held pictures rest in the middle of the screen, under the navigation.
    // One that doesn't nearly fit there only passes.
    for (const el of held) {
      const h = el.offsetHeight
      el.style.setProperty("--stage-top", `${Math.round(Math.max(NAV, (H - h) / 2))}px`)
      if (el.matches("[data-stage]")) el.parentElement!.style.setProperty("--stage-hold", `${h < H * 1.08 - NAV ? Math.round(H * HOLD) : 0}px`)
    }
    const scroll = window.scrollY
    page = document.body.getBoundingClientRect().bottom + scroll
    end = Math.max(1, page - H)
    for (const s of stations) {
      const r = (s.flat ? s.el.querySelector("[data-stage-box]") ?? shown(s.el) ?? s.el : s.el).getBoundingClientRect()
      s.x = r.left; s.y = r.top + scroll; s.w = r.width; s.h = r.height
      s.rail = rail(s.el, scroll)
      s.first = s.y - (s.rail?.at ?? 0)
    }
    channel(scroll)
    engine.places()
    const n = stations.length
    stations.forEach((s, i) => {
      const top = s.first, hold = s.rail?.hold ?? 0
      if (s.flat) {
        // Knitted while it rises to the middle, whole there, unravelled before it goes.
        const rests = top - Math.max(NAV, (H - s.h) / 2)
        s.start = top - H * 0.78
        s.land = rests + hold * 0.25
        s.leave = rests + Math.max(hold * 0.62, H * 0.12)
        s.gone = Math.max(rests + hold + H * 0.1, s.leave + H * 0.3)
      } else {
        const middle = top + Math.min(s.h, H) / 2
        s.start = top - H * 0.85
        s.land = middle - H * 0.45
        s.leave = i ? middle + hold - H * 0.36 : Math.max(H * 0.04, top + s.h - H * 0.8)
        s.gone = i ? top + hold + s.h - H * 0.15 : s.leave + H * 0.5
      }
    })
    stations[0].land = -1
    // Stops near the foot of the page still get their turn before it ends.
    for (let i = n - 1, last = end - 2; i > 0; i--) last = (stations[i].land = Math.min(stations[i].land, last)) - H * 0.6
    for (let i = 0; i < n - 1; i++) {
      const a = stations[i], b = stations[i + 1]
      a.leave = Math.max(a.land + H * 0.05, Math.min(a.leave, b.land - H * 0.5))
      const all = Math.max(H * 0.3, b.land - a.leave)
      b.land = a.leave + all
      // Every block needs a stretch of scrolling to get across.
      const least = Math.min(H * 0.22, all * 0.3)
      const landed = b.land - (b.flat ? SETTLE * Math.max(0, b.land - b.start) : 0)
      const first = clamp(b.start, a.leave + least, landed - H * 0.05)
      const off = clamp(a.leave + (a.flat ? SETTLE * (a.gone - a.leave) : 0), a.leave, first - least)
      const last = clamp(a.gone, off, landed - least)
      a.span = { up: (off - a.leave) / all, go: Math.max(1, last - off) / all, come: Math.max(1, landed - first) / all, down: (b.land - landed) / all }
    }
    wake()
  }
  const rail = (el: Element, scroll: number): Rail | undefined => {
    const stuck = el.closest("[data-stage-sticky]")
    if (!stuck || getComputedStyle(stuck).position !== "sticky") return
    const track = stuck.parentElement!.getBoundingClientRect(), r = stuck.getBoundingClientRect()
    return { el: stuck, top: track.top + scroll, hold: Math.max(0, track.height - r.height), at: r.top - track.top }
  }
  // The channel the thread runs through, every BIN pixels down the page: the
  // widest space beside the words and cards there. It narrows and bends but
  // never closes, so the thread is never cut.
  const channel = (scroll: number) => {
    const bins = Math.ceil((end + H) / BIN) + 2
    const taken: [number, number][][] = Array.from({ length: bins }, () => [])
    for (const el of document.querySelectorAll("[data-stage-clear]")) {
      // The text's own extent, which can be narrower than its box.
      text.selectNodeContents(el)
      const r = text.getBoundingClientRect()
      if (!r.height) continue
      // Held text is beside the thread all along its way.
      const on = rail(el, scroll), top = r.top + scroll - (on?.at ?? 0), bottom = top + r.height + (on?.hold ?? 0)
      // Taller than it is, so that easing the bends doesn't cut its corners.
      for (let i = Math.max(0, Math.floor((top - H * 0.16) / BIN)); i < Math.min(bins, (bottom + H * 0.16) / BIN); i++) taken[i].push([r.left - 20, r.right + 20])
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
    const l = ease(L), r = ease(R)
    store.lane = new Float32Array(bins * 2)
    for (let i = 0; i < bins; i++) { store.lane[i * 2] = l[i]; store.lane[i * 2 + 1] = r[i] }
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

  const pointer = { x: -1e4, y: -1e4, on: false }
  const lean = { x: 0, y: 0 }
  let push = 0, until = 0
  /** Keeps drawing until the blocks have settled. */
  const stir = () => { until = performance.now() + 900; wake() }
  const point = (e: PointerEvent) => {
    if (e.pointerType === "touch") return
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.on = true
    const near = stations[Math.round(place)]
    if (near && !near.flat && near.y - scrollY < H && near.y + near.h > scrollY) stir()
  }
  const leave = () => { pointer.on = false; pointer.x = pointer.y = -1e4; stir() }

  // Frames --------------------------------------------------------------------

  let stopped = false, place = -1, pace = 0, last = 0, running = false, slow = 0, drawn = 0, script = 0, at = NaN, fixed = false
  /** The first solid's entrance, 0 to 1, and the last frame drawn. */
  let opening = 0, before: Frame | undefined
  /** The blocks are going into the control: the entrance, backwards. */
  let closing = false

  const side = (s: Station, top: number): Side => {
    // Shapes are measured in widths of a square, or of the picture.
    const size = s.flat ? s.w : Math.min(s.w, s.h * s.aspect)
    return {
      x: s.x + s.w / 2 - W / 2, y: H / 2 - (s.y - top + s.h / 2), wide: size, tall: s.flat ? s.h : size,
      turn: s.flat ? FLAT : times(euler(lean.x, lean.y, 0), s.rest),
      slot: slot(s), before: slot(s) + 1, morph: s.morph, flat: s.flat, odd: s.odd,
      grow: s === stations[0] && !store.carried ? opening : 1, strands: s.strands,
    }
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
    // A spring without bounce: it starts and stops gently, so the steps of a
    // mouse wheel run together.
    const e = Math.exp(-15 * dt), gap = place - goal, k = (pace + 15 * gap) * dt
    pace = (pace - 15 * k) * e
    place = goal + (gap + k) * e
    if (Math.abs(goal - place) < 0.0006 && Math.abs(pace) < 0.02) { place = goal; pace = 0 }

    const i0 = clamp(Math.floor(place), 0, stations.length - 1)
    const a = stations[i0], b = stations[Math.min(i0 + 1, stations.length - 1)]
    const t = clamp(place - i0)
    for (const near of [a, b, stations[i0 - 1], stations[i0 + 2]]) if (near) load(near)
    // Read before writing, so the browser lays the page out once.
    for (const s of [a, b]) if (s.rail) { s.rail.at = s.rail.el.getBoundingClientRect().top + top - s.rail.top; s.y = s.first + s.rail.at }
    stations.forEach((s, i) => { if (s.flat) show(s, i) })

    let moving = goal !== place || now < until
    if (closing) {
      opening = Math.max(0, opening - dt / 0.85); moving = true
      if (!opening) return stop()
    } else if (opening < 1 && a.shape) { opening = Math.min(1, opening + dt / 1.4); moving = true }
    for (const s of [a, b]) if (s.morph < 1) { s.morph = Math.min(1, s.morph + dt / 0.75); moving = true }

    // Nothing to draw when the blocks rest under a real picture, or off screen.
    const seen = (s: Station) => s.y - top < H * 1.15 && s.y + s.h - top > -H * 0.15
    const parked = a.flat && a.shown === 1 && !a.held && t < 0.001 && opening === 1
    const hidden = parked || !a.shape || (t > 0 && !b.shape) || (t === 0 && !seen(a))
    canvas.style.visibility = hidden ? "hidden" : "visible"
    if (!hidden) {
      const solid = (!a.flat && t < 1) || (!b.flat && t > 0)
      const wantX = pointer.on ? clamp((pointer.y - H / 2) / H, -0.5, 0.5) * 0.32 : 0
      const wantY = pointer.on ? clamp((pointer.x - W / 2) / W, -0.5, 0.5) * 0.45 : 0
      const ease = 1 - Math.exp(-dt * 5)
      lean.x += (wantX - lean.x) * ease; lean.y += (wantY - lean.y) * ease
      if (solid && Math.abs(wantX - lean.x) + Math.abs(wantY - lean.y) > 0.002) moving = true
      // It goes with the picture: along with the page, or still while that is held.
      const stuck = [a, b].some((s) => s.flat && s.rail && s.rail.at > 1 && s.rail.at < s.rail.hold - 1)
      const above = stuck ? top - (tall - H) / 2 : clamp(Math.round(top - (tall - H) / 2), 0, Math.max(0, Math.floor(page - tall)))
      const put = stuck ? (H - tall) / 2 : above
      if (stuck !== fixed) canvas.style.position = (fixed = stuck) ? "fixed" : "absolute"
      if (put !== at) canvas.style.transform = `translate3d(0,${at = put}px,0)`
      const size = Math.min(W, 1400)
      before = {
        W, H, top, far, t, dt, opening, carried: !!store.carried,
        hand: { x: pointer.x, y: pointer.y, reach: solid && pointer.on ? size * 0.13 : 0, push },
        thread: { radius: size * 0.026, pitch: Math.max(90, size * 0.17), bend: H * 0.62 },
        tall, shift: top + H / 2 - above - tall / 2, shade: 0.16,
        span: a.span, a: side(a, top), b: side(b, top),
      }
      engine.draw(before)
      push = 0
      drawn++
    }
    script = script * 0.9 + (performance.now() - began) * 0.1
    // A device that can't keep up gets fewer pixels, then no shadows, once
    // nothing is on show that would be seen to change.
    slow = !hidden && dt > 0.024 ? slow + 1 : Math.max(0, slow - 0.25)
    if (slow > 24 && (hidden || (cap > 1 && !moving))) {
      slow = 0
      if (cap > 1) {
        cap = Math.max(1, cap - 0.5); ratio = 0; measure()
        // A canvas is empty after a change of size, so it needs one more frame.
        moving = true
      } else engine.shadows = false
    }
    running = moving
    if (running) requestAnimationFrame(frame)
    report()
  }

  // From page to page ---------------------------------------------------------

  // The Karya Labs sites share an origin. The blocks' places are kept for the
  // next page of theirs, whose first solid is built from them.
  const places = (f: Frame) => {
    const now = new Float32Array(COUNT * POSE)
    store.lift.fill(0)
    pose({ ...f, dt: 0 }, store, now)
    return now
  }
  const carry = () => {
    if (!before || closing) return
    const now = places(before), kept = new Int16Array(COUNT * POSE)
    for (let i = 0; i < kept.length; i++) kept[i] = clamp((now[i] + (i % POSE === 1 ? scrollY - before.top : 0)) * FINE[i % POSE], -32000, 32000)
    let bytes = ""
    for (const b of new Uint8Array(kept.buffer)) bytes += String.fromCharCode(b)
    try { sessionStorage.setItem(CARRY, JSON.stringify({ at: Date.now(), page: location.pathname, blocks: btoa(bytes) })) } catch { /* The next page opens as usual. */ }
  }

  function wake() {
    if (running || stopped) return
    running = true
    last = performance.now() - 16
    requestAnimationFrame(frame)
  }
  const report = () => document.dispatchEvent(new CustomEvent<Stats>("stage:frame", { detail: { engine: engine.name, blocks: COUNT, calls: engine.shadows ? 2 : 1, script, frames: drawn, asleep: !running } }))

  // Colours follow the theme: read the pictures again when it changes.
  const again = () => {
    for (const s of stations) if (s.loading) { s.loading = undefined; if (!wanted.has(s) || wanted.get(s) === s.el) load(s) }
  }
  const system = matchMedia("(prefers-color-scheme: dark)"), later = () => setTimeout(again, 60)
  const ends = new AbortController(), on = { signal: ends.signal, passive: true }
  addEventListener("scroll", wake, on)
  addEventListener("resize", measure, on)
  addEventListener("pagehide", carry, on)
  addEventListener("pointermove", point, on)
  document.documentElement.addEventListener("pointerleave", leave, on)
  document.addEventListener("stage:theme", again, on)
  system.addEventListener("change", later, on)
  const sizes = new ResizeObserver(measure)
  sizes.observe(document.body)
  /** Holding pictures makes the page longer: what is being read stays where it is. */
  const stay = (change: () => void) => {
    const root = document.documentElement, middle = innerHeight / 2
    const near = scrollY < 1 ? undefined : [...document.querySelectorAll<HTMLElement>("h1, h2, h3, p, [data-stage]")].find((el) => el.getBoundingClientRect().bottom > middle && el.offsetHeight)
    const was = near?.getBoundingClientRect().top
    // The browser would do the same in some cases, and then it happens twice.
    root.style.overflowAnchor = "none"
    change()
    if (near) scrollBy({ top: near.getBoundingClientRect().top - was!, behavior: "instant" })
    requestAnimationFrame(() => { root.style.overflowAnchor = "" })
  }
  const stop = (into?: Element) => {
    if (stopped) return
    if (into && before && !closing) {
      // The drawings are back at once, and the blocks lift off them.
      closing = true
      store.carried = packed(into)
      engine.places()
      for (const s of stations) s.el.classList.remove("built")
      canvas.style.zIndex = "100"
      leaving = () => { const now = places(before!); stop(); return now }
      return wake()
    }
    if (closing) leaving = undefined
    stopped = true
    ends.abort()
    sizes.disconnect()
    engine.drop()
    stay(() => {
      document.documentElement.classList.remove("staged")
      for (const el of held) { el.style.removeProperty("--stage-top"); el.parentElement!.style.removeProperty("--stage-hold") }
    })
    for (const s of stations) { s.el.classList.remove("built"); s.el.style.removeProperty("--shown") }
    canvas.remove()
  }
  stay(() => { document.documentElement.classList.add("staged"); measure() })
  return stop
}
