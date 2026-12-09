#!/usr/bin/env python3
"""Build a 1280x640 Open Graph / GitHub social card with the name and logo."""

from pathlib import Path
import subprocess
import sys

try:
  from PIL import Image, ImageDraw, ImageFont
except ImportError:
  subprocess.check_call([sys.executable, '-m', 'pip', 'install', '--user', 'pillow', '-q'])
  from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
target_w, target_h = 1280, 640
bg = (8, 11, 18)  # --color-bg
surface = (13, 20, 32)  # --color-surface
border = (30, 43, 63)  # --color-border
muted = (125, 142, 166)  # --color-text-muted
accent = (47, 111, 208)  # --color-accent

card = Image.new('RGB', (target_w, target_h), bg)
draw = ImageDraw.Draw(card)

# Soft surface panel behind the mark
margin_x, margin_y = 48, 40
draw.rounded_rectangle(
  (margin_x, margin_y, target_w - margin_x, target_h - margin_y),
  radius=24,
  fill=surface,
  outline=border,
  width=2,
)

# Subtle grid inside the panel
grid = 48
left, top = margin_x + 2, margin_y + 2
right, bottom = target_w - margin_x - 2, target_h - margin_y - 2
grid_color = (23, 34, 51)
for x in range(left + grid, right, grid):
  draw.line((x, top, x, bottom), fill=grid_color)
for y in range(top + grid, bottom, grid):
  draw.line((left, y, right, y), fill=grid_color)

# Wordmark (prompt + candles + "budget terminal")
wordmark = Image.open(root / 'apps/desktop/resources/budget-terminal-wordmark.png').convert('RGBA')
# Trim transparent padding so centering is optical
alpha = wordmark.split()[-1]
bbox = alpha.getbbox()
if bbox:
  wordmark = wordmark.crop(bbox)
max_w = 920
scale = min(max_w / wordmark.width, 1.0)
wm_w = int(wordmark.width * scale)
wm_h = int(wordmark.height * scale)
wordmark = wordmark.resize((wm_w, wm_h), Image.Resampling.LANCZOS)
wm_x = (target_w - wm_w) // 2
wm_y = 210
card.paste(wordmark, (wm_x, wm_y), wordmark)

# Tagline under the wordmark
tagline = 'Markets, research, and personal finance in one desktop workspace.'
try:
  font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 28)
  small = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 20)
except OSError:
  font = ImageFont.load_default()
  small = font

tag_box = draw.textbbox((0, 0), tagline, font=font)
tag_w = tag_box[2] - tag_box[0]
tag_x = (target_w - tag_w) // 2
tag_y = wm_y + wm_h + 36
draw.text((tag_x, tag_y), tagline, fill=muted, font=font)

meta = 'Open source  ·  MIT  ·  Windows & Linux'
meta_box = draw.textbbox((0, 0), meta, font=small)
meta_w = meta_box[2] - meta_box[0]
draw.text(((target_w - meta_w) // 2, tag_y + 48), meta, fill=accent, font=small)

out = root / 'docs/assets/social-preview.png'
card.save(out, 'PNG', optimize=True)
print(f'{out} {card.size} {out.stat().st_size} bytes')
