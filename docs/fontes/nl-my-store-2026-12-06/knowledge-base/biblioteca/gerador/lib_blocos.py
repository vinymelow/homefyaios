"""
lib_blocos.py · Homefy · v3 05/12/2026

O HTML de cada bloco da biblioteca (biblioteca/blocos.md). Um bloco = uma função
hbXX(dados, ctx) que devolve uma <table> a width:100%;max-width:600px, com estilos
inline e colunas em %. Todos os blocos sem imagem à largura toda terminam com a
linha 600 x 1 (D24).

v3 (D36, 05/12/2026): cores do brand book v1.0 (claude/marca-brandbook.md).
Navy #1E2D7D, navy deep #131C52, mist #F3F5F6; botão verde do logotipo #66BF01
com texto ink #1A1A1A (7,5:1); promoção #B42318. Substitui a v2 (D34).
v3.1 (D39, D40): envio grátis a partir de $9; HB09 ganha a variante `fotos`.
v3.2 (D41): HB07 ficha aceita `imagem: false` (ficha sem foto, para avisos).

Regra: quando um padrão muda, muda-se aqui e regeneram-se todos os templates
(montar_templates.py) no mesmo chat. Nunca se corrige só o email da vez.

Campos em falta saem como "[A PREENCHER] ...", para se verem no preview.
"""

from html import escape

VERSAO = "v3.3 05/12/2026"

# Tokens (claude/marca-brandbook.md §2.1, brand book v1.0 · 12/2026; marca-tokens.json v3; D36)
# Email (§2.2): hero branco sobre navy deep · corpo ink sobre branco · botão ink sobre verde · rodapé navy sobre mist.
C = {
    "surface": "#FFFFFF",       # white: corpo do email, cartões
    "mist": "#F3F5F6",          # fundo, faixas, rodapé
    "ink": "#1A1A1A",           # texto corrido (15,9:1 em mist)
    "muted": "#5E6573",         # texto secundário (5,9:1 em branco)
    "navy": "#1E2D7D",          # header, títulos, links, preços, ícones (11,1:1 em mist)
    "navy_deep": "#131C52",     # hero
    "on_navy": "#FFFFFF",       # 12,2:1
    "periwinkle": "#A3AFEF",    # texto claro e arcos sobre navy deep (7,6:1)
    "green": "#66BF01",         # botão principal, acentos; nunca texto em claro
    "on_green": "#1A1A1A",      # 7,5:1; nunca branco sobre verde (2,3:1)
    "green_ink": "#3B7300",     # texto verde em fundo claro (5,8:1)
    "sale": "#B42318",          # preço em promoção, sempre com o antigo riscado
    "star": "#FFBD00",          # estrelas, só com avaliações reais
    "line": "#E1E3E4",          # filetes (tema da loja)
}
FONT = "Montserrat,'Helvetica Neue',Helvetica,Arial,sans-serif"
LOJA = "https://homefyshop.online"

# Imagens da biblioteca Klaviyo TJT57f (biblioteca/imagens.md, lidas a 03/12/2026)
# Ícones dos badges em navy #1E2D7D (Lucide 1,75 px, brand book 2.13), subidos a 05/12/2026 (D42).
IMG = {
    "header_logo": "https://cdn.klaviyomail.com/company/TJT57f/images/b2e55530-a1d5-4768-b36d-4460d6d7eac6.png",  # fundo claro (v1)
        "header_logo_dark": "https://cdn.klaviyomail.com/company/TJT57f/images/7f6e206b-b5f6-49b0-bded-1296f4f3b8a8.png",  # homefy-logo-fundo-escuro-280, subido a 05/12/2026
    "footer_logo": "https://cdn.klaviyomail.com/company/TJT57f/images/72809c71-0dc5-4d66-ba05-b99e30c47c54.png",
    "badge_shipping": "https://cdn.klaviyomail.com/company/TJT57f/images/86f7a0ae-b675-42d6-8630-d92422747eef.png",
    "badge_tracking": "https://cdn.klaviyomail.com/company/TJT57f/images/922409e6-064a-44e1-b1da-1139343d79fa.png",
    "badge_secure": "https://cdn.klaviyomail.com/company/TJT57f/images/9defcfb0-c265-494b-8f2b-0349e83e43a2.png",
    "badge_support": "https://cdn.klaviyomail.com/company/TJT57f/images/b6a329ab-fda9-4a3b-96b5-36907cbeb2f4.png",
}

