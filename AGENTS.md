# Agent guide

- `projects.toml` is the source of every page. Change a project there, not in
  a page. Versions and dates come from GitHub at build time; never hard-code
  one.
- Routing is in `worker.js` and explained in `README.md`. A project's own
  Worker route always wins over the hub's, by design.
- The design is ink on paper from the brand in `karyalabs/.github/brand`:
  Geist, the square full stop, no accent colour. Colour on a page comes only
  from projects: their icons, their screenshots and one full-width field each,
  in a colour from the icon (`field` in `projects.toml`).
- Things to try on a page (`src/components/play/`) work with the keyboard,
  respect reduced motion, and leave the page readable without JavaScript. Say
  when one is a simulation. Every number shown says how it was measured.
- Motion is the stage (`src/stage/README.md`): our own WebGPU code on one
  canvas, asleep unless something moves, quiet, and never between a reader and
  the text. Mark text that blocks may cross with `data-stage-clear`, check the page with reduced motion, and
  keep scrolling native.
- A state shown only by a background or a shadow also needs a line in the
  `forced-colors` block of `src/styles/site.css`: Windows' contrast themes drop
  both.
- No third-party requests: everything a page loads is in `public/` or built
  into `dist/`. `bun run build` checks this.
- Before a pull request: `bun run build` and `bun run test`. A visible change
  gets before and after screenshots, light and dark, as an artifact on the
  pull request (`scripts/pr-screenshots.py --repo karyalabs/karyalabs.dev` in
  `karyalabs/matty`).

## Commands

| To | Run |
| --- | --- |
| install | `bun install --frozen-lockfile` |
| type check | `bun run check` |
| build (reads releases and screenshots from GitHub) | `bun run build` |
| test the Worker's answers (after a build) | `bun run test` |
| serve on http://localhost:8787 (after a build) | `bun run preview` |

When the build cannot reach the GitHub API, save the releases with `gh` and
build from clones beside this one (`matty`, `bonsai`, `gpuicn`,
`gpui-icons` and `assets`). This is for local checks only, so never deploy
it: screenshots come from whatever each clone has checked out, gpui-icons
loses its extra facts, and Kata (not in the list below) shows no version.

```sh
node -e 'const {execSync}=require("child_process");const o={};for(const r of ["matty","bonsai","gpuicn","gpui-icons"])o[r]=JSON.parse(execSync(`gh api repos/karyalabs/${r}/releases?per_page=100`,{maxBuffer:1<<26}));require("fs").writeFileSync("/tmp/releases.json",JSON.stringify(o))'
bun run stage
node scripts/prebuild.mjs --releases /tmp/releases.json --repos ..
bunx astro build && node scripts/check-dist.mjs
```
