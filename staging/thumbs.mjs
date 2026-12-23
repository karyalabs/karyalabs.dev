// Fetches gpuicn's component stills from the live site into a checkout's
// web/public/thumbs, before its site is built. Making them needs the
// WebAssembly build, which staging skips. A still that is missing leaves a
// plain card, as on the live site.
//
//   node staging/thumbs.mjs <gpuicn checkout>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "smol-toml"

const root = process.argv[2]
const out = join(root, "web/public/thumbs")
mkdirSync(out, { recursive: true })
const names = Object.keys(parse(readFileSync(join(root, "registry.toml"), "utf8")).components)
  .flatMap((name) => ["light", "dark"].map((theme) => `${name.replaceAll("_", "-")}-${theme}.png`))

let saved = 0
await Promise.all(names.map(async (name) => {
  const res = await fetch(`https://karyalabs.dev/gpuicn/thumbs/${name}`).catch(() => null)
  if (!res?.ok || !res.headers.get("Content-Type")?.startsWith("image/")) return
  writeFileSync(join(out, name), Buffer.from(await res.arrayBuffer()))
  saved++
}))
console.log(`${saved} of ${names.length} stills`)
