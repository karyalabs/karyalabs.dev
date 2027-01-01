// Reads projects.toml and checks it. Shared by the prebuild script and the
// Astro pages, so a mistake in the registry fails the build with a message
// that names the project and the field.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parse } from "smol-toml";

// Run from the repository root (npm scripts do). Not import.meta.url: Astro
// bundles this file into dist/ when it builds the pages.
const ROOT = pathToFileURL(`${process.cwd()}/`);

// Paths the hub serves itself; a project can't take them as its slug.
export const RESERVED = new Set([
  "about", "api", "assets", "brand", "demo", "feed.xml", "fonts", "icons",
  "shots", "social", "stage", "search.json", "icons.json", "icon-names.json", "sitemap.xml", "robots.txt", "favicon.ico", "favicon.svg", "404",
]);
const KINDS = new Set(["app", "library"]);
export const PLAYS = new Set(["race", "purge", "themes", "icons", "list"]);
/** A file in a public Karya Labs repository: "owner/repo@ref:path". */
export const SOURCE = /^(karyalabs\/[\w.-]+)@([\w.-]+):([\w./-]+\.(?:png|webp|jpg))$/;
const STATUSES = new Set(["experimental", "beta", "stable", "archived"]);

export function loadProjects() {
  const data = parse(readFileSync(new URL("projects.toml", ROOT), "utf8"));
  const list = data.project ?? [];
  const errors = [];
  const seen = new Set();
  const need = (p, key) => {
    if (typeof p[key] !== "string" || !p[key].trim()) errors.push(`${p.slug ?? "?"}: "${key}" is required`);
  };
  for (const p of list) {
    for (const key of ["slug", "name", "repo", "kind", "tagline", "summary", "icon"]) need(p, key);
    if (typeof p.slug === "string") {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(p.slug)) errors.push(`${p.slug}: slug must be lowercase letters, digits and hyphens`);
      if (RESERVED.has(p.slug) || p.slug.startsWith("_")) errors.push(`${p.slug}: slug is reserved for the hub`);
      if (seen.has(p.slug)) errors.push(`${p.slug}: slug is used twice`);
      seen.add(p.slug);
    }
    if (p.repo && !/^[\w.-]+\/[\w.-]+$/.test(p.repo)) errors.push(`${p.slug}: repo must be owner/name`);
    if (p.kind && !KINDS.has(p.kind)) errors.push(`${p.slug}: kind must be app or library`);
    if (p.status && !STATUSES.has(p.status)) errors.push(`${p.slug}: status must be one of ${[...STATUSES].join(", ")}`);
    if (p.sitemap !== undefined && typeof p.sitemap !== "boolean") errors.push(`${p.slug}: sitemap must be a boolean`);
    if (p.social) {
      const { image, width, height, alt } = p.social;
      if (!/^\/[a-z0-9_/-]+\.png(?:\?v=[a-z0-9]+)?$/i.test(image) || image.startsWith("//")) {
        errors.push(`${p.slug}: social.image must be a local PNG path`);
      }
      if (![width, height].every((n) => Number.isInteger(n) && n > 0) || !alt?.trim()) {
        errors.push(`${p.slug}: social needs positive dimensions and alt text`);
      }
    }
    if (p.play && !PLAYS.has(p.play)) errors.push(`${p.slug}: play must be one of ${[...PLAYS].join(", ")}`);
    if (p.field && ![p.field.bg, p.field.ink].every((c) => /^#[0-9a-f]{6}$/i.test(c ?? ""))) errors.push(`${p.slug}: field needs bg and ink as #rrggbb`);
    const shotIds = new Set();
    for (const s of p.shots ?? []) {
      if (!/^[a-z0-9-]+$/.test(s.id ?? "") || shotIds.has(s.id)) errors.push(`${p.slug}: every shot needs its own id`);
      shotIds.add(s.id);
      if (!SOURCE.test(s.light ?? "") || (s.dark && !SOURCE.test(s.dark))) errors.push(`${p.slug}: shot ${s.id} needs light (and dark) as owner/repo@ref:path`);
      if (!s.alt?.trim()) errors.push(`${p.slug}: shot ${s.id} needs alt text`);
      if (s.crop && (s.crop.length !== 4 || !s.crop.every((n) => Number.isInteger(n) && n >= 0))) errors.push(`${p.slug}: shot ${s.id} crop must be [left, top, width, height]`);
    }
    if (p.numbers && (!p.numbers.items?.length || !p.numbers.note)) errors.push(`${p.slug}: numbers need items and a note on how they were measured`);
    for (const f of p.faq ?? []) if (!f.q || !f.a) errors.push(`${p.slug}: every faq needs q and a`);
    if (p.demo && typeof p.demo.note !== "string") errors.push(`${p.slug}: demo needs a note`);
    if (p.demo?.redirect && !p.demo.redirect.startsWith("https://")) errors.push(`${p.slug}: demo.redirect must be an https URL`);
  }
  for (const p of list) {
    for (const dep of p.built_with ?? []) {
      if (!seen.has(dep)) errors.push(`${p.slug}: built_with names "${dep}", which is not in the registry`);
    }
  }
  if (errors.length) throw new Error(`projects.toml:\n  ${errors.join("\n  ")}`);
  return list.map((p) => ({
    built_with: [], links: [], facts: [], about: [], platforms: [], shots: [], faq: [],
    ...p,
    used_by: list.filter((q) => (q.built_with ?? []).includes(p.slug)).map((q) => q.slug),
  }));
}
