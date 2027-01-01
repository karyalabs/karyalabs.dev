# karyalabs.dev

The hub for every Karya Labs project: the home page at
<https://karyalabs.dev/>, a page for each project at `karyalabs.dev/<project>/`,
and the demo index at <https://demo.karyalabs.dev/>. Every page is generated
from one file, [`projects.toml`](projects.toml).

## How the addresses work

One Cloudflare Worker, `karyalabs-hub`, has the catch-all routes
`karyalabs.dev/*` and `demo.karyalabs.dev/*`. Cloudflare runs the most
specific route that matches, so a project that deploys its own Worker on
`karyalabs.dev/<project>*` keeps that path, and the hub answers everything
else.

| Address | Answered by |
| --- | --- |
| `karyalabs.dev/` | the hub: home |
| `karyalabs.dev/<project>/` | the project's own Worker if it has a route there (gpuicn, Matty), else the hub's page for it (gpui-icons). Kata uses the hub page and serves its own Flutter lab at [karyalabs.dev/kata/app/](https://karyalabs.dev/kata/app/) |
| `demo.karyalabs.dev/` | the hub: demo index |
| `demo.karyalabs.dev/<project>/` | the project's own Worker if it has a route there (Matty), else a redirect: to `demo.redirect` from the registry (gpuicn), or to the project's page |
| `karyalabs.dev/feed.xml` | the hub: Atom feed of every project's releases |
| anything else | the hub's 404 page |

## Sitemaps

The existing `/sitemap.xml` is a sitemap index. The hub lists its own project
pages in `/hub-sitemap.xml`. When a project publishes its own sitemap including
its landing page, deploy that file at `/<slug>/sitemap.xml` first, then set
`sitemap = true` in its registry entry. New pages then appear with that
project’s builds without a hub deployment. The demo host advertises its own
sitemap for the demo index.

## Add a project

1. Add a `[[project]]` entry to `projects.toml`. The comment at the top lists
   every field, and the build fails with a message if one is wrong.
2. Put its icon in `public/icons/`.
3. Optionally, give it a colour field, a headline, screenshots, measured
   numbers and questions. Screenshots are files at a pinned commit of any
   public Karya Labs repository.
4. Optionally, give it something to try on the page: a component in
   `src/components/play/` and a script in `src/scripts/`, named in `play`.

That's all. Versions and dates come from the project's GitHub releases at
build time. To give the project its own site later, deploy a Worker with the
route `karyalabs.dev/<slug>*` from its repository; nothing here changes.

The release workflows of Matty, Bonsai, gpuicn and gpui-icons end with a `hub`
job that asks the hub to rebuild as soon as a release is out. For a new
project, copy that job. It runs this:

```yaml
- run: gh api repos/karyalabs/karyalabs.dev/dispatches -f event_type=project-released
  env:
    GH_TOKEN: ${{ secrets.KARYA_DISPATCH_TOKEN }}
```

`KARYA_DISPATCH_TOKEN` is an organization secret holding a fine-grained token
for this repository only, with **Contents: Read and write**, shared with the
releasing repositories. Until it exists the job only leaves a notice, and the
daily build picks the release up.

## Build and run locally

```sh
bun install
bun run build     # fetch releases and screenshots, build dist/, check it
bun run test      # what the Worker answers on each host
bun run check     # type check
bun run preview   # wrangler dev, on http://localhost:8787
```

Without network access to GitHub, save the releases first and read the
screenshots and icons from clones beside this one (at whatever they have
checked out):

```sh
node -e 'const {execSync}=require("child_process");const o={};for(const r of ["matty","bonsai","gpuicn","gpui-icons"])o[r]=JSON.parse(execSync(`gh api repos/karyalabs/${r}/releases?per_page=100`,{maxBuffer:1<<28}));require("fs").writeFileSync("/tmp/releases.json",JSON.stringify(o))'
bun run stage
node scripts/prebuild.mjs --releases /tmp/releases.json --repos ..
bunx astro build && node scripts/check-dist.mjs
```

## How the pages are put together

- The home page gives each project a chapter in its icon's colours: its
  headline, main action, screenshot and the thing to try. A project page repeats that at full size, then answers the
  usual questions and ends on the next project.
- The 3D blocks that build each picture are the stage, in
  [`src/stage/`](src/stage/README.md). `src/scripts/motion.ts` loads it from
  `/stage/1/stage.js` once a page is idle; the Matty and gpuicn sites load the
  same file. Every page is complete without it.
- `/search.json` (built from the registry and releases) and `/icon-names.json`
  feed the site search, and `/icons.json` (every icon in the gpui-icons release,
  with its shapes) the icon finder. They load on first use. `karyalabs.dev/gpui-icons/?q=arrow` opens
  the finder with a search done.
- The numbers in `src/components/play/Race.astro` are the ones on
  <https://karyalabs.dev/matty/#speed>. Change both together.

## Caching

`worker.js` sets it. Files whose name changes with their content (`_astro/`,
`shots/v/`, and `fonts/` by hand) are kept for a year, icons and the JSON files are shown
from the browser's copy while it checks for a new one, and everything else is
checked each time. `public/prefetch.json` lets browsers with speculation rules
fetch a page of this site when the pointer rests on its link.

## Deploy

`.github/workflows/site.yml` builds every pull request, and builds and
deploys from `main` on push, on a `project-released` dispatch, daily, and by
hand. Pull requests build on GitHub's runners. Everything else runs on the
organization's self-hosted Linux runner when the `KARYA_LINUX_RUNNER` variable
is set, and on GitHub's runners otherwise.

The deploy needs the organization secret `CLOUDFLARE_API_TOKEN` and the
organization variable `CLOUDFLARE_ACCOUNT_ID`. The token needs **Workers Scripts: Edit** on the
account and **Workers Routes: Edit** on the `karyalabs.dev` zone. Both hosts
already have proxied DNS records for Matty's routes.

## Staging

Pull requests from a `claude/` branch or labelled `staging` get a copy of the
hub, Matty and gpuicn on one address before anything is live: `staging/README.md`.

## Privacy

No cookies, no analytics and no third-party requests. Fonts, icons and
screenshots are served from this site; `scripts/check-dist.mjs` fails the
build if a page loads anything from another host. Scripts
come from `src/scripts/`; everything readable is in the HTML without them. The
CSP in `worker.js` allows no inline scripts (check-dist fails on one) and no
HTML built from strings, so scripts create elements instead.
