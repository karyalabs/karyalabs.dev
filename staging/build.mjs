// Puts the three built sites in staging/dist, as karyalabs.dev serves them:
// the hub at the root, Matty in matty/ and gpuicn in gpuicn/.
//
//   node staging/build.mjs <matty checkout> <gpuicn checkout>
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const [matty, gpuicn] = process.argv.slice(2)
if (!matty || !gpuicn) throw new Error("usage: node staging/build.mjs <matty checkout> <gpuicn checkout>")

const here = new URL(".", import.meta.url).pathname
const dist = join(here, "dist")
const sites = {
  "": join(here, "../dist"),
  matty: join(matty, "site/dist/matty"),
  gpuicn: join(gpuicn, "web/dist/gpuicn"),
}
for (const dir of Object.values(sites)) {
  if (!existsSync(join(dir, "index.html"))) throw new Error(`${dir} is not built`)
}

rmSync(dist, { recursive: true, force: true })
for (const [name, dir] of Object.entries(sites)) {
  // The hub has a fallback page for each project; the project's own site
  // replaces it. gpuicn's live previews come from the live site (worker.js).
  if (name) rmSync(join(dist, name), { recursive: true, force: true })
  cpSync(dir, join(dist, name), { recursive: true, filter: (from) => from !== join(sites.gpuicn, "demo") })
}

// The Worker answers every request, so Cloudflare applies no _headers file.
// It sets the ones each project gives all its pages.
const everyPage = (file) => {
  const headers = {}
  let on = false
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (/^\S/.test(line) && !line.startsWith("#")) on = line.trim() === "/*"
    const pair = on && line.match(/^\s+([\w-]+):\s*(.+)$/)
    if (pair) headers[pair[1]] = pair[2]
  }
  if (!Object.keys(headers).length) throw new Error(`${file} has no headers for /*`)
  return headers
}
writeFileSync(join(here, "headers.json"), JSON.stringify({
  matty: everyPage(join(matty, "site/dist/_headers")),
  gpuicn: everyPage(join(gpuicn, "web/dist/_headers")),
}, null, 2))
console.log("staging/dist: hub, matty, gpuicn")
