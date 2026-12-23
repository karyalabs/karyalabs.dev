// Loads the stage (src/stage/) once the page is up and idle, for people who
// want motion on a device that can draw it, and runs the switch for it. The
// choice is shared with the Matty and gpuicn sites, which use the same file.

const KEY = "karya-motion"
const STAGE = "/stage/1/stage.js"
const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
const able = !matchMedia("(prefers-reduced-motion: reduce)").matches && ("gpu" in navigator || "WebGL2RenderingContext" in window) && !!document.querySelector("[data-stage]")
const wants = () => { try { return localStorage.getItem(KEY) !== "off" } catch { return true } }
/** Blocks on their way from another page of ours, which don't wait. */
const coming = () => { try { return !!sessionStorage.getItem("karya-blocks") } catch { return false } }
const buttons = document.querySelectorAll<HTMLButtonElement>("[data-motion]")
let running: { stop(): void } | undefined

const label = (on: boolean) => {
  for (const b of buttons) {
    b.hidden = false
    b.setAttribute("aria-pressed", String(on))
  }
}
const start = async () => {
  try {
    running = (await import(/* @vite-ignore */ STAGE) as typeof import("../stage/index")).start()
  } catch { /* The page is complete without it. */ }
  label(!!running)
}

if (able) {
  label(wants())
  if (wants() && !saver) {
    const soon = () => ("requestIdleCallback" in window ? requestIdleCallback(() => start(), { timeout: 1200 }) : setTimeout(start, 200))
    if (coming()) start()
    else if (document.readyState === "complete") soon()
    else addEventListener("load", soon, { once: true })
  }
  for (const b of buttons) b.addEventListener("click", () => {
    const on = !running
    try { localStorage.setItem(KEY, on ? "on" : "off") } catch {}
    if (on) start()
    else { running!.stop(); running = undefined; label(false) }
  })
}

// Anything that names a picture shows it on the stage while it has the
// pointer or focus: the list in the hero, the rows on the demo page.
for (const box of document.querySelectorAll<HTMLElement>("[data-show-in]")) {
  const stage = document.getElementById(box.dataset.showIn!)
  let timer = 0
  const show = (from: Element | null) => {
    clearTimeout(timer)
    timer = window.setTimeout(() => stage?.dispatchEvent(new CustomEvent("stage:shape", { detail: from })), from ? 70 : 260)
  }
  for (const item of box.querySelectorAll<HTMLElement>("[data-show]")) {
    const art = item.querySelector(".art")
    item.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") show(art) })
    item.addEventListener("focus", () => { if (item.matches(":focus-visible")) show(art) })
    item.addEventListener("blur", () => show(null))
  }
  box.addEventListener("pointerleave", () => show(null))
}
