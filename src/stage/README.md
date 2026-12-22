# The stage

1,024 rounded blocks, drawn with three.js on one transparent canvas behind a
page's text. They build a logo in 3D, fly to the next stop as the page scrolls,
and assemble the screenshot there; then the real image takes their place.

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
| `data-stage-clear` | Text that blocks fly around. Where it fills the line they shrink away |

Events: send a solid `stage:shape` with an element as `detail` to build that
instead (`null` goes back), and `document` a `stage:theme` after changing theme
without the system's setting. `document` receives `stage:frame` with what the
last frame cost.

Classes, for the page's CSS: `staged` on `<html>` while it runs, `built` on a
solid whose drawing can hide, `landed` on a flat whose picture can show. Grounds
must stay unpositioned and content above `z-index: 1`, where the canvas is.

## Cost

Two draw calls. Nothing is drawn while nothing moves or while the real picture
covers the blocks. A device that misses frames gets a lower resolution first,
then loses the shadows. The file is about 143 KB compressed and loads after the
page.
