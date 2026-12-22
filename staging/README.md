# Staging

One copy of the hub, Matty's landing page and gpuicn's site, to look at before
anything goes live. `.github/workflows/staging.yml` builds it for pull requests
here from a `claude/` branch or labelled `staging`, and by hand from the Actions
tab. Matty and gpuicn come from the branch of the same name, or from their
default branch.

It is a Worker of its own, `karyalabs-staging`, on a workers.dev address and
with no route, so it can't answer for karyalabs.dev. There is one staging copy:
the latest run wins. To update it after a push to Matty or gpuicn, run the
workflow again.

Different from the live site:

- Links to karyalabs.dev and demo.karyalabs.dev stay on staging; the demo index
  is at `/demo/`.
- gpuicn's live previews and component stills, and Matty's badge and counts, are
  read from the live site. The Matty and Kata apps, gpuicn's app and Matty's
  downloads open there.
- Search engines are told to stay away. Anyone with the address can open it.

Locally, with the three sites built:

```
node staging/build.mjs ../matty ../gpuicn
npx wrangler dev --config staging/wrangler.jsonc
```
