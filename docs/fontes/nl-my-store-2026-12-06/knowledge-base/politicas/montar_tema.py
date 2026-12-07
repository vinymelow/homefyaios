"""Homefy · monta as políticas para o tema da loja (pré-visualização).

Lê saida/<nome>.html (gerados por gerar_politicas.py), troca cada style inline
por uma classe hfN, escreve assets/hf-policies.css, um snippet por política e um
template alternativo page.hf-<x>.liquid, para ver em /pages/contact?view=hf-<x>.
Saída: tema/instalar.sh (script para o theme_bash). Não editar os ficheiros gerados.
"""
import hashlib
import re
from pathlib import Path

BASE = Path(__file__).parent
SAIDA = BASE / "saida"
TEMA = BASE / "tema"

# ficheiro gerado -> sufixo do template no tema
PAGINAS = [
    ("shipping-policy", "hf-shipping", "/policies/shipping-policy"),
    ("refund-policy", "hf-refund", "/policies/refund-policy"),
    ("terms-of-service", "hf-terms", "/policies/terms-of-service"),
    ("privacy-policy", "hf-privacy", "/policies/privacy-policy"),
    ("contact-information", "hf-contact-info", "/policies/contact-information"),
    ("page-contact", "hf-support", None),
]

estilos = {}


def classe(estilo):
    # nome fixo, derivado do estilo: mudar um texto não renumera as classes de todos os ficheiros
    if estilo not in estilos:
        estilos[estilo] = "hf-" + hashlib.md5(estilo.encode()).hexdigest()[:6]
    return estilos[estilo]


def converter(html):
    html = re.sub(r"<!--.*?-->\s*", "", html, flags=re.S)
    return re.sub(r'style="([^"]*)"', lambda m: f'class="{classe(m.group(1))}"', html)


def main():
    TEMA.mkdir(exist_ok=True)
    partes = ["mkdir -p snippets templates assets"]
    for nome, sufixo, _ in PAGINAS:
        corpo = converter((SAIDA / f"{nome}.html").read_text())
        partes.append(f"cat > snippets/{sufixo}-policy.liquid <<'HFEOF'\n"
                      f"{{%- comment -%}}Gerado por politicas/montar_tema.py. Nao editar a mao.{{%- endcomment -%}}\n"
                      f"{corpo}\nHFEOF")
        tpl = ("{{ 'hf-policies.css' | asset_url | stylesheet_tag }}\n"
               "{%- render 'hf-policy-fonts' -%}\n"
               f"{{%- capture hf_html -%}}{{%- render '{sufixo}-policy' -%}}{{%- endcapture -%}}\n"
               "<div class=\"container hf-pol\">{%- render 'hf-policy-links', html: hf_html -%}</div>")
        partes.append(f"cat > templates/page.{sufixo}.liquid <<'HFEOF'\n{tpl}\nHFEOF")

    # links das políticas apontam para as pré-visualizações enquanto não estão escritas na loja
    trocas = "".join(
        f" | replace: '\"{url}\"', '\"/pages/contact?view={suf}\"'"
        for _, suf, url in PAGINAS if url)
    partes.append("cat > snippets/hf-policy-links.liquid <<'HFEOF'\n"
                  "{%- comment -%}Pre-visualizacao: troca os links /policies/ pelas paginas hf-. Gerado por montar_tema.py.{%- endcomment -%}\n"
                  f"{{{{ html{trocas} }}}}\nHFEOF")
    partes.append("cat > snippets/hf-policy-fonts.liquid <<'HFEOF'\n"
                  "<style>\n"
                  "{%- for w in (4..8) -%}{%- assign peso = w | times: 100 | append: '' -%}"
                  "{%- assign f = settings.heading_font | font_modify: 'weight', peso -%}"
                  "{%- if f -%}{{ f | font_face: font_display: 'swap' }}{%- endif -%}{%- endfor -%}\n"
                  "</style>\nHFEOF")

    css = ["/* Homefy · politicas · gerado por politicas/montar_tema.py · nao editar a mao */",
           ".hf-pol{padding-top:24px;padding-bottom:48px}",
           ".hf-pol p,.hf-pol ul,.hf-pol ol,.hf-pol h2,.hf-pol h3,.hf-pol table{margin-top:0}",
           ".hf-pol ul,.hf-pol ol{padding-left:20px}",
           ".hf-pol table{width:100%;border-collapse:collapse}"]
    for estilo, cls in estilos.items():
        css.append(f".hf-pol .{cls}{{{estilo}}}")
    # o fundo das páginas do tema é cinza-claro (≈ mist): o conteúdo vai numa folha branca
    css += [".hf-pol.container>div{background-color:#FFFFFF;border-radius:20px;padding:16px 16px 28px 16px}",
            "@media (min-width:750px){.hf-pol.container>div{padding:28px 32px 36px 32px}}"]
    partes.append("cat > assets/hf-policies.css <<'HFEOF'\n" + "\n".join(css) + "\nHFEOF")
    partes.append("ls -la snippets/hf-* templates/page.hf-* assets/hf-policies.css")
    script = "\n".join(partes) + "\n"
    (TEMA / "instalar.sh").write_text(script)
    print(len(estilos), "classes ·", len(script), "bytes")


if __name__ == "__main__":
    main()
