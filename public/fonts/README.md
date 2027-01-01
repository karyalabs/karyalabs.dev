Geist and Geist Mono (from karyalabs/gpuicn `web/public/type/`) and a
five-glyph subset of Noto Sans Devanagari Medium that holds only कार्य. Both
are under the SIL Open Font License 1.1 (`OFL.txt`).

Each Geist weight is two files, and the `unicode-range`s in `site.css` say
which a browser fetches. `*-latin.woff2` has what the pages use and is
preloaded; the other has all of Latin, Latin Extended, punctuation and arrows.
The Worker tells browsers to keep fonts for a year, so **a changed file needs a
new name**. From the full file:

```sh
pyftsubset Geist-Regular.woff2 --flavor=woff2 --output-file=Geist-Regular-latin.woff2 \
  --unicodes="U+0020-00FF,U+0101,U+02DC,U+2010-2027,U+2030-203A,U+20AC,U+2122,U+2190-2193,U+2212" \
  --layout-features='kern,mark,mkmk,ccmp,locl,liga,calt,tnum'
```

"Geist Fallback" in `site.css` is Arial (and "Geist Fallback Android", Roboto)
with `size-adjust` set to the width of Geist over its own, measured in Chromium
over the text of the hub's pages, so the words stay put when Geist arrives.
