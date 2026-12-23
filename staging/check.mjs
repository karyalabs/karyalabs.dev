// Asks a deployed staging copy for the pages people will open.
//
//   node staging/check.mjs https://karyalabs-staging.<account>.workers.dev
const base = process.argv[2].replace(/\/$/, "")
const cases = [
  ["/", 200, "Work, carried through to the end"],
  ["/matty/", 200, "data-stage"],
  ["/gpuicn/", 200, "data-stage"],
  ["/bonsai/", 200, "Bonsai"],
  ["/gpui-icons/", 200, "data-finder"],
  ["/kata/", 200, "Kata"],
  ["/demo/", 200, "Try it in your browser"],
  ["/stage/1/stage.js", 200, "karya-blocks"],
  ["/gpuicn/demo/", 200, "showcase-"],
  ["/matty/badge/product-hunt-light.svg", 200, "<svg"],
  ["/matty/privacy", 200, "Matty"],
  ["/nothing-here/", 404, "Nothing at this address"],
  ["/matty/app/", 302, "https://karyalabs.dev/matty/app/"],
]

const ask = async ([path, status, expect]) => {
  const res = await fetch(base + path, { redirect: "manual" })
  const text = res.headers.get("Location") ?? await res.text()
  const ok = res.status === status && text.includes(expect) && res.headers.get("X-Robots-Tag")?.includes("noindex")
  return { ok, line: `${path} -> ${res.status}` }
}

// A first deploy takes a while to answer everywhere.
for (let attempt = 1; ; attempt++) {
  const results = await Promise.all(cases.map((c) => ask(c).catch((e) => ({ ok: false, line: `${c[0]} -> ${e.message}` }))))
  const failed = results.filter((r) => !r.ok)
  if (!failed.length || attempt === 8) {
    for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.line}`)
    process.exit(failed.length ? 1 : 0)
  }
  await new Promise((done) => setTimeout(done, 5000))
}