# Linha 600 x 1: URL do Klaviyo da Homefy ainda não existe (biblioteca/blocos.md §5)
SPACER_KLAVIYO = "https://cdn.klaviyomail.com/company/TJT57f/images/397776e3-88d1-410c-8712-1f26752ec10f.png"  # homefy-spacer-600x1, subido a 05/12/2026
# GIF transparente 1x1 só para os previews no navegador
SPACER_PREVIEW = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

# Factos fixos (envio/configuracao.md §3 e §4, lidos a 03/12/2026; reler antes de cada envio)
CONTACTO = "send@homefyshop.online"
MORADA = "Homefy · RONISOFT IT EXPRESS LLC · 1279 Beaulieu Dr, Bay Point, CA 94565, United States"
FRASE_ENVIO = "Free shipping on orders of $9 or more."

# Territórios (marca-identidade.md). Coleções não existem no Shopify a 04/12/2026 (HB14)
TERRITORIOS = ["Organize", "Comfort", "Care", "Little joys"]


def P(texto):
    """Marcador de campo por preencher."""
    return f"[A PREENCHER] {texto}"


def v(d, chave, por_omissao):
    """Valor de um campo, escapado; se faltar, o marcador."""
    val = d.get(chave)
    if val in (None, ""):
        return escape(P(por_omissao))
    return escape(str(val))


def url(d, chave, por_omissao):
    val = d.get(chave)
    return escape(str(val)) if val else escape(P(por_omissao))


def comentario(bid, nome):
    return f"<!-- BLOCO {bid} · {nome} · Homefy {VERSAO} -->\n"


def abre(bg=C["surface"], extra=""):
    return (f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
            f'style="width:100%;max-width:600px;margin:0 auto;background-color:{bg};{extra}">\n')


def linha_600(ctx):
    src = ctx.get("spacer", SPACER_KLAVIYO)
    return ('  <tr><td style="padding:0;line-height:1px;font-size:1px;">'
            f'<img src="{src}" width="600" height="1" alt="" '
            'style="display:block;width:100%;max-width:600px;height:1px;border:0;"></td></tr>\n')


def fecha(ctx, com_linha=True):
    return (linha_600(ctx) if com_linha else "") + "</table>\n"


def txt(size, lh, weight=400, color=None, extra=""):
    color = color or C["ink"]
    return (f"font-family:{FONT};font-size:{size}px;line-height:{lh}px;"
            f"font-weight:{weight};color:{color};{extra}")


EYEBROW = lambda: txt(12, 16, 700, C["navy"], "letter-spacing:1.2px;text-transform:uppercase;")


def botao(texto, link, align="center"):
    return (f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="{align}" style="margin:0 auto;"><tr>'
            f'<td align="center" bgcolor="{C["green"]}" style="border-radius:12px;background-color:{C["green"]};">'
            f'<a href="{link}" target="_blank" style="display:inline-block;padding:14px 32px;'
            f'{txt(16, 20, 600, C["on_green"])}text-decoration:none;border-radius:12px;">{texto}</a>'
            '</td></tr></table>')


def check():
    return (f'<div style="width:22px;height:22px;line-height:22px;border-radius:11px;background-color:{C["navy"]};'
            f'text-align:center;{txt(13, 22, 800, C["on_navy"])}">&#10003;</div>')


def preco_html(d, size=20):
    """Preço do dia; riscado só se vier preco_riscado (compareAtPrice > price, lido no Shopify)."""
    preco = v(d, "preco", "$0.00")
    riscado = d.get("preco_riscado")
    if riscado:
        return (f'<span style="{txt(size, size + 6, 800, C["sale"])}">{preco}</span>'
                f'&nbsp;&nbsp;<span style="{txt(size - 4, size + 6, 400, C["muted"], "text-decoration:line-through;")}">{escape(str(riscado))}</span>')
    return f'<span style="{txt(size, size + 6, 800, C["navy"])}">{preco}</span>'


