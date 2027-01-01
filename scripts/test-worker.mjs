// Runs worker.js against dist/ with a stand-in for the ASSETS binding, and
// checks what each host and path answers. Run after `bun run build`.
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import worker from "../worker.js"

const dist = new URL("../dist/", import.meta.url).pathname
// Like Cloudflare's assets with html_handling "force-trailing-slash".
const ASSETS = {
  async fetch(input) {
    const url = new URL(input.url ?? input)
    // What Cloudflare answers for a copy that is still right.
    if (input.headers?.has("If-None-Match")) return new Response(null, { status: 304, headers: { "Cache-Control": "public, max-age=0, must-revalidate" } })
    let path = decodeURIComponent(url.pathname)
    const file = join(dist, path)
    if (existsSync(file) && statSync(file).isFile()) return new Response(readFileSync(file), { headers: path.endsWith(".json") ? { "Content-Type": "application/json" } : {} })
    if (existsSync(join(file, "index.html"))) {
      if (!path.endsWith("/")) return new Response(null, { status: 307, headers: { Location: `${path}/` } })
      return new Response(readFileSync(join(file, "index.html")), { headers: { "Content-Type": "text/html" } })
    }
    return new Response("not found", { status: 404 })
  },
}

const cases = [
  ["https://karyalabs.dev/sitemap.xml", 200, "<sitemapindex"],
  ["https://karyalabs.dev/sitemap.xml", 200, "<loc>https://karyalabs.dev/hub-sitemap.xml</loc>"],
  ["https://karyalabs.dev/sitemap.xml", 200, "<loc>https://karyalabs.dev/matty/sitemap.xml</loc>"],
  ["https://karyalabs.dev/sitemap.xml", 200, "<loc>https://karyalabs.dev/gpuicn/sitemap.xml</loc>"],
  ["https://karyalabs.dev/hub-sitemap.xml", 200, "<loc>https://karyalabs.dev/gpui-icons/</loc>"],
  ["https://demo.karyalabs.dev/robots.txt", 200, "Sitemap: https://demo.karyalabs.dev/sitemap.xml"],
  ["https://demo.karyalabs.dev/sitemap.xml", 200, "<loc>https://demo.karyalabs.dev/</loc>"],
  ["https://karyalabs.dev/kata/", 200, "Composable interaction primitives for Dart."],
  ["https://karyalabs.dev/kata/", 200, "https://demo.karyalabs.dev/kata/"],
  ["https://demo.karyalabs.dev/", 200, "Open the Kata demo"],
  ["https://demo.karyalabs.dev/kata/", 302, "https://karyalabs.dev/kata/app/"],
  ["https://karyalabs.dev/", 200, "Work, carried through to the end"],
  ["https://karyalabs.dev/gpui-icons/", 200, "The complete Lucide icon set for GPUI."],
  ["https://karyalabs.dev/gpui-icons", 307, "/gpui-icons/"],
  ["https://karyalabs.dev/nothing-here/", 404, "Nothing at this address"],
  ["https://karyalabs.dev/demo/", 301, "https://demo.karyalabs.dev/"],
  ["https://karyalabs.dev/feed.xml", 200, "<feed"],
  ["https://demo.karyalabs.dev/", 200, "Try it in your browser"],
  ["https://demo.karyalabs.dev/gpuicn/", 302, "https://karyalabs.dev/gpuicn/app/"],
  ["https://demo.karyalabs.dev/gpui-icons/", 302, "https://karyalabs.dev/gpui-icons/"],
  ["https://demo.karyalabs.dev/matty/", 302, "https://karyalabs.dev/matty/"],
  ["https://demo.karyalabs.dev/nothing-here/", 404, "Nothing at this address"],
  ["https://demo.karyalabs.dev/fonts/Geist-Regular.woff2", 200, ""],
  ["https://demo.karyalabs.dev/icons/gpuicn.webp", 200, ""],
  ["https://demo.karyalabs.dev/search.json", 200, "gpui-icons"],
  ["https://demo.karyalabs.dev/icons.json", 200, "house"],
  ["https://karyalabs.dev/bonsai/", 200, "Bonsai.dmg"],
  ["https://karyalabs.dev/gpui-icons/", 200, "data-finder"],
]

const shot = readFileSync(join(dist, "index.html"), "utf8").match(/\/shots\/v\/[^" ]+/)[0]
const YEAR = "max-age=31536000, immutable", RELAXED = "stale-while-revalidate"
// [address, header, what it holds; undefined when the header must be absent]
const headers = [
  ["https://karyalabs.dev/fonts/Geist-Regular-latin.woff2", "Cache-Control", YEAR],
  [`https://karyalabs.dev${shot}`, "Cache-Control", YEAR],
  [`https://demo.karyalabs.dev${shot}`, "Cache-Control", YEAR],
  ["https://karyalabs.dev/shots/v/gone.webp", "Cache-Control", undefined],
  // READMEs link to this one, and it changes in place.
  ["https://karyalabs.dev/shots/bonsai-light.webp", "Cache-Control", undefined],
  ["https://karyalabs.dev/icons/matty.svg", "Cache-Control", RELAXED],
  ["https://demo.karyalabs.dev/icon-names.json", "Cache-Control", RELAXED],
  ["https://karyalabs.dev/", "Cache-Control", undefined],
  ["https://karyalabs.dev/", "Speculation-Rules", '"/prefetch.json"'],
  ["https://demo.karyalabs.dev/", "Speculation-Rules", undefined],
  ["https://karyalabs.dev/prefetch.json", "Content-Type", "application/speculationrules+json"],
]

let failed = 0
for (const [url, name, expect] of headers) {
  const got = (await worker.fetch(new Request(url), { ASSETS })).headers.get(name)
  const ok = expect ? got?.includes(expect) : got === null
  if (!ok) failed++
  console.log(`${ok ? "ok  " : "FAIL"} ${url} ${name}: ${got}`)
}
for (const [url, status, expect] of cases) {
  const res = await worker.fetch(new Request(url), { ASSETS })
  const where = res.headers.get("Location") ?? ""
  const body = where ? "" : await res.text()
  const ok = res.status === status && (where.includes(expect) || body.includes(expect))
  // Every answer carries the security headers (worker.js SECURITY).
  const csp = res.headers.get("Content-Security-Policy") ?? ""
  const secure = csp.includes("script-src 'self';") && res.headers.has("Strict-Transport-Security")
  if (!ok || !secure) failed++
  console.log(`${ok && secure ? "ok  " : "FAIL"} ${url} -> ${res.status} ${where}${secure ? "" : " (security headers missing)"}`)
}
// A browser takes over the headers of a 304, so it needs the same ones.
for (const [path, expect] of [["/icons/matty.svg", RELAXED], [shot, YEAR], ["/", "must-revalidate"]]) {
  const res = await worker.fetch(new Request(`https://karyalabs.dev${path}`, { headers: { "If-None-Match": '"x"' } }), { ASSETS })
  const ok = res.status === 304 && res.headers.get("Cache-Control").includes(expect)
  if (!ok) failed++
  console.log(`${ok ? "ok  " : "FAIL"} ${path} unchanged -> ${res.status} ${res.headers.get("Cache-Control")}`)
}
if (failed) {
  console.error(`${failed} of ${cases.length + headers.length + 3} failed`)
  process.exit(1)
}
