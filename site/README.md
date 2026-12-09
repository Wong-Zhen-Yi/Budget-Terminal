# GitHub Pages site

Static landing page for Budget Terminal. Source lives here; branding,
screenshot PNGs, the Open Graph card (`docs/assets/social-preview.png`),
and the demo-tour MP4/GIF are copied from `docs/` at assemble time so the
gallery stays in sync with the README captures. Social meta tags use absolute
`https://wong-zhen-yi.github.io/Budget-Terminal/...` image URLs so shared links
get a preview. The hero leads with a short muted loop of the app, plus Download
and install CTAs.

## Local preview

From the repository root:

```sh
bash site/assemble.sh
```

Then open `_site/index.html` in a browser. `_site/` is git-ignored scratch.

## Deploy

Pushes to `main` that touch this folder, the screenshot gallery, or the branding
SVGs run [`.github/workflows/pages.yml`](../.github/workflows/pages.yml) and
publish to GitHub Pages. You can also run the workflow manually.