# ---------------------------------------------------------------- HB01
def hb01(d, ctx):
    """Barra do logotipo: navy com a versão fundo escuro (brand book 2.4.4 e 2.14.6)."""
    return (comentario("HB01", "Barra do logotipo · navy (Universal Content, era H01)") + abre(C["navy"]) +
            '  <tr><td align="center" style="padding:24px 24px 22px 24px;">'
            f'<a href="{LOJA}" target="_blank" style="text-decoration:none;">'
            f'<img src="{IMG["header_logo_dark"]}" width="140" height="43" alt="Homefy" '
            'style="display:block;width:140px;max-width:140px;height:auto;border:0;outline:none;"></a></td></tr>\n' +
            fecha(ctx))


# ---------------------------------------------------------------- HB02
def hb02(d, ctx):
    variante = d.get("variante", "foto")
    medida = "1200x800 (3:2), sem texto" if variante == "foto" else "1200x1250, título em Light maiúsculas desenhado (compor_hero.py)"
    alt = v(d, "alt", "alt (no composto: o título palavra por palavra)")
    return (comentario("HB02", f"Hero · variante {variante} · {medida}") + abre() +
            f'  <tr><td style="padding:0;"><a href="{url(d, "link", "link do produto ou coleção")}" target="_blank">'
            f'<img src="{url(d, "imagem", "hero " + medida)}" width="600" alt="{alt}" '
            'style="display:block;width:100%;max-width:600px;height:auto;border:0;"></a></td></tr>\n' +
            fecha(ctx, com_linha=False))


# ---------------------------------------------------------------- HB03
def hb03(d, ctx):
    s = comentario("HB03", "Introdução") + abre()
    if d.get("eyebrow", True):
        eb = d.get("eyebrow") if isinstance(d.get("eyebrow"), str) else P("eyebrow")
        s += f'  <tr><td align="center" style="padding:40px 32px 8px 32px;{EYEBROW()}">{escape(eb)}</td></tr>\n'
    s += (f'  <tr><td align="center" style="padding:0 32px 12px 32px;{txt(30, 36, 800, C["navy"])}">{v(d, "titulo", "Headline")}</td></tr>\n'
          f'  <tr><td align="center" style="padding:0 32px 32px 32px;{txt(16, 26)}">{v(d, "texto", "One to three sentences. The first links to the hero.")}</td></tr>\n')
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB04
def hb04(d, ctx):
    s = comentario("HB04", "Produto único") + abre()
    if d.get("imagem"):
        s += (f'  <tr><td align="center" style="padding:16px 32px 0 32px;"><a href="{url(d, "link", "link")}" target="_blank">'
              f'<img src="{escape(d["imagem"])}" width="420" alt="{v(d, "alt", "Product title (Shopify)")}" '
              'style="display:block;width:70%;max-width:420px;height:auto;border:0;border-radius:12px;margin:0 auto;"></a></td></tr>\n')
    s += (f'  <tr><td align="center" style="padding:24px 32px 4px 32px;{txt(20, 26, 700)}">{v(d, "nome", "Product title (Shopify)")}</td></tr>\n'
          f'  <tr><td align="center" style="padding:0 32px 16px 32px;">{preco_html(d)}</td></tr>\n'
          f'  <tr><td align="center" style="padding:0 32px 12px 32px;">{botao(v(d, "botao", "Shop the product"), url(d, "link", "link do produto"))}</td></tr>\n')
    nota = d.get("nota", P("In the box: ... (opcional)"))
    if nota:
        s += f'  <tr><td align="center" style="padding:4px 32px 32px 32px;{txt(14, 20, 400, C["muted"])}">{escape(nota)}</td></tr>\n'
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB05
def _cartao_produto(p):
    link = url(p, "link", "link")
    return (f'<a href="{link}" target="_blank"><img src="{url(p, "imagem", "foto 600x600")}" width="252" alt="{v(p, "alt", "Product title")}" '
            'style="display:block;width:100%;max-width:252px;height:auto;border:0;border-radius:12px;"></a>'
            f'<div style="padding:12px 4px 0 4px;{txt(15, 21, 700)}">{v(p, "nome", "Product title (Shopify)")}</div>'
            f'<div style="padding:4px 4px 0 4px;">{preco_html(p, 16)}</div>'
            f'<a href="{link}" target="_blank" style="display:inline-block;padding:14px 4px;'
            f'{txt(14, 18, 700, C["navy"], "text-decoration:underline;")}">Shop now</a>')


