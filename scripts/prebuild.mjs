// Fetches what the pages need from outside the repository, before
// `astro build`: each project's latest GitHub releases (src/generated/
// releases.json), its screenshots (public/shots/, with smaller copies for
// phones and narrow columns) and gpui-icons' SVGs (public/icons.json,
// and public/icon-names.json without the shapes).
// The pages never call GitHub, so visitors make no third-party requests.
//
//   node scripts/prebuild.mjs                       fetch everything
//   node scripts/prebuild.mjs --releases file.json  saved API answers,
//                                                   { "<slug>": [release, ...] }
//   node scripts/prebuild.mjs --repos ..            read screenshots and icons
//                                                   from local clones, at
//                                                   whatever they have checked out
//
// GITHUB_TOKEN raises the API limit. In CI (CI=true) a failed fetch fails
// the build; locally it warns and the pages leave versions out.
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { loadProjects, SOURCE } from "../src/lib/registry.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const strict = process.env.CI === "true";
const repos = opt("--repos");
const root = new URL("../", import.meta.url);
const projects = loadProjects();

function fail(message) {
  if (strict) throw new Error(message);
  console.warn(`warning: ${message}`);
}

// The first sentence of a release body's first paragraph, as plain text.
export function summarize(body = "") {
  const lines = body.replace(/\r/g, "").split("\n");
  const para = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) { if (para.length) break; continue; }
    if (/^#/.test(t)) { if (para.length) break; continue; }
    if (/^[-*] |^\*\*Full Changelog/.test(t)) { if (para.length) break; continue; }
    para.push(t);
  }
  let text = para.join(" ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .trim();
  const end = text.search(/[.!?](\s|$)/);
  if (end >= 0) text = text.slice(0, end + 1);
  if (text.length > 180) text = text.slice(0, 177).replace(/\s+\S*$/, "") + "…";
  return text;
}

const shape = (list) => list
  .filter((r) => !r.draft && r.published_at)
  .map((r) => ({
    tag: r.tag_name,
    version: r.tag_name.replace(/^v/, ""),
    date: r.published_at.slice(0, 10),
    url: r.html_url,
    prerelease: r.prerelease,
    summary: summarize(r.body ?? ""),
    files: (r.assets ?? []).map((a) => ({ name: a.name, size: a.size })),
  }));

