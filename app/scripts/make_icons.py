"""Genera el icono de la app (Android) y los recursos de la ficha de Play a partir de formas simples.

Uso: python3 scripts/make_icons.py   (requiere Pillow)
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android" / "app" / "src" / "main" / "res"
STORE = ROOT.parent / "store"
BG = (11, 79, 138)  # Atlántico #0B4F8A, el azul de la marca (barra de navegación, cabecera, splash)
FG = (255, 255, 255)
ACCENT = (255, 201, 40)  # Canario #FFC928: en la marca, la barra del mes en curso («dónde estás»)
SS = 4  # supersampling

# El mismo símbolo que el raíl de navegación (NavBar.vue): barras sobre una rejilla de 24, trazo 2,6 con
# extremos redondeados: M5 18V12 M10 18V8 M15 18V10 M20 18V5
BARS = [(5, 12), (10, 8), (15, 10), (20, 5)]
BASE, STROKE = 18, 2.6
BOX = (5 - STROKE / 2, 5 - STROKE / 2, 20 + STROKE / 2, BASE + STROKE / 2)  # caja del símbolo en la rejilla


def draw_mark(d: ImageDraw.ImageDraw, cx: float, cy: float, size: float, color=FG, accent=ACCENT):
    """Cuatro meses de saldo; el último, el mes en curso, en amarillo. `size` es el lado mayor del símbolo."""
    w, h = BOX[2] - BOX[0], BOX[3] - BOX[1]
    k = size / max(w, h)
    ox, oy = cx - w * k / 2 - BOX[0] * k, cy - h * k / 2 - BOX[1] * k
    r = STROKE / 2 * k
    for i, (x, top) in enumerate(BARS):
        fill = accent if i == len(BARS) - 1 else color
        d.rounded_rectangle([ox + (x - STROKE / 2) * k, oy + (top - STROKE / 2) * k, ox + (x + STROKE / 2) * k, oy + (BASE + STROKE / 2) * k], radius=r, fill=fill)


def render(px: int, *, background: bool, round_mask: bool = False, mark_ratio: float = 0.5) -> Image.Image:
    S = px * SS
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if background:
        if round_mask:
            d.ellipse([0, 0, S - 1, S - 1], fill=BG)
        else:
            d.rounded_rectangle([0, 0, S - 1, S - 1], radius=S * 0.22, fill=BG)
    draw_mark(d, S / 2, S / 2, S * mark_ratio)
    return img.resize((px, px), Image.LANCZOS)


def main():
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    for name, k in densities.items():
        folder = RES / f"mipmap-{name}"
        render(round(48 * k), background=True).save(folder / "ic_launcher.png")
        render(round(48 * k), background=True, round_mask=True).save(folder / "ic_launcher_round.png")
        # Adaptive icon: lienzo de 108dp, contenido dentro de la zona segura (66dp)
        render(round(108 * k), background=False, mark_ratio=0.36).save(folder / "ic_launcher_foreground.png")
    # Icono adaptativo con capa monocroma (iconos temáticos de Android 13+)
    adaptive = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/ic_launcher_background"/>\n'
        '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
        '    <monochrome android:drawable="@mipmap/ic_launcher_foreground"/>\n'
        "</adaptive-icon>\n"
    )
    for name in ("ic_launcher.xml", "ic_launcher_round.xml"):
        (RES / "mipmap-anydpi-v26" / name).write_text(adaptive)
    (RES / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B4F8A</color>\n</resources>\n'
    )
    # Splash (pre-Android 12): fondo de marca con el símbolo centrado
    for f in RES.glob("drawable*/splash.png"):
        w, h = Image.open(f).size
        S = Image.new("RGB", (w * 2, h * 2), BG)
        draw_mark(ImageDraw.Draw(S), w, h, min(w, h) * 0.5)
        S.resize((w, h), Image.LANCZOS).save(f)
    # Ficha de Play
    STORE.mkdir(exist_ok=True)
    icon = Image.new("RGB", (512 * SS, 512 * SS), BG)
    draw_mark(ImageDraw.Draw(icon), 256 * SS, 256 * SS, 512 * SS * 0.5)
    icon.resize((512, 512), Image.LANCZOS).save(STORE / "play-icon-512.png")
    # El gráfico destacado (1024 × 500) lleva tipografía: lo genera `npm run store:screenshots` con las fuentes reales
    print("Iconos generados")


if __name__ == "__main__":
    main()
