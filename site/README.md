# GitHub Pages site

Static landing page for Budget Terminal. Source lives here; branding and
screenshot PNGs are copied from `docs/` at assemble time so the gallery stays
in sync with the README captures.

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
