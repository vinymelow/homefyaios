"""
montar_templates.py · Homefy · v3 05/12/2026

Lê biblioteca/templates.json e gera, com os blocos de lib_blocos.py:
  - biblioteca/templates/<id>-<ficheiro>.html  template para o Klaviyo (linha 600x1 com o URL do Klaviyo)
  - biblioteca/templates/<id>-<ficheiro>-preview.html  preview para o navegador (linha 600x1 e imagens de exemplo embutidas)
  - biblioteca/catalogo-blocos.html          todos os blocos e variantes numa página
  - PNGs a 600 e 375 px de cada preview (com --render, precisa de playwright + chromium)

Uso (na raiz da KB):
  python3 biblioteca/gerador/montar_templates.py [--render] [--spacer URL]

--spacer URL: quando a imagem 600x1 existir no Klaviyo da Homefy, passar o URL
(e registá-lo em biblioteca/imagens.md). Sem ele, os templates levam o marcador
"[A CONFIRMAR] homefy-spacer-600x1" e o controlo H10 fica "Não verificável".

Os templates são sempre regenerados; nunca se editam à mão (D30).
v3.2 (D41): ficheiros com o nome do template (ex. ht04-produto-em-destaque.html).
v3: cores do brand book (D36); no preview, o logotipo fundo escuro
embutido a partir de homefy-logo-fundo-escuro.png na raiz da KB, se existir.
"""

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import lib_blocos as L  # noqa: E402

RAIZ = AQUI.parent.parent          # raiz da KB
BIB = RAIZ / "biblioteca"
SAIDA = BIB / "templates"


def placeholder_svg(texto, w=600, h=400):
    """Imagem cinzenta com legenda, só para os previews."""
    import base64
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">'
           f'<rect width="100%" height="100%" fill="{L.C["line"]}"/>'
           f'<text x="50%" y="50%" font-family="Arial" font-size="{max(12, w // 22)}" fill="{L.C["muted"]}" '
           f'text-anchor="middle" dominant-baseline="middle">{texto}</text></svg>')
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()


def para_preview(html):
    """Troca a linha 600x1 e as imagens por preencher por versões que o navegador mostra."""
    html = html.replace(L.SPACER_KLAVIYO, L.SPACER_PREVIEW)
    logo = RAIZ / "homefy-logo-fundo-escuro.png"
    if logo.exists():
        import base64
        uri = "data:image/png;base64," + base64.b64encode(logo.read_bytes()).decode()
        html = html.replace(L.IMG["header_logo_dark"], uri)

    def troca(m):
        legenda = m.group(1).replace("[A PREENCHER] ", "").strip()[:40]
        largura = 600 if "hero" in legenda.lower() else 400
        altura = 400 if "1200x800" in legenda else largura
        return f'src="{placeholder_svg(legenda, largura, altura)}"'

    return re.sub(r'src="\[A PREENCHER\] ([^"]*)"', troca, html)


def montar(tpl, ctx):
    partes = [f"<!-- TEMPLATE {tpl['id']} · {tpl['nome']} · gerado por montar_templates.py a {date.today():%d/%m/%Y} · "
              f"não editar à mão (D30) -->\n"]
    for b in tpl["blocos"]:
        nome, fn = L.BLOCOS[b["id"]]
        dados = {k: v for k, v in b.items() if k not in ("id", "opcional", "nota")}
        if b.get("opcional"):
            partes.append(f"<!-- opcional: {b['id']} {b.get('nota', '')} -->\n")
        partes.append(fn(dados, ctx))
    return L.documento("".join(partes), titulo=f"Homefy · {tpl['nome']}")


def catalogo(ctx):
    exemplos = [
        ("HB01", {}), ("HB02", {"variante": "foto"}), ("HB02", {"variante": "composto"}),
        ("HB03", {}), ("HB04", {}), ("HB05", {"n": 4}), ("HB05", {"n": 2, "titulo": "Also new in the shop"}),
        ("HB06", {"variante": "lista"}), ("HB06", {"variante": "colunas"}),
        ("HB07", {"variante": "ficha"}), ("HB07", {"variante": "ficha", "imagem": False, "titulo": "Key dates"}),
        ("HB07", {"variante": "cartoes"}),
        ("HB08", {}), ("HB09", {}), ("HB09", {"variante": "fotos"}), ("HB10", {}), ("HB11", {}), ("HB12", {}),
        ("HB13", {"frase": "Here's to a home that works with you."}), ("HB14", {}), ("HB15", {}),
    ]
    corpo = ""
    for bid, d in exemplos:
        nome, fn = L.BLOCOS[bid]
        var = f" · {d['variante']}" if "variante" in d else ""
        corpo += (f'<div style="max-width:600px;margin:32px auto 8px auto;font-family:Arial;font-size:13px;color:{L.C["muted"]};">'
                  f'<b style="color:{L.C["ink"]};">{bid}</b> · {nome}{var}</div>\n' + fn(d, ctx))
    return L.documento(corpo, titulo="Homefy · catálogo de blocos", preheader="Catálogo de blocos HB01 a HB15")


def render(ficheiros):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        nav = p.chromium.launch(executable_path=_chrome())
        for f in ficheiros:
            for largura in (600, 375):
                pag = nav.new_page(viewport={"width": largura, "height": 800})
                pag.goto(f.resolve().as_uri())
                png = f.with_name(f.stem.replace("-preview", "") + f"-preview-{largura}.png")
                pag.screenshot(path=str(png), full_page=True)
                # Verificação: nada pode ser mais largo do que a janela (H2)
                excesso = pag.evaluate("document.documentElement.scrollWidth") - largura
                print(f"  {png.name}: {'OK' if excesso <= 0 else f'FALHA, {excesso}px a mais na horizontal'}")
                pag.close()
        nav.close()


def _chrome():
    for c in ("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"):
        if Path(c).exists():
            return c
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--render", action="store_true")
    ap.add_argument("--spacer", default=L.SPACER_KLAVIYO)
    a = ap.parse_args()

    ctx = {"spacer": a.spacer}
    dados = json.loads((BIB / "templates.json").read_text(encoding="utf-8"))
    SAIDA.mkdir(parents=True, exist_ok=True)
    previews = []
    for tpl in dados["templates"]:
        html = montar(tpl, ctx)
        base = f"{tpl['id'].lower()}-{tpl['ficheiro']}"
        alvo = SAIDA / f"{base}.html"
        alvo.write_text(html, encoding="utf-8")
        prev = SAIDA / f"{base}-preview.html"
        prev.write_text(para_preview(html), encoding="utf-8")
        previews.append(prev)
        botoes = html.count(f'bgcolor="{L.C["green"]}"')
        print(f"{tpl['id']}: {len(tpl['blocos'])} blocos, {botoes} botão(ões) cheio(s), {len(html)} bytes -> {alvo.name}")
        if botoes > 4:
            raise SystemExit(f"{tpl['id']}: mais de 4 botões cheios")
    cat = BIB / "catalogo-blocos.html"
    cat.write_text(para_preview(catalogo(ctx)), encoding="utf-8")
    print(f"catálogo -> {cat.name}")
    if a.render:
        render(previews + [cat])


if __name__ == "__main__":
    main()