def hb05(d, ctx):
    produtos = d.get("produtos") or [{} for _ in range(d.get("n", 4))]
    if len(produtos) % 2:
        raise ValueError("HB05: número de produtos tem de ser par (2 ou 4)")
    s = comentario("HB05", f"Grelha 2 x 2 · {len(produtos)} produtos") + abre()
    if d.get("titulo"):
        s += f'  <tr><td align="center" style="padding:32px 32px 0 32px;{txt(20, 26, 700, C["navy"])}">{escape(d["titulo"])}</td></tr>\n'
    s += '  <tr><td style="padding:16px 24px 16px 24px;">\n    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">\n'
    for i in range(0, len(produtos), 2):
        s += '      <tr>'
        for p in produtos[i:i + 2]:
            s += f'<td width="50%" valign="top" style="width:50%;padding:8px;">{_cartao_produto(p)}</td>'
        s += '</tr>\n'
    s += '    </table>\n  </td></tr>\n'
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB06
def hb06(d, ctx):
    variante = d.get("variante", "lista")
    imagem = url(d, "imagem", "segunda foto do produto (Shopify ou fornecedor)")
    alt = v(d, "alt", "alt da foto")
    s = comentario("HB06", f"Foto + lista · formato {'A' if variante == 'lista' else 'C'}") + abre()
    if variante == "colunas":
        itens = d.get("itens") or [P("item")] * 3
        if d.get("itens") and (len(itens) > 3 or any(len(str(i).split()) > 4 for i in itens)):
            raise ValueError("HB06 colunas: no máximo 3 itens de 2 a 4 palavras; usar a variante lista")
        lista = "".join(
            f'<tr><td width="32" valign="top" style="width:32px;padding:6px 0;">{check()}</td>'
            f'<td valign="top" style="padding:6px 0;{txt(15, 22, 700)}">{escape(str(i))}</td></tr>' for i in itens)
        s += (f'  <tr><td style="padding:32px 32px 8px 32px;" align="center">{txt_titulo(d)}</td></tr>\n'
              '  <tr><td style="padding:8px 24px 32px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
              f'<td width="50%" valign="middle" style="width:50%;padding:8px;"><img src="{imagem}" width="268" alt="{alt}" '
              'style="display:block;width:100%;max-width:268px;height:auto;border:0;border-radius:12px;"></td>'
              f'<td width="50%" valign="middle" style="width:50%;padding:8px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0">{lista}</table></td>'
              '</tr></table></td></tr>\n')
        return s + fecha(ctx)
    itens = d.get("itens") or [{} for _ in range(4)]
    titulo = txt_titulo(d, "Why you'll like it")
    s += (f'  <tr><td align="center" style="padding:32px 32px 0 32px;"><img src="{imagem}" width="378" alt="{alt}" '
          'style="display:block;width:70%;max-width:378px;height:auto;border:0;border-radius:12px;margin:0 auto;"></td></tr>\n'
          f'  <tr><td align="center" style="padding:24px 32px 8px 32px;">{titulo}</td></tr>\n')
    for it in itens:
        s += (f'  <tr><td align="center" style="padding:6px 32px;">'
              f'<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;"><tr>'
              f'<td align="center" style="padding-bottom:6px;">{check()}</td></tr><tr>'
              f'<td align="center" style="{txt(15, 21)}"><span style="font-weight:700;">{v(it, "titulo", "Benefit title")}</span><br>'
              f'<span style="color:{C["muted"]};">{v(it, "detalhe", "Benefit detail from the product page")}</span></td></tr></table></td></tr>\n')
    s += '  <tr><td style="padding:0 0 24px 0;"></td></tr>\n'
    return s + fecha(ctx)


