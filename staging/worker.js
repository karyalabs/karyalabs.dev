// The staging copy of karyalabs.dev (README.md here): the hub, Matty and
// gpuicn from one Worker, on one workers.dev address. The hub's part is
// answered by the real ../worker.js.
import hub from "../worker.js"
import headers from "./headers.json"

const LIVE = "https://karyalabs.dev"
const DEMO = "https://demo.karyalabs.dev"

// Parts these builds don't include. The live site's answer is passed on where
// the page needs it from its own address, and linked to otherwise.
const FROM_LIVE = /^\/(gpuicn\/demo|matty\/badge|matty\/api\/(usage|downloads)$)/
const ON_LIVE = /^\/(matty\/(app|download)|gpuicn\/(app|downloads)|kata\/app)(\/|$)/

// A link to the live site, as the same place on staging. The demo host is
// /demo here; Matty's demo is a Worker of its own and stays live.
export function toStaging(href) {
  if (href === DEMO || href.startsWith(`${DEMO}/`)) {
    const path = href.slice(DEMO.length) || "/"
    return /^\/matty(\/|$)/.test(path) ? href : `/demo${path}`
  }
  if (href === LIVE || href.startsWith(`${LIVE}/`)) {
    const path = href.slice(LIVE.length) || "/"
    return ON_LIVE.test(path) ? href : path
  }
  return href
}

export default {
  async fetch(request, env, ctx) {
    const res = await answer(request, env, ctx)
    const out = new Response(res.body, res)
    // Not for search engines, and checked again each time: the next deploy
    // must show.
    out.headers.set("X-Robots-Tag", "noindex, nofollow")
    if (!FROM_LIVE.test(new URL(request.url).pathname)) out.headers.set("Cache-Control", "no-cache")
    const location = out.headers.get("Location")
    if (location) out.headers.set("Location", toStaging(location))
    if (new URL(request.url).pathname === "/search.json") {
      const links = /"(https:\/\/(?:demo\.)?karyalabs\.dev[^"]*)"/g
      return new Response((await out.text()).replace(links, (_, href) => `"${toStaging(href)}"`), out)
    }
    if (!(out.headers.get("Content-Type") || "").includes("text/html")) return out
    return new HTMLRewriter()
      .on("a[href]", { element: (a) => { a.setAttribute("href", toStaging(a.getAttribute("href"))) } })
      .transform(out)
  },
}

async function answer(request, env, ctx) {
  const url = new URL(request.url)
  const { pathname, search } = url
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } })
  if (pathname === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n")
  if (ON_LIVE.test(pathname)) return Response.redirect(`${LIVE}${pathname}${search}`, 302)
  if (FROM_LIVE.test(pathname)) return fetch(`${LIVE}${pathname}${search}`, { method: request.method })

  const project = pathname.split("/")[1]
  if (Object.hasOwn(headers, project)) {
    let res = await env.ASSETS.fetch(request)
    if (res.status === 404) {
      const page = await env.ASSETS.fetch(new URL(`/${project}/404`, url))
      res = new Response(page.body, { status: 404, headers: page.headers })
    }
    const out = new Response(res.body, res)
    for (const [name, value] of Object.entries(headers[project])) out.headers.set(name, value)
    return out
  }

  const demo = pathname.match(/^\/demo(\/.*)?$/)
  return hub.fetch(new Request(demo ? `${DEMO}${demo[1] || "/"}${search}` : `${LIVE}${pathname}${search}`, request), env, ctx)
}
