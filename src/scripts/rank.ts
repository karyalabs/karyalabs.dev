/** An icon's name, its Rust name and its search words; the finder's also have the shapes. */
export type Named = [name: string, rust: string, words: string, ...shapes: string[]]

/** The icons every word of the query is in, the best match first. */
export function rank<T extends Named>(icons: T[], query: string): T[] {
  const words = query.toLowerCase().trim().split(/[\s-]+/).filter(Boolean)
  if (!words.length) return icons
  const scored: [number, T][] = []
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