def txt_titulo(d, por_omissao="Section title"):
    t = d.get("titulo") or P(por_omissao)
    return f'<span style="{txt(20, 26, 700, C["navy"])}">{escape(t)}</span>'


# ---------------------------------------------------------------- HB07
def hb07(d, ctx):
    variante = d.get("variante", "ficha")
    if variante == "cartoes":
        itens = d.get("itens") or [{} for _ in range(4)]
        if len(itens) not in (2, 4):
            raise ValueError("HB07 cartoes: 2 ou 4 itens")
        s = comentario("HB07", "Ficha · variante cartões (números-chave)") + abre()
        s += '  <tr><td style="padding:8px 26px 24px 26px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">\n'
        for i in range(0, len(itens), 2):
            s += "    <tr>"
            for it in itens[i:i + 2]:
                s += (f'<td width="50%" valign="top" style="width:50%;padding:6px;"><div style="background-color:{C["mist"]};'
                      f'border-radius:12px;padding:16px 8px;text-align:center;"><div style="{txt(26, 30, 800, C["navy"], "word-break:break-word;overflow-wrap:anywhere;")}">{v(it, "valor", "valor")}</div>'
                      f'<div style="padding-top:4px;{txt(14, 18, 400, C["muted"], "word-break:break-word;overflow-wrap:anywhere;")}">{v(it, "rotulo", "label")}</div></div></td>')
            s += "</tr>\n"
        s += "  </table></td></tr>\n"
        return s + fecha(ctx)
    linhas = d.get("linhas") or [{} for _ in range(4)]
    sem_foto = d.get("imagem") is False
    s = comentario("HB07", "Ficha sem foto (datas, factos de serviço)" if sem_foto else "Foto + ficha · formato B") + abre()
    if not sem_foto:
        s += (f'  <tr><td align="center" style="padding:32px 32px 0 32px;"><img src="{url(d, "imagem", "foto do produto")}" width="378" '
              f'alt="{v(d, "alt", "alt da foto")}" style="display:block;width:70%;max-width:378px;height:auto;border:0;border-radius:12px;margin:0 auto;"></td></tr>\n')
    s += (f'  <tr><td align="center" style="padding:{"8px" if sem_foto else "24px"} 32px 8px 32px;">{txt_titulo(d, "The details")}</td></tr>\n'
          f'  <tr><td style="padding:8px 32px 32px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
          f'style="width:100%;background-color:{C["mist"]};border-radius:12px;">\n')
    for ln in linhas:
        s += (f'    <tr><td width="40%" valign="top" style="width:40%;padding:12px 8px 12px 16px;border-bottom:1px solid {C["line"]};{txt(14, 20, 700)}">{v(ln, "rotulo", "Label")}</td>'
              f'<td width="60%" valign="top" style="width:60%;padding:12px 16px 12px 8px;border-bottom:1px solid {C["line"]};{txt(14, 20)}">{v(ln, "valor", "Value from the product page")}</td></tr>\n')
    s += "  </table></td></tr>\n"
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB08
def hb08(d, ctx):
    s = comentario("HB08", "Problema -> solução") + abre()
    if d.get("imagens"):
        a, b = d["imagens"]
        cel = lambda im, rot, frase: (
            f'<td width="50%" valign="top" style="width:50%;padding:8px;"><img src="{escape(im["src"])}" width="268" alt="{escape(im["alt"])}" '
            'style="display:block;width:100%;max-width:268px;height:auto;border:0;border-radius:12px;">'
            f'<div style="padding-top:10px;{EYEBROW()}">{rot}</div>'
            f'<div style="padding-top:4px;{txt(15, 22)}">{frase}</div></td>')
        s += ('  <tr><td style="padding:32px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
              + cel(a, "Before", v(d, "problema", "The problem in one sentence"))
              + cel(b, "After", v(d, "solucao", "The solution in one sentence")) + '</tr></table></td></tr>\n')
    else:
        s += (f'  <tr><td style="padding:32px 32px 32px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
              f'style="width:100%;background-color:{C["mist"]};border-radius:12px;">'
              f'<tr><td style="padding:20px 20px 8px 20px;{EYEBROW()}">The problem</td></tr>'
              f'<tr><td style="padding:0 20px 16px 20px;{txt(16, 24)}">{v(d, "problema", "The problem in one sentence")}</td></tr>'
              f'<tr><td style="padding:0 20px 8px 20px;{EYEBROW()}">The fix</td></tr>'
              f'<tr><td style="padding:0 20px 20px 20px;{txt(16, 24, 600)}">{v(d, "solucao", "The solution in one sentence")}</td></tr>'
              '</table></td></tr>\n')
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB09
def hb09(d, ctx):
    passos = d.get("passos") or [{} for _ in range(3)]
    if len(passos) != 3:
        raise ValueError("HB09: exatamente 3 passos")
    if d.get("variante") == "fotos":
        return _hb09_fotos(d, ctx, passos)
    s = comentario("HB09", "Passos") + abre()
    s += f'  <tr><td align="center" style="padding:32px 32px 8px 32px;">{txt_titulo(d, "How it works")}</td></tr>\n'
    for i, p in enumerate(passos, 1):
        s += (f'  <tr><td style="padding:8px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
              f'<td width="44" valign="top" style="width:44px;"><div style="width:32px;height:32px;line-height:32px;border-radius:16px;'
              f'background-color:{C["navy"]};text-align:center;{txt(15, 32, 800, C["on_navy"])}">{i}</div></td>'
              f'<td valign="top" style="{txt(15, 22)}"><span style="font-weight:700;">{v(p, "titulo", "Step title")}</span><br>'
              f'<span style="color:{C["muted"]};">{v(p, "texto", "One sentence")}</span></td></tr></table></td></tr>\n')
    s += '  <tr><td style="padding:0 0 24px 0;"></td></tr>\n'
    return s + fecha(ctx)


