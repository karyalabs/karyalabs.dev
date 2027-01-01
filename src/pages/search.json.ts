// What site search looks through; src/scripts/site.ts fetches it when the
// search opens. Icons come from /icon-names.json.
import { projects, allReleases, longDate, DEMO_HOST } from "../lib/data"

const HOME = "https://karyalabs.dev"
export function GET() {
  const items = [
    ...projects.map((p) => ({ t: p.name, s: p.tagline, u: `${HOME}/${p.slug}/`, k: "Project", i: `/icons/${p.icon}`, w: `${p.summary} ${p.platforms.join(" ")}` })),
    { t: "Get Matty", s: "Downloads for macOS, Windows and Linux", u: `${HOME}/matty/#download`, k: "Go to", w: "install dmg msi deb rpm appimage homebrew" },
    { t: "Matty user guide", s: "Channels, threads, search, notifications", u: `${HOME}/matty/guide/`, k: "Go to", w: "help docs" },
    { t: "Matty keyboard shortcuts", s: "Every shortcut in Matty", u: `${HOME}/matty/guide/keyboard/`, k: "Guide", w: "keys help" },
    { t: "Matty on the web", s: "Set up the browser version", u: `${HOME}/matty/guide/web/`, k: "Guide", w: "admin cors server" },
    { t: "gpuicn components", s: "Every component, with a live preview", u: `${HOME}/gpuicn/components/`, k: "Go to", w: "button dialog sidebar catalog" },
    { t: "Install gpuicn", s: "Create an app and add a component", u: `${HOME}/gpuicn/installation/`, k: "Guide", w: "cli cargo setup rust" },
    { t: "Theme gpuicn", s: "Base color, accent and radius", u: `${HOME}/gpuicn/theming/`, k: "Guide", w: "shadcn css dark" },
    // Each project's main action, unless an entry above goes there.
    ...projects.filter((p) => p.get && !["matty", "gpuicn"].includes(p.slug)).map((p) => ({ t: `${p.name}: ${p.get!.label}`, s: [p.latest && `v${p.latest.version}`, p.download, p.platforms.join(", ")].filter(Boolean).join(", ") || p.tagline, u: p.get!.href, k: p.kind === "app" ? "Download" : "Guide", w: p.kind === "app" ? "install get dmg" : "install start use docs" })),
    ...projects.filter((p) => p.demo).map((p) => ({ t: `${p.name} demo`, s: p.demo!.note, u: `${DEMO_HOST}/${p.slug}/`, k: "Demo", w: "try browser web" })),
    { t: "Demos", s: "Try the projects in your browser", u: `${DEMO_HOST}/`, k: "Go to" },
    { t: "Release feed", s: "Every release, as Atom", u: `${HOME}/feed.xml`, k: "Go to", w: "rss subscribe updates" },
    ...allReleases.slice(0, 20).map((r) => ({ t: `${r.project.name} ${r.version}`, s: r.summary || `Released ${longDate(r.date)}`, u: r.url, k: "Release" })),
  ]
  return new Response(JSON.stringify(items), { headers: { "Content-Type": "application/json" } })
}
