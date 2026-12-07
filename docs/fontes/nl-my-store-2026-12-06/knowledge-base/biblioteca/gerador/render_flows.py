import re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
D = Path(__file__).resolve().parent.parent / "flows-v3"
GRAY = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='536' height='400'><rect width='100%25' height='100%25' fill='%23E1E3E4'/></svg>"
def amostra(h):
    h = re.sub(r'src="\{\{[^"]*\}\}"', f'src="{GRAY}"', h)
    h = re.sub(r"\{% coupon_code [^%]*%\}", "HOMEFY-7K2Q9", h)
    h = re.sub(r"\{% currency_format [^%]*%\}", "$24.90", h)
    h = re.sub(r"\{%[^%]*%\}", "", h)
    for a, b in [("item.product.title", "Sample product with a fairly long name"), ("catalog_item.title", "Sample product with a fairly long name"),
                 ("item.quantity", "1"), ("item.line_price|floatformat:2", "24.90"), ("order_number", "1042"),
                 ("tracking_company", "Carrier"), ("tracking_number", "LX123456789CN0000000001")]:
        h = re.sub(r"\{\{[^}]*" + re.escape(a) + r"[^}]*\}\}", b, h)
    return re.sub(r"\{\{[^}]*\}\}", "#", h)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for f in sorted(D.glob("*-preview.html")):
        tmp = D / ("_" + f.name); tmp.write_text(amostra(f.read_text()))
        for w in (600, 375):
            pg = b.new_page(viewport={"width": w, "height": 900}); pg.goto(tmp.as_uri())
            ex = pg.evaluate("document.documentElement.scrollWidth") - w
            pg.screenshot(path=str(D / f.name.replace(".html", f"-{w}.png")), full_page=True); pg.close()
            print(f.name, w, "OK" if ex <= 0 else f"TRANSBORDA {ex}px")
        tmp.unlink()
    b.close()