def _hb09_fotos(d, ctx, passos):
    """HB09 variante fotos (D40): cada passo com a sua foto (kits de produto *-step-1..3 na biblioteca
    do Klaviyo). Uma coluna, igual no desktop e no mobile: foto a 70% centrada, depois número + texto."""
    s = comentario("HB09", "Passos · variante fotos (kits *-step-N)") + abre()
    s += f'  <tr><td align="center" style="padding:32px 32px 8px 32px;">{txt_titulo(d, "How it works")}</td></tr>\n'
    for i, p in enumerate(passos, 1):
        s += (f'  <tr><td align="center" style="padding:16px 32px 0 32px;"><img src="{url(p, "imagem", f"foto do passo {i} (kit *-step-{i})")}" '
              f'width="378" alt="{v(p, "alt", f"alt do passo {i}")}" style="display:block;width:70%;max-width:378px;height:auto;'
              'border:0;border-radius:12px;margin:0 auto;"></td></tr>\n'
              f'  <tr><td align="center" style="padding:12px 32px 8px 32px;"><table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;"><tr>'
              f'<td align="center" style="padding-bottom:6px;"><div style="width:32px;height:32px;line-height:32px;border-radius:16px;margin:0 auto;'
              f'background-color:{C["navy"]};text-align:center;{txt(15, 32, 800, C["on_navy"])}">{i}</div></td></tr><tr>'
              f'<td align="center" style="{txt(15, 22)}"><span style="font-weight:700;">{v(p, "titulo", "Step title")}</span><br>'
              f'<span style="color:{C["muted"]};">{v(p, "texto", "One sentence")}</span></td></tr></table></td></tr>\n')
    s += '  <tr><td style="padding:0 0 24px 0;"></td></tr>\n'
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB10
def hb10(d, ctx):
    s = comentario("HB10", "Caixa de oferta") + abre()
    s += (f'  <tr><td style="padding:32px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
          f'style="width:100%;background-color:{C["mist"]};border:2px dashed {C["navy"]};border-radius:12px;">'
          f'<tr><td align="center" style="padding:24px 20px 8px 20px;{txt(20, 26, 700, C["navy"])}">{v(d, "titulo", "The offer, in plain words")}</td></tr>')
    if d.get("codigo", True):
        cod = d.get("codigo") if isinstance(d.get("codigo"), str) else P("CODE")
        s += (f'<tr><td align="center" style="padding:8px 20px;"><span style="display:inline-block;padding:10px 18px;background-color:{C["surface"]};'
              f'border-radius:6px;{txt(24, 30, 800, C["ink"], "letter-spacing:2px;")}">{escape(cod)}</span></td></tr>')
    s += (f'<tr><td align="center" style="padding:8px 20px 4px 20px;{txt(14, 20)}">{v(d, "condicoes", "Conditions: %, minimum, markets")}</td></tr>'
          f'<tr><td align="center" style="padding:0 20px 16px 20px;{txt(14, 20, 700)}">{v(d, "data_fim", "Ends Month DD at HH:MM (time zone)")}</td></tr>'
          f'<tr><td align="center" style="padding:0 20px 24px 20px;">{botao(v(d, "botao", "Shop the offer"), url(d, "link", "link"))}</td></tr>'
          '</table></td></tr>\n')
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB11
def hb11(d, ctx):
    s = comentario("HB11", "Avaliação real (nunca inventada)") + abre(C["mist"])
    s += (f'  <tr><td align="center" style="padding:32px 40px 8px 40px;{txt(14, 20, 700, C["navy"])}">{v(d, "estrelas", "5 out of 5 (da fonte)")}</td></tr>\n'
          f'  <tr><td align="center" style="padding:0 40px 12px 40px;{txt(18, 28, 600)}">&ldquo;{v(d, "texto", "Exact review text from the source")}&rdquo;</td></tr>\n'
          f'  <tr><td align="center" style="padding:0 40px 32px 40px;{txt(14, 20, 400, C["muted"])}">{v(d, "nome", "Name as shown")} · {v(d, "fonte", "Verified review on homefyshop.online")}</td></tr>\n')
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB12
def hb12(d, ctx):
    badges = [
        ("badge_shipping", "Free shipping", "On orders of $9 or more", None),
        ("badge_tracking", "Tracked delivery", "Tracking code on every order", None),
        ("badge_secure", "Secure checkout", "Encrypted payment", None),
        ("badge_support", "We're here to help", CONTACTO, f"mailto:{CONTACTO}"),
    ]
    cel = []
    for img, t, sub, link in badges:
        sub_html = (f'<a href="{link}" style="color:{C["navy"]};text-decoration:underline;">{sub}</a>' if link else sub)
        cel.append(f'<td width="50%" valign="top" style="width:50%;padding:12px 8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">'
                   f'<tr><td align="center" style="padding-bottom:8px;"><img src="{IMG[img]}" width="48" height="48" alt="" style="display:block;width:48px;height:48px;border:0;"></td></tr>'
                   f'<tr><td align="center" style="{txt(15, 20, 700, C["navy"])}">{t}</td></tr>'
                   f'<tr><td align="center" style="padding-top:4px;{txt(14, 20, 400, C["muted"])}">{sub_html}</td></tr></table></td>')
    s = comentario("HB12", "Factos de confiança (Universal Content, era V01) · factos relidos antes de cada envio") + abre(C["mist"])
    s += ('  <tr><td style="padding:24px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">'
          f'<tr>{cel[0]}{cel[1]}</tr><tr>{cel[2]}{cel[3]}</tr></table></td></tr>\n')
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB13
def hb13(d, ctx):
    s = comentario("HB13", "Botão") + abre()
    if d.get("frase"):
        s += f'  <tr><td align="center" style="padding:24px 32px 0 32px;{txt(16, 24)}">{escape(d["frase"])}</td></tr>\n'
    s += f'  <tr><td align="center" style="padding:20px 32px 32px 32px;">{botao(v(d, "texto", "Verb + what"), url(d, "link", "link"))}</td></tr>\n'
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB14
def hb14(d, ctx):
    links = d.get("links") or {}
    cel = ""
    for t in TERRITORIOS:
        href = escape(links.get(t) or f"[A CONFIRMAR] coleção {t}")
        cel += (f'<td width="25%" align="center" valign="middle" style="width:25%;padding:0 2px;">'
                f'<a href="{href}" target="_blank" style="display:inline-block;padding:14px 2px;'
                f'{txt(14, 18, 700, C["navy"], "text-decoration:underline;")}">{t}</a></td>')
    s = comentario("HB14", "Barra de territórios") + abre(extra=f"border-top:1px solid {C['line']};")
    s += (f'  <tr><td align="center" style="padding:20px 16px 4px 16px;{txt(12, 16, 700, C["muted"], "letter-spacing:1.2px;text-transform:uppercase;")}">Explore the shop</td></tr>\n'
          f'  <tr><td style="padding:0 12px 12px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>{cel}</tr></table></td></tr>\n')
    return s + fecha(ctx)


