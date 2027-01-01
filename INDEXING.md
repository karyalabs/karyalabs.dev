# What search engines may index

karyalabs.dev is several Workers on one domain (`README.md`): this hub,
Matty's site and its web app (`karyalabs/matty`, `site/` and
`crates/matty-web/`) and gpuicn's site (`karyalabs/gpuicn`, `web/`). This page
covers those, because Search Console reports the domain as one property. Kata's
lab at `karyalabs.dev/kata/app/` comes from Kata's own repository and isn't
covered here.

Every page of those is indexed unless it is in the table below. A page says so
with `<meta name="robots" content="noindex">`; none of these Workers sends an
`X-Robots-Tag` header.

## Deliberately noindex

| Address | Where it is set | Why |
| --- | --- | --- |
| `karyalabs.dev/matty/app/` and `demo.karyalabs.dev/matty/` | `crates/matty-web/web/index.html` in Matty | The web app: one canvas and "Loading Matty…", with no text to index. Both addresses serve the same file. Search should land on `karyalabs.dev/matty/`. Set on purpose in karyalabs/matty#1961. |
| The web app's `signed-in` page | `crates/matty-web/web/signed-in.html` in Matty | Where single sign-on returns to. Nothing to read. |
| `karyalabs.dev/gpuicn/demo/` | `site/index.html` in gpuicn | The canvas the site's previews run in: no text, no canonical. Search should land on the pages that embed it. |
| `karyalabs.dev/matty/stats` | `site/public/stats.html` in Matty | Download and usage counts drawn by a script. Public, but not a page to arrive at from search. |
| `karyalabs.dev/404/`, `karyalabs.dev/matty/404`, `karyalabs.dev/gpuicn/404/` | `src/pages/404.astro` here, `site/public/404.html` in Matty, `web/src/pages/404.astro` in gpuicn | The "not found" page also answers 200 at its own address, because it is a file in `dist/`. A missing address still answers 404. |
| The staging copy on workers.dev | `staging/worker.js` here (`X-Robots-Tag: noindex, nofollow`) | A preview of unmerged work. It has no route on karyalabs.dev. |

A noindex page names no canonical address and is in no sitemap.

Search Console lists such pages under "Excluded by 'noindex' tag"; for the
ones above that is the report working, not a fault. Its first email about that
reason (28 December 2026) came two weeks after karyalabs/matty#1961
(13 December) took the web app out of search. The email names no addresses, so
open the report to see which ones it means.

## What is indexed, and how it is announced

- `karyalabs.dev/robots.txt` and `demo.karyalabs.dev/robots.txt` allow
  everything and name the sitemap.
- `karyalabs.dev/sitemap.xml` is an index of `hub-sitemap.xml` (the home page
  and the projects the hub serves) and each project's own
  `/<slug>/sitemap.xml` (`sitemap = true` in `projects.toml`). Matty's lists
  its landing page and guide; gpuicn's lists every page but its 404.
- Every indexed page in a sitemap names itself in `<link rel="canonical">`, and old
  addresses (`matty.karyalabs.dev`, `ui.jha.sh`, `ui.imajha.com`,
  `karyalabs.dev/demo/`) answer 301 to the new one.
- Not in a sitemap but indexable: `karyalabs.dev/matty/privacy`.
- JSON the pages load (`search.json`, `icons.json`, `icon-names.json`, `/matty/api/*`,
  `/gpuicn/r/*`) carries no robots header. Nothing links to it as a page.

## Checking

`bun run build` fails here if a hub page other than the 404 has a robots tag,
if a page's canonical isn't its own address, or if a sitemap lists an address
that isn't an indexable page (`scripts/check-dist.mjs`). Matty has the same
check for its site in `site/indexing.test.mjs`. gpuicn has it in
`web/scripts/check-indexing.mjs`, run by its website's build.

For one address, as a crawler sees it:

```
curl -sI https://karyalabs.dev/matty/ | grep -i x-robots-tag
curl -s https://karyalabs.dev/matty/ | grep -io '<meta name="robots"[^>]*>\|<link rel="canonical"[^>]*>'
```

To add a noindex page, add it to the table above and to the list in the
check, in the same pull request.
