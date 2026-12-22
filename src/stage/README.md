# The stage

1,024 rounded blocks, drawn with three.js on one transparent canvas behind a
page's text. They build a logo in 3D, fly to the next stop as the page scrolls,
and assemble the screenshot there, and the real image fades in over them.

Three rules keep it one thing rather than a set of effects:

- **The scroll position decides everything.** Nothing remembers that it was
  finished. Scrolling back plays the same flight in reverse, every time. Only
  the first logo's entrance and a change of shape under the pointer take time.
- **There is one set of blocks.** A stop is whole while they are there and a
  faint plan of itself while they are elsewhere.
- **The stream is never cut.** Beside text it bends into the widest gap and
  narrows to fit, down to the page's margin. It doesn't hide.

They also carry over between pages. On leaving, `sessionStorage` keeps where the
blocks were for eight seconds, and the next page with a stage builds its first
stop from them.

`bun run stage` bundles it to `public/stage/1/stage.js` (not committed; `bun run
build` makes it). The hub, Matty and gpuicn sites all load that address, so a
change that breaks the attributes below needs a new number in the path, with the
old file kept until both sites have moved.

## On a page

The script exports `start()`, which returns `{ stop() }`. Pages import it after
load, when idle, and only with motion allowed, WebGL 2, no data saving and the
visitor's own switch on (`src/scripts/motion.ts`). Without it, everything shows
as ordinary HTML.

| Attribute | Meaning |
| --- | --- |
| `data-stage="solid"` | A stop built in 3D from the SVG inside it |
| `data-stage="flat"` | A stop where the blocks assemble the `<img>` inside it, which then shows. `data-stage-box` marks another element to measure |
| `data-stage-tilt="x y z"` | A solid's resting angle, in degrees |
| `data-stage-accents="#…,#…"` | Colours sprinkled through a solid drawn in one ink |
| `data-stage-flight="#…,#…"` | Colours on the way to this stop. They must stand out from the ground they cross |
| `data-stage-text` | Build the element's text instead of an SVG |
| `data-stage-shape="bars:181,832"` | A chart, one cube a unit, in the flight colours. At most 1,024 in all |
| `data-stage-shape="plates:#…\|#…,#…"` | Floors, each split between its colours |
| `data-stage-own` | On an SVG: keep its own `color` instead of taking the section's ink |
| `data-stage-sticky` | On a sticky parent of a stop |
| `data-stage-clear` | Text and cards that blocks fly around |

Events: send a solid `stage:shape` with an element as `detail` to build that
instead (`null` goes back), and `document` a `stage:theme` after changing theme
without the system's setting. `document` receives `stage:frame` with what the
last frame cost.

For the page's CSS: `staged` on `<html>` while it runs, `built` on a solid whose
drawing can hide, and `--shown` on a flat, from 0 to 1, for how much of its
picture shows (always 1 with the keyboard inside it). Grounds must stay unpositioned and content above `z-index: 1`, where the canvas is.

## Cost

Two draw calls. Nothing is drawn while nothing moves or while the real picture
covers the blocks. A device that misses frames gets a lower resolution first,
then loses the shadows. The file is about 143 KB compressed and loads after the
page.
