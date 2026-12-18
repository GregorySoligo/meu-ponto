"""Gera os ícones PNG do Meu Ponto (relógio verde sobre azul-marinho)."""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "..", "icons")
os.makedirs(OUT, exist_ok=True)

def make(size, name):
    img = Image.new("RGB", (size, size), (15, 30, 52))
    d = ImageDraw.Draw(img)
    m = size * 0.18
    d.rounded_rectangle((m, m, size - m, size - m), radius=size * 0.16, fill=(22, 163, 92))
    cx = cy = size / 2
    r = size * 0.21
    w = max(4, int(size * 0.035))
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 255, 255), width=w)
    d.line((cx, cy, cx, cy - r * 0.62), fill=(255, 255, 255), width=w)
    d.line((cx, cy, cx + r * 0.52, cy + r * 0.3), fill=(255, 255, 255), width=w)
    img.save(os.path.join(OUT, name))

make(192, "icon-192.png")
make(512, "icon-512.png")
make(180, "apple-touch-icon.png")
print("ícones gerados em", OUT)
