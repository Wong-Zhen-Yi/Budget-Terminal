#!/usr/bin/env bash
# Assemble the GitHub Pages tree from site/ plus branding and screenshot assets.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-"$root/_site"}"

rm -rf "$out"
mkdir -p "$out/assets/screenshots"

cp "$root/site/index.html" "$root/site/styles.css" "$out/"
cp "$root/docs/design-concepts/branding/budget-terminal-mark.svg" "$out/assets/"

for name in \
  portfolio \
  dashboard-2 \
  personal-finance \
  charts \
  focus-dashboard \
  dictionary \
  mobile-portfolio \
  mobile-dashboard-2 \
  mobile-charts \
  mobile-workspaces
do
  cp "$root/docs/assets/screenshots/$name.png" "$out/assets/screenshots/"
done

touch "$out/.nojekyll"
echo "Assembled $out"
