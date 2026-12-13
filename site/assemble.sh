#!/usr/bin/env bash
# Assemble the GitHub Pages tree from site/ plus branding and screenshot assets.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-"$root/_site"}"

rm -rf "$out"
mkdir -p "$out/assets/screenshots"

cp "$root/site/index.html" "$root/site/styles.css" "$root/site/sitemap.xml" "$root/site/robots.txt" "$out/"
cp "$root/docs/design-concepts/branding/budget-terminal-mark.svg" "$out/assets/"
cp "$root/docs/assets/social-preview.png" "$out/assets/"

for name in \
  portfolio \
  dashboard-2 \
  personal-finance \
  charts \
  global \
  focus-dashboard \
  dictionary \
  agents \
  mobile-portfolio \
  mobile-dashboard-2 \
  mobile-charts \
  mobile-workspaces
do
  cp "$root/docs/assets/screenshots/$name.png" "$out/assets/screenshots/"
done

cp "$root/docs/assets/screenshots/demo-tour.mp4" "$out/assets/screenshots/"
cp "$root/docs/assets/screenshots/demo-tour.gif" "$out/assets/screenshots/"

touch "$out/.nojekyll"
echo "Assembled $out"
