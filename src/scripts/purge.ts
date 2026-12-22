// Purge from History on a made-up repository, and back again.
const still = matchMedia("(prefers-reduced-motion: reduce)")
for (const box of document.querySelectorAll<HTMLElement>("[data-purge]")) {
  const go = box.querySelector<HTMLButtonElement>("[data-purge-go]")!
  const status = box.querySelector<HTMLElement>("[data-purge-status]")!
  // Oldest first, the order Git rewrites them in.
  const commits = [...box.querySelectorAll<HTMLElement>("[data-commit]")].reverse()
  const wait = (ms: number) => new Promise((r) => setTimeout(r, still.matches ? 0 : ms))
  go.hidden = false
  go.addEventListener("click", async () => {
    if (box.dataset.state === "busy") return
    if (box.dataset.state === "clean") {
      for (const c of commits) {
        c.classList.remove("done", "rewritten")
        c.querySelector("[data-hash]")!.textContent = c.dataset.id!
      }
      box.dataset.state = "leaked"
      status.textContent = "Backup restored. .env is in 2 commits"
      go.textContent = "Purge .env from history"
      return
    }
    box.dataset.state = "busy"
    go.setAttribute("aria-disabled", "true")
    status.textContent = "Backing up every branch and tag"
    await wait(600)
    status.textContent = "Rewriting commits"
    for (const c of commits) {
      const changed = c.dataset.id !== c.dataset.next
      c.classList.add("done")
      c.classList.toggle("rewritten", changed)
      c.querySelector("[data-hash]")!.textContent = c.dataset.next!
      await wait(changed ? 260 : 90)
    }
    box.dataset.state = "clean"
    status.textContent = "Gone from every commit. 4 rewritten, 2 untouched"
    go.textContent = "Restore the backup"
    go.removeAttribute("aria-disabled")
  })
}

export {}
