#!/usr/bin/env python3
"""Versiones ligeras (WebP) de las capturas de tienda para la web de GitHub Pages.

Uso (después de `npm run store:screenshots`):  python3 scripts/make_web_images.py
Lee  ../store/screenshots/*.png  y escribe  ../site/img/*.webp  (720 × 1280).
(La imagen para previsualizar enlaces, site/img/og.png, la genera el propio `npm run store:screenshots`.)
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "store" / "screenshots"
OUT = ROOT / "site" / "img"

SHOTS = {
    "1-resumen-light.png": "resumen-claro.webp",
    "5-resumen-dark.png": "resumen-oscuro.webp",
    "2-movimientos-light.png": "movimientos-claro.webp",
    "6-movimientos-dark.png": "movimientos-oscuro.webp",
    "3-si-vendo-light.png": "si-vendo-claro.webp",
    "7-si-vendo-dark.png": "si-vendo-oscuro.webp",
    "4-renta-light.png": "renta-claro.webp",
    "8-renta-dark.png": "renta-oscuro.webp",
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for src, dst in SHOTS.items():
        im = Image.open(SRC / src).convert("RGB").resize((720, 1280), Image.LANCZOS)
        im.save(OUT / dst, "WEBP", quality=86, method=6)
        print(f"{dst}: {(OUT / dst).stat().st_size // 1024} KB")



if __name__ == "__main__":
    main()
