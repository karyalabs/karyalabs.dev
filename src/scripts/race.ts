// Replays each measured time at its real length, or ten times slower.
const still = matchMedia("(prefers-reduced-motion: reduce)")
for (const race of document.querySelectorAll<HTMLElement>("[data-race]")) {
  const bars = [...race.querySelectorAll<HTMLElement>("[data-ms]")]
  const labels = bars.map((b) => b.closest(".lane")!.querySelector<HTMLElement>("[data-ms-label]")!)
  let frame = 0
  const run = (slow: number) => {
    cancelAnimationFrame(frame)
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.max(0, (now - start) / slow)
      let running = false
      bars.forEach((bar, i) => {
        const ms = Number(bar.dataset.ms)
        bar.style.transform = `scaleX(${Math.min(1, t / ms)})`
        labels[i].textContent = String(Math.round(Math.min(t, ms)))
        if (t < ms) running = true
      })
      if (running) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }
  race.querySelector<HTMLElement>("[data-race-go]")!.hidden = false
  for (const b of race.querySelectorAll<HTMLButtonElement>("[data-slow]")) b.addEventListener("click", () => run(Number(b.dataset.slow)))
  const seen = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return
    seen.disconnect()
    if (!still.matches) run(1)
  }, { threshold: 0.8 })
  seen.observe(race)
}

export {}