# ---------------------------------------------------------------- HB15
def hb15(d, ctx):
    link = lambda href, t: (f'<a href="{href}" target="_blank" style="color:{C["navy"]};text-decoration:underline;font-weight:700;'
                            f'display:inline-block;padding:12px 8px;">{t}</a>')
    s = comentario("HB15", "Rodapé (Universal Content, era R01)") + abre(C["mist"])
    s += (f'  <tr><td align="center" style="padding:32px 24px 8px 24px;border-top:1px solid {C["line"]};">'
          f'<a href="{LOJA}" target="_blank" style="text-decoration:none;"><img src="{IMG["footer_logo"]}" width="110" height="34" alt="Homefy" '
          'style="display:block;width:110px;max-width:110px;height:auto;border:0;"></a></td></tr>\n'
          f'  <tr><td align="center" style="padding:16px 24px 0 24px;{txt(14, 20)}">'
          + link(LOJA, "Shop") + link(LOJA + "/pages/track-your-order", "Track your order") + link(LOJA + "/pages/contact", "Contact us") +
          '</td></tr>\n'
          f'  <tr><td align="center" style="padding:8px 24px 0 24px;{txt(14, 20, 400, C["muted"])}">Questions? Write to '
          f'<a href="mailto:{CONTACTO}" style="color:{C["navy"]};text-decoration:underline;">{CONTACTO}</a></td></tr>\n'
          f'  <tr><td align="center" style="padding:16px 24px 0 24px;{txt(12, 18, 400, C["muted"])}">'
          f"You're receiving this email because you signed up at homefyshop.online.<br>{MORADA}</td></tr>\n"
          f'  <tr><td align="center" style="padding:12px 24px 32px 24px;{txt(12, 18, 400, C["muted"])}">'
          f'<a href="{{% unsubscribe_link %}}" style="color:{C["muted"]};text-decoration:underline;display:inline-block;padding:8px;">Unsubscribe</a> '
          f'<a href="{{% manage_preferences_link %}}" style="color:{C["muted"]};text-decoration:underline;display:inline-block;padding:8px;">Manage preferences</a>'
          '</td></tr>\n')
    return s + fecha(ctx)


