// The divider between the two themes follows the range input.
for (const box of document.querySelectorAll<HTMLElement>("[data-themes]")) {
  const input = box.querySelector<HTMLInputElement>("input")!
  const set = () => {
    box.style.setProperty("--x", `${input.value}%`)
    input.setAttribute("aria-valuetext", `${input.value}% light theme`)
  }
  input.addEventListener("input", set)
  set()
}

export {}
