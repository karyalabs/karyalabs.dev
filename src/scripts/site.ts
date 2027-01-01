import "./motion"
import { rank, type Named } from "./rank"

// On every page: copy buttons, the menu, the 404 address, the project tour
// and search. The CSP allows no inline scripts and no HTML from strings.
const $ = <T extends Element>(s: string, root: ParentNode = document) => root.querySelector<T>(s)
const $$ = <T extends Element>(s: string, root: ParentNode = document) => [...root.querySelectorAll<T>(s)]

// Copy buttons for install lines; hidden where the clipboard isn't available.
if (navigator.clipboard) {
  for (const b of $$<HTMLButtonElement>("[data-copy]")) {
    b.hidden = false
    b.addEventListener("click", () => {
      navigator.clipboard.writeText(b.dataset.copy!).then(() => {
        b.textContent = "Copied"
        setTimeout(() => (b.textContent = "Copy"), 1400)
      }, () => getSelection()?.selectAllChildren(b.previousElementSibling!)) // Ready to copy by hand.
    })
  }
}

// The 404 page shows the address that wasn't found.
const path = document.getElementById("path")
if (path) path.textContent = location.host + location.pathname

// The small-screen menu closes on Escape and on a click outside it.
const menu = $<HTMLDetailsElement>(".menu")
if (menu) {
  document.addEventListener("click", (e) => { if (!menu.contains(e.target as Node) || (e.target as Element).closest("a")) menu.open = false })
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { menu.open = false; menu.querySelector("summary")!.focus() } })
}

// The tour: tabs once this runs, a plain list of pictures before.
for (const tour of $$<HTMLElement>("[data-tour]")) {
  const tabs = $$<HTMLButtonElement>("[role=tab]", tour)
  const panels = tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")!)!)
  const show = (n: number, focus = false) => {
    tabs.forEach((t, i) => {
      t.setAttribute("aria-selected", String(i === n))
      t.tabIndex = i === n ? 0 : -1
      panels[i].hidden = i !== n
    })
    if (focus) tabs[n].focus()
  }
  tour.classList.add("on")
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(i))
    t.addEventListener("keydown", (e) => {
      const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key]
      if (to === undefined) return
      e.preventDefault()
      show((to + tabs.length) % tabs.length, true)
    })
  })
  show(0)
}

// Search: every project, page and release, and the icons by name.
type Item = { t: string; s: string; u: string; k: string; i?: string; w?: string }
const dialog = $<HTMLDialogElement>("[data-search]")
const input = dialog && $<HTMLInputElement>("input", dialog)
const list = dialog && $<HTMLUListElement>("ul", dialog)
const empty = dialog && $<HTMLParagraphElement>("[data-search-empty]", dialog)
if (dialog && input && list && empty) {
  let items: Item[] = []
  let icons: Named[] = []
  let loading: Promise<void> | undefined
  let partial = false
  let active = 0
  const get = (file: string) => fetch(file).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
  // Without the pages, each key asks again; without the icons, the next opening does.
  const load = () => (loading ??= Promise.all([
    items.length || get("/search.json").then((d) => { items = d }),
    icons.length || get("/icon-names.json").then((d) => { icons = d }).catch(() => { partial = true }),
  ]).then(render, () => { loading = undefined; empty.hidden = false; empty.textContent = "Search didn't load. Check your connection and type again." }))

  const score = (text: string, words: string, q: string) => {
    const t = text.toLowerCase()
    if (t === q) return 5
    if (t.startsWith(q)) return 4
    if (t.split(/[\s-]+/).some((w) => w.startsWith(q))) return 3
    return q.split(/\s+/).every((w) => t.includes(w) || words.includes(w)) ? 1 : 0
  }
  const found = (): Item[] => {
    const q = input.value.trim().toLowerCase()
    if (!q) return items.filter((i) => i.k === "Project" || i.k === "Go to")
    const pages = items.map((i) => [score(i.t, `${i.s} ${i.w ?? ""}`.toLowerCase(), q), i] as const)
      .filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 8).map(([, i]) => i)
    const pics = q.length < 2 ? [] : rank(icons, q).slice(0, 5)
      .map((i) => ({ t: i[0], s: `LucideIcon::${i[1]}`, u: `https://karyalabs.dev/gpui-icons/?q=${i[0]}`, k: "Icon" }))
    return [...pages, ...pics]
  }
  const mark = (n: number) => {
    const options = [...list.children] as HTMLElement[]
    if (!options.length) { input.removeAttribute("aria-activedescendant"); return }
    active = (n + options.length) % options.length
    options.forEach((o, i) => o.setAttribute("aria-selected", String(i === active)))
    input.setAttribute("aria-activedescendant", options[active].id)
    options[active].scrollIntoView({ block: "nearest" })
  }
  function render() {
    const results = found()
    list!.replaceChildren(...results.map((r, n) => {
      const li = document.createElement("li")
      li.role = "option"
      li.id = `search-${n}`
      const a = document.createElement("a")
      a.href = r.u
      a.tabIndex = -1
      if (r.i) {
        const img = document.createElement("img")
        img.src = r.i; img.width = 24; img.height = 24; img.alt = ""
        a.append(img)
      }
      for (const [cls, text] of [["t", r.t], ["s", r.s], ["k", r.k]]) {
        const span = document.createElement("span")
        span.className = cls
        span.textContent = text
        a.append(span)
      }
      li.append(a)
      li.addEventListener("pointermove", () => { if (active !== n) mark(n) })
      return li
    }))
    empty!.hidden = results.length > 0
    if (!results.length) empty!.textContent = `Nothing matches "${input!.value.trim()}".`
    mark(0)
  }
  const open = () => { input.value = ""; dialog.showModal(); input.focus(); if (items.length) render(); if (partial) { partial = false; loading = undefined } load() }
  for (const b of $$<HTMLButtonElement>("[data-search-open]")) {
    b.hidden = false
    b.addEventListener("click", open)
    b.addEventListener("pointerenter", load, { once: true })
  }
  if (/Mac|iPhone|iPad/.test(navigator.platform)) for (const k of $$("[data-mod]")) k.textContent = "⌘"
  document.addEventListener("keydown", (e) => {
    const typing = (e.target as Element).closest?.("input, textarea, select, [contenteditable]")
    if ((e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault()
      if (dialog.open) dialog.close()
      else open()
    }
  })
  input.addEventListener("input", () => { if (items.length) render(); load() })
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); mark(active + 1) }
    if (e.key === "ArrowUp") { e.preventDefault(); mark(active - 1) }
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); list.children[active]?.querySelector("a")?.click() }
  })
  // A click on the backdrop lands on the dialog itself.
  dialog.addEventListener("click", (e) => { if (e.target === dialog || (e.target as Element).closest("a")) dialog.close() })
}

export {}