BLOCOS = {
    "HB01": ("Barra do logotipo", hb01),
    "HB02": ("Hero", hb02),
    "HB03": ("Introdução", hb03),
    "HB04": ("Produto único", hb04),
    "HB05": ("Grelha 2 x 2", hb05),
    "HB06": ("Foto + lista", hb06),
    "HB07": ("Ficha / números-chave", hb07),
    "HB08": ("Problema -> solução", hb08),
    "HB09": ("Passos", hb09),
    "HB10": ("Caixa de oferta", hb10),
    "HB11": ("Avaliação real", hb11),
    "HB12": ("Factos de confiança", hb12),
    "HB13": ("Botão", hb13),
    "HB14": ("Barra de territórios", hb14),
    "HB15": ("Rodapé", hb15),
}


def documento(corpo, titulo="Homefy", preheader=None):
    """Envolve os blocos num documento de email. O preheader tem de ser igual ao preview text da campanha (H12)."""
    pre = escape(preheader) if preheader else escape(P("preview text (igual ao da campanha)"))
    return ('<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            f'<title>{escape(titulo)}</title></head>\n'
            f'<body style="margin:0;padding:0;background-color:{C["mist"]};">\n'
            f'<div style="display:none;max-height:0;overflow:hidden;">{pre}</div>\n'
            + corpo + "\n</body></html>\n")
