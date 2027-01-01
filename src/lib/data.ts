// What the pages read: the registry plus the releases the prebuild fetched.
import { existsSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
// @ts-ignore: plain JS, shared with the build scripts
import { loadProjects } from "./registry.mjs"

export type Link = { label: string; href: string }
export type Release = { iconFacts?: { label: string; value: string }[]; tag: string; version: string; date: string; url: string; prerelease: boolean; summary: string; files: { name: string; size: number }[] }
/** One theme of a screenshot, at every width the prebuild made. */
export type Picture = { src: string; srcset: string }
export type Shot = { id: string; alt: string; title?: string; text?: string; width: number; height: number; light: Picture; dark?: Picture }
export type Project = {
  slug: string; name: string; repo: string; kind: "app" | "library"
  sitemap?: boolean
  status?: "experimental" | "beta" | "stable" | "archived"
  tagline: string; summary: string; about: string[]; icon: string; shots: Shot[]
  job?: string; headline?: string; field?: { bg: string; ink: string }; play?: "race" | "purge" | "themes" | "icons" | "list"
  numbers?: { items: { value: string; label: string }[]; note: string; href?: string }; faq: { q: string; a: string }[]
  install?: string; get?: Link; links: Link[]; facts: { label: string; value: string }[]
  language?: string; license?: string; platforms: string[]
  built_with: string[]; used_by: string[]
  social?: { image: string; width: number; height: number; alt: string }
  demo?: { note: string; requires?: string; redirect?: string }
  releases: Release[]; latest?: Release; download?: string
}

// From the repository root; Astro moves this module when it builds.
const root = pathToFileURL(`${process.cwd()}/`)
const releasesFile = new URL("src/generated/releases.json", root)
const shotsFile = new URL("src/generated/shots.json", root)
const made: Record<string, Omit<Shot, "id" | "alt">> = existsSync(shotsFile) ? JSON.parse(readFileSync(shotsFile, "utf8")) : {}
const releases: Record<string, Release[]> = existsSync(releasesFile)
  ? JSON.parse(readFileSync(releasesFile, "utf8"))
  : {}

const size = (bytes?: number) => (bytes ? `${Math.round(bytes / 1e6)} MB` : undefined)

export const projects: Project[] = (loadProjects() as Omit<Project, "releases" | "latest" | "download">[]).map((p) => {
  const list = releases[p.slug] ?? []
  // {tag} in the main action: the newest release, prereleases included.
  const get = p.get?.href.includes("{tag}")
    ? list[0]
      ? { ...p.get, href: p.get.href.replaceAll("{tag}", list[0].tag) }
      : { ...p.get, href: `https://github.com/${p.repo}/releases` }
    : p.get
  return {
    ...p,
    get,
    facts: [...p.facts, ...(list[0]?.iconFacts ?? [])],
    releases: list,
    latest: list[0],
    // Screenshots the prebuild could fetch.
    shots: p.shots.filter((shot) => made[`${p.slug}/${shot.id}`]).map((shot) => ({ ...shot, ...made[`${p.slug}/${shot.id}`] })),
    // The size of the file the main action downloads.
    download: size(list[0]?.files?.find((f) => get?.href.endsWith(`/${f.name}`))?.size),
  }
})

export const bySlug = (slug: string) => projects.find((p) => p.slug === slug)

export const allReleases = projects
  .flatMap((p) => p.releases.map((r) => ({ ...r, project: p })))
  .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** "2026-11-15" → "Nov 15, 2026" */
export const longDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`
/** "2026-11-15" → "Nov 15" */
export const shortDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`

/** Inline style for a project's colour field (.field in site.css). */
export const fieldStyle = (p: Project) => (p.field ? `--field:${p.field.bg};--on:${p.field.ink}` : undefined)

/** The ground a project's chapter starts from: the colour of the one before it. */
export const groundFrom = (p: Project, among = projects) => {
  const before = among[among.indexOf(p) - 1]
  return `--from:${!before ? "var(--paper)" : (before.field?.bg ?? (before.slug === "kata" ? "var(--well)" : "var(--ink)"))}`
}

/** The colours of the thread that knits a project's window. */
export const flight: Record<string, string> = {
  matty: "#ff4f7b,#3d1c7a,#2238c9,#ff4f7b",
  bonsai: "#1fa463,#a6db4a,#e2694a,#1fa463",
  gpuicn: "#f4efe6,#111114,#c95f2b,#f4efe6",
  "gpui-icons": "#e07a45,#3d5afe,#a6db4a,#ff4f7b",
  kata: "#8a8a90,#111114,#cfcfcb",
}
/** Sprinkled through anything built in plain ink. */
export const sparks = "#3d5afe,#ff4f7b,#1fa463,#e07a45"

export const kindLabel = (p: Project) =>
  [p.kind === "app" ? "App" : "Library", p.status && p.status[0].toUpperCase() + p.status.slice(1)].filter(Boolean).join(" · ")

export const DEMO_HOST = "https://demo.karyalabs.dev"
