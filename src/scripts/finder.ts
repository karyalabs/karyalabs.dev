// Finds a Lucide icon by name, alias or tag, and copies it.
type Icon = [name: string, rust: string, words: string, shapes: string]
const NS = "http://www.w3.org/2000/svg"
let all: Promise<Icon[]> | undefined
const load = (): Promise<Icon[]> => (all ??= fetch("/icons.json").then((r) => {
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}).catch((e) => { all = undefined; throw e }))

// The CSP forbids HTML from strings, so the shapes become elements here.
// They are Lucide's own: flat, self-closing, with double-quoted attributes.
function draw(shapes: string) {
  const svg = document.createElementNS(NS, "svg")
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("aria-hidden", "true")
  for (const [, tag, attrs] of shapes.matchAll(/<([a-z]+)\s([^>]*?)\/>/g)) {
    const el = document.createElementNS(NS, tag)
    for (const [, k, v] of attrs.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) el.setAttribute(k, v)
    svg.append(el)
  }
  return svg
}
const svgText = (shapes: string) => `<svg xmlns="${NS}" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`

function search(icons: Icon[], query: string) {
  const words = query.toLowerCase().trim().split(/[\s-]+/).filter(Boolean)
  if (!words.length) return icons
  const scored: [number, Icon][] = []
  for (const icon of icons) {
    const parts = icon[0].split("-")
    let total = 0
    for (const w of words) {
      const s = parts[0] === w ? 6 : parts.includes(w) ? 5 : parts.some((p) => p.startsWith(w)) ? 4 : icon[0].includes(w) ? 3
        : ` ${icon[2]} `.includes(` ${w} `) ? 2 : icon[2].includes(w) ? 1 : 0
      if (!s) { total = 0; break }
      total += s
    }
    if (total) scored.push([total - parts.length / 10, icon])
  }
  return scored.sort((a, b) => b[0] - a[0]).map(([, i]) => i)
}

for (const box of document.querySelectorAll<HTMLElement>("[data-finder]")) {
  const q = box.querySelector<HTMLInputElement>("[data-finder-q]")!
  const grid = box.querySelector<HTMLUListElement>("[data-finder-grid]")!
  const status = box.querySelector<HTMLElement>("[data-finder-status]")!
  const more = box.querySelector<HTMLButtonElement>("[data-finder-more]")!
  const full = box.classList.contains("full")
  const page = full ? 180 : 48
  const sample = [...grid.children]
  let results: Icon[] = []
  let run = 0

  const cell = ([name, rust, , shapes]: Icon) => {
    const li = document.createElement("li")
    const b = document.createElement("button")
    b.type = "button"
    b.dataset.name = name
    b.dataset.rust = rust
    b.title = name
    b.setAttribute("aria-label", `Copy ${name}`)
    const label = document.createElement("span")
    label.textContent = name
    b.append(draw(shapes), label)
    li.append(b)
    return li
  }
  const add = () => {
    const from = grid.children.length
    grid.append(...results.slice(from, from + page).map(cell))
    more.hidden = grid.children.length >= results.length
  }
  const update = async (everything = false) => {
    const mine = ++run
    const query = q.value.trim()
    if (!query && !everything) {
      grid.replaceChildren(...sample)
      more.hidden = false
      status.textContent = "Pick an icon to copy it."
      return
    }
    try {
      const icons = await load()
      if (mine !== run) return
      results = search(icons, query)
      grid.replaceChildren()
      add()
      if (query) enlarge(grid.querySelector("button"))
      status.textContent = results.length
        ? query ? `${results.length.toLocaleString("en")} ${results.length === 1 ? "match" : "matches"} for "${query}"` : `All ${results.length.toLocaleString("en")} icons, A to Z`
        : `Nothing matches "${query}". Try a broader word, such as "file" or "arrow".`
    } catch {
      if (mine === run) status.textContent = "The icons didn't load. Check your connection and type again."
    }
  }
  more.hidden = false
  more.addEventListener("click", () => {
    if (results.length && grid.children[0] !== sample[0]) add()
    else update(true)
  })
  q.addEventListener("input", () => update())
  q.addEventListener("focus", () => { load().catch(() => {}) }, { once: true })

  // The icon under the pointer or focus, large. On the stage it is built from
  // blocks; without the stage it is the same SVG.
  const view = box.querySelector<HTMLElement>("[data-finder-view]")!
  const large = view.querySelector<HTMLElement>(".solid")!
  let timer = 0
  let shown = "rocket"
  const enlarge = (b: HTMLElement | null) => {
    if (!b || b.dataset.name === shown) return
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      shown = b.dataset.name!
      const svg = b.querySelector("svg")!.cloneNode(true) as SVGSVGElement
      large.replaceChildren(svg)
      view.querySelector("[data-finder-name]")!.textContent = shown
      view.querySelector("[data-finder-rust]")!.textContent = `LucideIcon::${b.dataset.rust}`
      large.dispatchEvent(new CustomEvent("stage:shape", { detail: svg }))
    }, 90)
  }
  const near = (e: Event) => enlarge((e.target as Element).closest<HTMLElement>("button"))
  grid.addEventListener("pointerover", near)
  grid.addEventListener("focusin", near)
  grid.addEventListener("click", near)

  let reset = 0
  grid.addEventListener("click", async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button")
    if (!b) return
    const as = box.querySelector<HTMLInputElement>("[data-finder-as] input:checked")!.value
    const { name, rust } = b.dataset
    try {
      const text = as === "name" ? name! : as === "rust" ? `lucide(LucideIcon::${rust})`
        : svgText((await load()).find((i) => i[0] === name)![3])
      await navigator.clipboard.writeText(text)
      status.textContent = as === "svg" ? `Copied the ${name} SVG` : `Copied ${text}`
      grid.querySelector(".copied")?.classList.remove("copied")
      b.classList.add("copied")
      clearTimeout(reset)
      reset = window.setTimeout(() => b.classList.remove("copied"), 1400)
    } catch {
      status.textContent = `Couldn't copy. The Rust name is LucideIcon::${rust}`
    }
  })

  // karyalabs.dev/gpui-icons/?q=arrow opens with the search done.
  const asked = full && new URLSearchParams(location.search).get("q")
  if (asked) {
    q.value = asked
    update()
  }
}

export {}
