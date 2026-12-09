#!/usr/bin/env python3
"""Build a 1200x630 Open Graph card from the Portfolio screenshot."""

from pathlib import Path
import subprocess
import sys

try:
  from PIL import Image
except ImportError:
  subprocess.check_call([sys.executable, '-m', 'pip', 'install', '--user', 'pillow', '-q'])
  from PIL import Image

root = Path(__file__).resolve().parents[1]
src = Image.open(root / 'docs/assets/screenshots/portfolio.png').convert('RGB')
target_w, target_h = 1200, 630
ratio = max(target_w / src.width, target_h / src.height)
w, h = int(src.width * ratio), int(src.height * ratio)
resized = src.resize((w, h), Image.Resampling.LANCZOS)
left = (w - target_w) // 2
top = (h - target_h) // 2
card = resized.crop((left, top, left + target_w, top + target_h))
out = root / 'docs/assets/social-preview.png'
card.save(out, 'PNG', optimize=True)
print(f'{out} {card.size} {out.stat().st_size} bytes')
