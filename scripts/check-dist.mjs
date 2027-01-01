// After `astro build`: every page the Worker relies on exists, no page
// loads anything from another host, and search engines are told what
// INDEXING.md says they are.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadProjects } from "../src/lib/registry.mjs";

const dist = new URL("../dist/", import.meta.url).pathname;
const need = ["index.html", "404.html", "demo/index.html", "demo/routes.json", "feed.xml", "sitemap.xml", "hub-sitemap.xml", "demo/sitemap.xml", "demo/robots.txt", "stage/1/stage.js", "prefetch.json", "icon-names.json"];
for (const p of loadProjects()) need.push(`${p.slug}/index.html`);
const missing = need.filter((f) => !existsSync(join(dist, f)));

const offsite = [];
const inline = [];
const broken = new Set();
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name.endsWith(".html")) {
      const html = readFileSync(path, "utf8");
      for (const m of html.matchAll(/<(?:script|link|img|source)\b[^>]*\b(?:src|href|srcset)="(https?:)?\/\/[^"]*"/g)) {
        if (!/rel="(?:canonical|alternate)"/.test(m[0])) offsite.push(`${path.slice(dist.length)}: ${m[0]}`);
      }
      // Every screenshot a page names, at every width.
      for (const [, src] of html.matchAll(/(\/shots\/[^\s",]+)/g)) if (!existsSync(join(dist, src))) broken.add(`${path.slice(dist.length)}: ${src}`);
      // The CSP in worker.js blocks inline scripts and event handlers.
      if (/<script(?![^>]*\bsrc=)[^>]*>|\son[a-z]+="/.test(html)) inline.push(path.slice(dist.length));
    }
  }
};
walk(dist);

if (missing.length || offsite.length || inline.length || broken.size) {
  for (const f of missing) console.error(`missing dist/${f}`);
  for (const f of offsite) console.error(`loads from another host: ${f}`);
  for (const f of broken) console.error(`names a file that isn't there: ${f}`);
  for (const f of inline) console.error(`inline script, which the CSP blocks: ${f}`);
  process.exit(1);
}
console.log(`check-dist: ${need.length} pages, nothing loaded from another host`);

for (const [route, card] of [["", "home"], ["demo/", "demos"], ["bonsai/", "bonsai"], ["gpui-icons/", "gpui-icons"]]) {
  const html = readFileSync(join(dist, route, "index.html"), "utf8");
  const image = `https://karyalabs.dev/social/${card}.png`;
  for (const key of ["og:image", "twitter:image"]) {
    if (!html.includes(`"${key}" content="${image}"`)) throw new Error(`Missing ${key} for /${route}`);
  }
  if (!existsSync(join(dist, "social", card + ".png"))) throw new Error(`Missing ${image}`);
}

// Indexing (INDEXING.md): only the 404 page asks to stay out of search
// engines, every other page names itself as canonical, and every address in
// a sitemap is such a page.
const head = (file) => readFileSync(join(dist, file), "utf8").split("</head>")[0];
// Any robots or googlebot meta tag, whatever the order of its attributes.
const robots = (file) => head(file).match(/<meta\b[^>]*\bname="(?:robots|googlebot)"[^>]*>/i)?.[0].match(/\bcontent="([^"]*)"/i)?.[1];
const canonical = (file) => head(file).match(/<link rel="canonical" href="([^"]*)"/)?.[1];
const NOINDEX = new Set(["404.html"]);
const pages = [];
const collect = (dir) => {
  for (const name of readdirSync(join(dist, dir))) {
    const rel = join(dir, name);
    if (statSync(join(dist, rel)).isDirectory()) collect(rel);
    else if (name.endsWith(".html")) pages.push(rel);
  }
};
collect("");
const address = (file) =>
  file.startsWith("demo/") ? `https://demo.karyalabs.dev/${file.slice(5).replace(/index\.html$/, "")}` : `https://karyalabs.dev/${file.replace(/index\.html$/, "")}`;
for (const file of pages) {
  if (NOINDEX.has(file)) {
    if (!/\bnoindex\b/.test(robots(file) ?? "")) throw new Error(`${file} must be noindex (INDEXING.md)`);
    if (canonical(file)) throw new Error(`${file} is noindex, so it must not name a canonical address`);
  } else {
    if (robots(file)) throw new Error(`${file} has a robots tag, "${robots(file)}"; if that is meant, list it in INDEXING.md and here`);
    if (canonical(file) !== address(file)) throw new Error(`${file}: canonical is ${canonical(file)}, expected ${address(file)}`);
  }
}
const indexable = new Set(pages.filter((f) => !NOINDEX.has(f)).map(address));
for (const map of ["hub-sitemap.xml", "demo/sitemap.xml"]) {
  for (const [, loc] of readFileSync(join(dist, map), "utf8").matchAll(/<loc>([^<]*)<\/loc>/g)) {
    if (!indexable.has(loc)) throw new Error(`${map} lists ${loc}, which is not an indexable page of this build`);
  }
}
console.log(`check-dist: ${pages.length} pages, ${NOINDEX.size} noindex on purpose, sitemaps list only indexable pages`);
