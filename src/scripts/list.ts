// A sketch of Kata's multi-select controller, in plain TypeScript. The real
// one is Dart, and runs at karyalabs.dev/kata/app/.
for (const box of document.querySelectorAll<HTMLElement>("[data-list]")) {
  const list = box.querySelector<HTMLElement>("[data-rows]")!
  const rows = [...list.querySelectorAll<HTMLElement>("[data-id]")]
  const open = rows.filter((r) => r.getAttribute("aria-disabled") !== "true")
  const agent = box.querySelector<HTMLButtonElement>("[data-agent]")!
  const out = (k: string) => box.querySelector<HTMLElement>(`[data-out="${k}"]`)!
  const name = (r?: HTMLElement) => r?.querySelector("span")!.textContent ?? "none"
  let selected = new Set<HTMLElement>()
  let active: HTMLElement | undefined
  let anchor: HTMLElement | undefined
  let rev = 0
  let queued: number | undefined

  const draw = () => {
    for (const r of rows) {
      r.setAttribute("aria-selected", String(selected.has(r)))
      r.classList.toggle("active", r === active)
    }
    if (active) list.setAttribute("aria-activedescendant", active.id)
    out("selected").textContent = open.filter((r) => selected.has(r)).map(name).join(", ") || "none"
    out("active").textContent = name(active)
    out("anchor").textContent = name(anchor)
    out("rev").textContent = String(rev)
  }
  const same = (a: Set<HTMLElement>, b: Set<HTMLElement>) => a.size === b.size && [...a].every((x) => b.has(x))
  const select = (next: Set<HTMLElement>) => {
    if (!same(next, selected)) rev++
    selected = next
  }
  const toggle = (r: HTMLElement) => {
    const next = new Set(selected)
    if (!next.delete(r)) next.add(r)
    anchor = r
    select(next)
  }
  const range = (to: HTMLElement) => {
    anchor ??= active ?? to
    const [a, b] = [open.indexOf(anchor), open.indexOf(to)].sort((x, y) => x - y)
    select(new Set(open.slice(a, b + 1)))
  }

  list.addEventListener("pointerdown", (e) => { if (e.shiftKey) e.preventDefault() })
  list.addEventListener("click", (e) => {
    const r = (e.target as Element).closest<HTMLElement>("[data-id]")
    list.focus({ preventScroll: true })
    if (!r || !open.includes(r)) return
    if (e.shiftKey) range(r)
    else toggle(r)
    active = r
    draw()
  })
  list.addEventListener("focus", () => { active ??= open[0]; draw() })
  list.addEventListener("keydown", (e) => {
    const at = active ? open.indexOf(active) : -1
    const to = { ArrowDown: Math.min(at + 1, open.length - 1), ArrowUp: Math.max(at - 1, 0), Home: 0, End: open.length - 1 }[e.key]
    if (to !== undefined) {
      if (e.shiftKey) range(open[to])
      active = open[to]
    } else if (e.key === " " && active) toggle(active)
    else if (e.key.toLowerCase() === "a" && (e.metaKey || e.ctrlKey)) select(new Set(open))
    else return
    e.preventDefault()
    draw()
  })

  agent.addEventListener("click", () => {
    if (queued === undefined) {
      queued = rev
      agent.textContent = "Apply: select Orbit"
      out("note").textContent = `Queued against revision ${rev}. Change the selection before you apply it, or don't.`
      return
    }
    if (queued !== rev) out("note").textContent = `Rejected. The request was made at revision ${queued} and the list is now at ${rev}. Your selection stands.`
    else {
      select(new Set([...selected, open[1]]))
      out("note").textContent = "Applied. Nothing had changed since the request, so Orbit joined the selection."
      draw()
    }
    queued = undefined
    agent.textContent = "Queue an agent request"
  })
  draw()
}

export {}
