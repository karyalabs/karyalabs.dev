# The stage

1,024 rounded blocks on one transparent canvas behind a page's text. They build
a logo in 3D, run down the page as one plaited thread while it scrolls, and knit
the next picture row by row. The code is ours, with no library: WebGPU where the
browser has it, WebGL 2 where it doesn't.

Five rules keep it one thing, and a quiet one:

- **The scroll position decides everything.** Nothing remembers that it was
  finished. Scrolling back plays the same way in reverse, every time. Only the
  first logo's entrance and a change of shape under the pointer take time.
- **There is one set of blocks.** They unravel a stop from the bottom and knit
  the next from the top. The real picture shows down to the row they are on, so
  what is finished stays sharp and readable.
- **The work is seen.** A picture is held in the middle of the screen while it is
  knitted, stays whole for about a third of a screen of scrolling, and unravels
  before it moves on. Each row first lands as raised tiles and then sinks into the
  sharp picture, so there is always a wide band in between. Judge a change to the
  timing from a film at ordinary scrolling speed, never from still positions: the
  first version did all of this below the fold.
- **The thread is never cut.** Beside text it bends into the widest gap and gets
  thinner to fit, down to the page's margin. It doesn't hide.
- **It stays with the page.** The canvas lies on the page, so a browser that
  scrolls ahead of the next frame moves the blocks with it. While a picture is
  held, the canvas is held too.

They also carry over between pages. On leaving, `sessionStorage` keeps where the
blocks were for eight seconds, and the next page with a stage builds its first
stop from them.

## Files

| File | Does |
| --- | --- |
| `stage.ts` | Stops, layout, the free space for the thread, scrolling and the pointer |
| `shapes.ts` | Turns pictures, SVGs, text and charts into 1,024 blocks, in small slices so the page stays responsive |
| `gpu.ts` | WebGPU: a compute shader places every block, from 336 bytes a frame |
| `pose.ts` | The same sums in TypeScript, for WebGL 2 and for carrying blocks over |
| `gl.ts` | WebGL 2, for browsers without WebGPU or with only a software one |
| `engine.ts` | What both engines share |

The sums exist twice, so change both. `node scripts/stage-parity.mjs` runs them on
the same frames in Chromium and fails if any block differs by 0.05 pixels.

`?stage=webgl` or `?stage=webgpu` after a page's address picks the engine. If the
browser takes the graphics chip away from WebGPU, the page goes on with WebGL 2.

`bun run stage` bundles it to `public/stage/1/stage.js` (not committed; `bun run
build` makes it). The hub, Matty and gpuicn sites all load that address, so a
change that breaks the attributes below needs a new number in the path, with the
old file kept until both sites have moved.

## On a page

The script exports `start(from?)`, which returns `{ stop(into?) }`. Pages import it after
load, when idle, and only with motion allowed, WebGPU or WebGL 2, no data saving
and the visitor's own choice of motion (`src/scripts/motion.ts`). Without it, everything shows
as ordinary HTML.

`from` and `into` are the control in the header: one block, tilted like the logo, with
a pause sign (`[data-motion]`, `.motion` in the page's CSS, the same on all three sites).
Pressing it sends every block on the page into it, and it lies down flat like the mark's
full stop; pressing it again lets them out. A second press on the way takes them from
where they are. On loading a page they come out of it only at the top of a wide screen,
where that doesn't cross the words. The control stays in one place, and nothing about it
moves unless it is pointed at or pressed.

| Attribute | Meaning |
| --- | --- |
| `data-stage="solid"` | A stop built in 3D from the SVG inside it |
| `data-stage="flat"` | A stop where the blocks knit the `<img>` inside it, which shows down to the row they are on. `data-stage-box` marks another element to measure |
| `data-stage-tilt="x y z"` | A solid's resting angle, in degrees |
| `data-stage-accents="#…,#…"` | Colours sprinkled through a solid drawn in one ink |
| `data-stage-flight="#…,#…"` | Colours of the three strands on the way to this stop. They must stand out from the ground they cross |
| `data-stage-text` | Build the element's text instead of an SVG |
| `data-stage-shape="bars:181,832"` | A chart, one cube a unit, in the flight colours. At most 1,024 in all |
| `data-stage-shape="plates:#…\|#…,#…"` | Floors, each split between its colours |
| `data-stage-own` | On an SVG: keep its own `color` instead of taking the section's ink |
| `data-stage-sticky` | On a sticky element: a flat, what is held beside it, or a sticky parent of a stop |
| `data-stage-over` | On a second `<img>` that covers the first from `--x` across, as a slider does |
| `data-stage-clear` | Text and cards that the thread goes around |

Events: send a solid `stage:shape` with an element as `detail` to build that
instead (`null` goes back), and `document` a `stage:theme` after changing theme
without the system's setting. `document` receives `stage:frame` with what the
last frame cost.

To hold a flat, put it alone in a block whose `::after` is `var(--stage-hold)` high
and make it `position: sticky; top: var(--stage-top)` under `.staged`. The stage
sets both, and holds nothing that doesn't fit under the navigation. The page grows
when the stage starts, and it keeps what is being read in place.

For the page's CSS: `staged` on `<html>` while it runs, `built` on a solid whose
drawing can hide, and `--shown` on a flat, from 0 to 1, for how far down its
picture shows (always 1 with the keyboard inside it): clip it there. Grounds must stay unpositioned and content above `z-index: 1`, where the canvas is.

## Cost

The file is about 15 KB compressed and loads after the page. Nothing is drawn
while nothing moves or while the real picture covers the blocks. A device that
misses frames gets a lower resolution, then loses the shadows, but only while
nobody is looking at a moving block. No screen draws more than 6.5 million
pixels a frame.

Measured in local Chromium at phone size, with the processor slowed four times,
against the three.js version this replaced (median of three to five runs, home
page, December 2026):

| | three.js | WebGPU | WebGL 2 |
| --- | --- | --- | --- |
| Download, compressed | 146 KB | 16 KB for both | |
| From asking for the code to the first block | 1.27 s | 0.65 s | |
| Script a frame while scrolling | 2.9 ms | 1.5 ms | 2.7 ms |

The smaller download and faster start come from dropping the library. The
script saved per frame comes from WebGPU, which moves the blocks on the graphics
chip. That machine has no graphics chip, so this says nothing about frame rate.