async function fetchReleases() {
  const saved = opt("--releases");
  if (saved) {
    const raw = JSON.parse(readFileSync(saved, "utf8"));
    return Object.fromEntries(projects.map((p) => [p.slug, shape(raw[p.slug] ?? [])]));
  }
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "karyalabs-hub-build" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const out = {};
  for (const p of projects) {
    try {
      const res = await fetch(`https://api.github.com/repos/${p.repo}/releases?per_page=100`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      out[p.slug] = shape(await res.json());
    } catch (e) {
      fail(`releases for ${p.repo}: ${e.message}`);
      out[p.slug] = [];
    }
  }
  return out;
}

const WIDTHS = [480, 720, 960, 1440];

async function source(spec) {
  const [, repo, ref, path] = spec.match(SOURCE);
  if (repos) return readFileSync(join(repos, repo.split("/")[1], path));
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/${ref}/${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Writes public/shots/v/<slug>-<id>-<theme>-<width>.<hash>.webp, which browsers
// may keep for good (worker.js), and returns src/generated/shots.json. A
// project's first screenshot is also at /shots/<slug>-<theme>.webp, because
// READMEs link to it there.
async function fetchShots() {
  const dir = new URL("public/shots/", root);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(new URL("v/", dir), { recursive: true });
  const out = {};
  await Promise.all(projects.flatMap((p) => p.shots.map(async (shot, i) => {
    const themes = shot.dark ? ["light", "dark"] : ["light"];
    try {
      const sizes = await Promise.all(themes.map(async (theme) => {
        let image = sharp(await source(shot[theme]));
        if (shot.crop) {
          const [left, top, width, height] = shot.crop;
          image = sharp(await image.extract({ left, top, width, height }).png().toBuffer());
        }
        const { width, height } = await image.metadata();
        const full = Math.min(width, 2000);
        const widths = [...WIDTHS.filter((w) => w < full), full];
        const files = await Promise.all(widths.map(async (w) => {
          const data = await image.clone().resize(w).webp({ quality: 82 }).toBuffer();
          const name = `v/${p.slug}-${shot.id}-${theme}-${w}.${createHash("sha256").update(data).digest("hex").slice(0, 10)}.webp`;
          writeFileSync(new URL(name, dir), data);
          if (i === 0 && w === full) writeFileSync(new URL(`${p.slug}-${theme}.webp`, dir), data);
          return `/shots/${name}`;
        }));
        return {
          width: full, height: Math.round(height * full / width),
          src: files.at(-1), srcset: files.map((f, n) => `${f} ${widths[n]}w`).join(", "),
        };
      }));
      const [{ width, height }] = sizes;
      out[`${p.slug}/${shot.id}`] = { width, height, ...Object.fromEntries(themes.map((t, n) => [t, { src: sizes[n].src, srcset: sizes[n].srcset }])) };
    } catch (e) {
      fail(`screenshot ${p.slug}/${shot.id}: ${e.message}`);
    }
  })));
  return out;
}

// Every icon's name, search words and shapes, for the finder on the
// gpui-icons page and in site search. From the release the page shows.
async function fetchIcons(tag) {
  let from = repos && join(repos, "gpui-icons");
  let temp;
  try {
    if (!from) {
      if (!tag) throw new Error("no release");
      temp = mkdtempSync(join(tmpdir(), "gpui-icons-"));
      const res = await fetch(`https://codeload.github.com/karyalabs/gpui-icons/tar.gz/refs/tags/${encodeURIComponent(tag)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      execFileSync("tar", ["-xz", "--strip-components=1", "-C", temp], { input: Buffer.from(await res.arrayBuffer()) });
      from = temp;
    }
    const { icons } = JSON.parse(readFileSync(join(from, "RELEASE-MANIFEST.json"), "utf8"));
    const have = new Set(readdirSync(join(from, "assets/lucide")));
    const list = icons.map((icon) => {
      const file = `${icon.canonical_name}.svg`;
      if (!have.has(file)) throw new Error(`${file} is missing`);
      const shapes = readFileSync(join(from, "assets/lucide", file), "utf8")
        .replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/\s*\n\s*/g, "").replace(/\s*\/>/g, "/>");
      const words = [...icon.aliases.map((a) => a.name ?? a), ...icon.tags.filter((t) => !t.startsWith("$"))];
      return [icon.canonical_name, icon.rust_name.replace("LucideIcon::", ""), words.join(" ").toLowerCase(), shapes];
    });
    writeFileSync(new URL("public/icons.json", root), JSON.stringify(list));
    // Site search only names icons, so it leaves the shapes, most of the file, out.
    writeFileSync(new URL("public/icon-names.json", root), JSON.stringify(list.map(([name, rust, words]) => [name, rust, words])));
    return list.length;
  } catch (e) {
    fail(`gpui-icons SVGs: ${e.message}`);
    for (const file of ["icons.json", "icon-names.json"]) writeFileSync(new URL(`public/${file}`, root), "[]");
    return 0;
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

// Match the crate version displayed on the page. Aliases are additional
// lookup names and do not count towards the number of distinct SVGs.
async function iconFacts(tag) {
  if (!tag) return [];
  try {
    const res = await fetch(`https://raw.githubusercontent.com/karyalabs/gpui-icons/${encodeURIComponent(tag)}/RELEASE-MANIFEST.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { icons, upstream, crate } = await res.json();
    if (crate.version !== tag.replace(/^v/, "") || !icons.length || !upstream.release) throw new Error("unexpected release manifest");
    const aliases = icons.reduce((sum, icon) => sum + icon.aliases.length, 0);
    return [
      { label: "Icons", value: `${icons.length.toLocaleString("en")} distinct icons and ${aliases} aliases` },
      { label: "Lucide", value: upstream.release },
    ];
  } catch (error) {
    fail(`gpui-icons manifest: ${error.message}`);
    return [];
  }
}

const releases = await fetchReleases();
if (!opt("--releases") && releases["gpui-icons"]?.length) {
  const latest = releases["gpui-icons"][0];
  latest.iconFacts = await iconFacts(latest.tag);
}
mkdirSync(new URL("src/generated/", root), { recursive: true });
writeFileSync(new URL("src/generated/releases.json", root), JSON.stringify(releases, null, 2) + "\n");
const shots = await fetchShots();
writeFileSync(new URL("src/generated/shots.json", root), JSON.stringify(shots, null, 2) + "\n");
const icons = await fetchIcons(releases["gpui-icons"]?.[0]?.tag);
console.log(`prebuild: ${projects.length} projects, ${Object.values(releases).flat().length} releases, ${Object.keys(shots).length} screenshots, ${icons} icons`);
