#!/usr/bin/env python3
"""Emails dos flows da Homefy, na identidade v3 (brand book v1.0, D36) · D42, 05/12/2026.

Cada email = HB01 + corpo do flow + HB12 + HB15 (lib_blocos). O corpo usa as variáveis do Klaviyo
(preço e produto dinâmicos, biblioteca/blocos.md §5). Copy dos 8 emails existentes: relido no Klaviyo
a 05/12/2026 e mantido palavra por palavra. Emails novos: copy [NOVO], sem oferta, prazo nem preço fixo.

Uso: python3 montar_flows.py [--render]   -> biblioteca/flows-v3/<codigo>.html e -preview.html
"""
import sys
from pathlib import Path
import lib_blocos as L

C, txt = L.C, L.txt
SAIDA = Path(__file__).resolve().parent.parent / "flows-v3"
LOJA = L.LOJA
ROOMS = [("Bedroom", "/collections/bedroom"), ("Kitchen", "/collections/kitchen"),
         ("Bathroom", "/collections/bathroom"), ("Storage &amp; Org", "/collections/storage-org")]


def intro(eyebrow, titulo, texto, pad_fim=24):
    return (f'  <tr><td align="center" style="padding:40px 32px 8px 32px;{L.EYEBROW()}">{eyebrow}</td></tr>\n'
            f'  <tr><td align="center" style="padding:0 32px 12px 32px;{txt(30, 36, 800, C["navy"])}">{titulo}</td></tr>\n'
            f'  <tr><td align="center" style="padding:0 32px {pad_fim}px 32px;{txt(16, 24)}">{texto}</td></tr>\n')


def nota(texto, pad="0 32px 40px 32px"):
    return f'  <tr><td align="center" style="padding:{pad};{txt(14, 20, 400, C["muted"])}">{texto}</td></tr>\n'


def btn(texto, link, pad="8px 32px 16px 32px"):
    return f'  <tr><td align="center" style="padding:{pad};">{L.botao(texto, link)}</td></tr>\n'


def itens(detalhe):
    """Linhas do carrinho ou da encomenda (event.extra.line_items)."""
    return ('  <tr><td style="padding:0 32px 8px 32px;">'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-top:1px solid {C["line"]};">'
            '<tr><td style="height:16px;line-height:16px;font-size:0;">&nbsp;</td></tr>{% for item in event.extra.line_items %}'
            '<tr><td style="padding:0 0 16px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>'
            '<td width="96" valign="top" style="width:96px;"><img src="{{ item.product.images.0.src }}" width="96" height="96" alt="{{ item.product.title }}" '
            'style="display:block;width:96px;height:96px;object-fit:cover;border:0;border-radius:12px;"></td>'
            f'<td valign="middle" style="padding-left:16px;{txt(15, 21)}"><span style="font-weight:700;">{{{{ item.product.title }}}}</span><br>{detalhe}</td>'
            '</tr></table></td></tr>{% endfor %}</table></td></tr>\n')


QTD_PRECO = f'<span style="font-size:14px;color:{C["muted"]};">Qty {{{{ item.quantity }}}} · ${{{{ item.line_price|floatformat:2 }}}}</span>'
QTD = f'<span style="font-size:14px;color:{C["muted"]};">Qty {{{{ item.quantity }}}}</span>'
REVIEW = (f'<a href="{LOJA}/products/{{{{ item.product.handle }}}}#viva-reviews-container-div" target="_blank" '
          f'style="display:inline-block;padding:10px 0;font-size:14px;font-weight:700;color:{C["navy"]};text-decoration:underline;">Write a review</a>')


def caixa(linhas):
    return ('  <tr><td style="padding:8px 32px 8px 32px;">'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:{C["mist"]};border-radius:12px;">'
            + linhas + '</table></td></tr>\n')


def passo(n, titulo, texto):
    return ('<tr><td width="44" valign="top" style="width:44px;padding:12px 0 8px 20px;">'
            f'<div style="width:28px;height:28px;line-height:28px;border-radius:14px;background-color:{C["navy"]};text-align:center;{txt(14, 28, 800, C["on_navy"])}">{n}</div></td>'
            f'<td valign="top" style="padding:12px 20px 8px 8px;{txt(15, 21)}"><span style="font-weight:700;">{titulo}</span><br>'
            f'<span style="font-size:14px;color:{C["muted"]};">{texto}</span></td></tr>')


def rooms():
    cel = lambda n, h: (f'<td width="50%" style="width:50%;padding:6px;"><a href="{LOJA}{h}" target="_blank" style="display:block;padding:20px 12px;'
                        f'border:2px solid {C["line"]};border-radius:12px;background-color:{C["surface"]};{txt(16, 20, 700, C["navy"])}'
                        f'text-decoration:none;text-align:center;">{n} &rarr;</a></td>')
    return ('  <tr><td style="padding:0 26px 16px 26px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">'
            f'<tr>{cel(*ROOMS[0])}{cel(*ROOMS[1])}</tr><tr>{cel(*ROOMS[2])}{cel(*ROOMS[3])}</tr></table></td></tr>\n')


def link(texto, href):
    return f'<a href="{href}" target="_blank" style="color:{C["navy"]};text-decoration:underline;">{texto}</a>'


def produto_catalogo(botao_txt):
    """Produto do evento (Viewed Product, Added to Cart), lido no catálogo no envio. Sem preço: variável não verificada."""
    return ('  <tr><td align="center" style="padding:8px 32px 20px 32px;"><a href="{{ catalog_item.url }}" target="_blank">'
            '<img src="{{ catalog_item.featured_image.full.src }}" width="536" alt="{{ catalog_item.title }}" '
            'style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:12px;"></a></td></tr>\n'
            f'  <tr><td align="center" style="padding:0 32px 16px 32px;{txt(20, 26, 800, C["navy"])}">{{{{ catalog_item.title }}}}</td></tr>\n'
            + btn(botao_txt, "{{ catalog_item.url }}", "0 32px 24px 32px"))


TRACK = link("Track your order", LOJA + "/pages/track-your-order")
DEVOLUCOES = link("returns policy", LOJA + "/policies/refund-policy")
# Prazos das políticas (D45, politicas/gerar_politicas.py): mudar lá e aqui ao mesmo tempo
PREPARO = "1 to 3 business days"
PRIORITY = "12 to 24 hours"
ENTREGA = "5 to 20 business days"
ENVIO = L.FRASE_ENVIO

# codigo: (titulo, preheader, comentario, corpo, antes, depois)
EMAILS = {
    "w01": ("Here's your 10% off", "Use your code within 14 days. " + ENVIO, "W01 · Boas-vindas 1 · código",
            intro("Welcome to Homefy", "Here's your 10% off", "Thanks for joining the list. Use this code at checkout to take 10% off your first order.") +
            '  <tr><td align="center" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:360px;">'
            f'<tr><td align="center" style="padding:18px 16px;background-color:{C["mist"]};border:2px dashed {C["navy"]};border-radius:12px;'
            f'{txt(24, 30, 800, C["navy"], "letter-spacing:2px;")}">HOMEFY10</td></tr></table></td></tr>\n' +
            nota("Valid for 14 days. One use per customer.", "12px 32px 24px 32px") + btn("Start shopping", LOJA, "0 32px 40px 32px")),
    "c01": ("Still thinking it over?", "Your picks are saved. " + ENVIO, "C01 · Checkout abandonado 2 h",
            intro("Your cart is saved", "Still thinking it over?", "You left a few things in your cart. They're saved and ready when you are.") +
            itens(QTD_PRECO) + btn("Return to checkout", "{{ event.extra.responsive_checkout_url }}") +
            nota("Questions about an item? Reply to this email and we'll help.")),
    "c02": ("Your picks are waiting", "Pick up where you left off. " + ENVIO, "C02 · Checkout abandonado 24 h",
            intro("Still in your cart", "Your picks are waiting", "Your cart is still saved. Pick up right where you left off.") +
            itens(QTD_PRECO) + btn("Complete my order", "{{ event.extra.responsive_checkout_url }}") +
            nota("Questions about an item? Reply to this email and we'll help.")),
    "p01": ("Thank you for your order", "Here's what happens next with your Homefy order.", "P01 · Pós-compra · obrigado",
            intro("Order received", "Thank you for your order", "We've received your order and we're getting it ready. Here's what you picked.") +
            itens(QTD_PRECO) +
            caixa(f'<tr><td colspan="2" style="padding:20px 20px 4px 20px;{txt(18, 24, 800, C["navy"])}">What happens next</td></tr>' +
                  passo(1, "We get your order ready", f"It ships within {PREPARO}, or within {PRIORITY} with Priority Shipping.") +
                  passo(2, "You get your tracking code", "When your order ships, we'll email you a tracking code.") +
                  passo(3, "It arrives at your door", f"Delivery usually takes {ENTREGA} after it ships. Follow it anytime on our {TRACK} page.") +
                  '<tr><td colspan="2" style="height:12px;line-height:12px;font-size:0;">&nbsp;</td></tr>') +
            btn("View order status", "{{ event.extra.order_status_url }}", "24px 32px 16px 32px") +
            nota(f"Changed your mind? You have 30 days from delivery to return an item. See our {DEVOLUCOES}.", "0 32px 12px 32px") +
            nota("Questions about your order? Reply to this email and we'll help.")),
    "p02": ("More ideas for your home", "Explore Bedroom, Kitchen, Bathroom and more. " + ENVIO, "P02 · Pós-compra · mais ideias",
            intro("Thanks for being a customer", "More ideas for your home", "Find more practical pieces for every room in your home.") +
            rooms() + btn("Shop all products", LOJA + "/collections/all-products") + nota(ENVIO)),
    "t01": ("Your order is on its way", "Here's your tracking code to follow your Homefy order.", "T01 · Rastreio · encomenda enviada",
            intro("Order shipped", "Your order is on its way", "Your order has shipped. Here's your tracking code so you can follow it.") +
            caixa('<tr><td colspan="2" style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>' +
                  "".join(f'<tr><td width="40%" style="width:40%;padding:6px 20px;{txt(14, 20, 400, C["muted"])}">{r}</td>'
                          f'<td style="padding:6px 20px 6px 0;{txt(15, 21, 700)}word-break:break-all;">{val}</td></tr>'
                          for r, val in [("Order", "#{{ event.extra.order_number }}"),
                                         ("Carrier", '{{ event.extra.fulfillments.0.tracking_company|default:"See tracking page" }}'),
                                         ("Tracking code", '{{ event.extra.fulfillments.0.tracking_number|default:"Available on your order status page" }}'),
                                         ("Estimated delivery", f"{ENTREGA} after shipping")]) +
                  '<tr><td colspan="2" style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>').replace("8px 32px 8px 32px", "0 32px 8px 32px") +
            btn("Track your order", "{% if event.extra.fulfillments.0.tracking_url %}{{ event.extra.fulfillments.0.tracking_url }}{% else %}{{ event.extra.order_status_url }}{% endif %}", "24px 32px 8px 32px") +
            nota(f"You can also check it anytime on our {TRACK} page.", "0 32px 24px 32px") +
            f'  <tr><td align="center" style="padding:8px 32px 12px 32px;{txt(18, 24, 800, C["navy"])}">What\'s in this shipment</td></tr>\n' +
            itens(QTD) +
            nota(f"If something isn't right when it arrives, we'll make it right. See our {DEVOLUCOES}.", "8px 32px 12px 32px") +
            nota("Questions about your delivery? Reply to this email and we'll help.")),
    "pv01": ("How's your order?", "Tell us what you think in a quick review.", "PV01 · Pós-venda · pedido de avaliação",
             intro("How did we do?", "How's your order?", "We hope you're enjoying your order. Tell us what you think in a quick review. It helps other shoppers choose.") +
             btn("Review your order", LOJA + "/products/{{ event.extra.line_items.0.product.handle }}#viva-reviews-container-div", "0 32px 24px 32px") +
             itens(REVIEW) +
             caixa(f'<tr><td style="padding:20px 20px 4px 20px;{txt(18, 24, 800, C["navy"])}">Something not right?</td></tr>'
                   f'<tr><td style="padding:4px 20px 20px 20px;{txt(15, 21)}">Reply to this email and tell us what happened. We read every message and we\'ll help.</td></tr>') +
             nota("Thanks for shopping with Homefy.", "16px 32px 40px 32px")),
    "bis01": ("Good news, it's back", "The item you asked about is available again.", "BIS01 · Back in stock",
              intro("Back in stock", "Good news, it's back", "You asked us to let you know when this item was available again. It's back in stock now.", 16) +
              '  <tr><td align="center" style="padding:8px 32px 20px 32px;"><img src="{{ catalog_item.variant.featured_image.full.src|default:catalog_item.featured_image.full.src }}" width="536" alt="{{ catalog_item.title }}" '
              'style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:12px;"></td></tr>\n'
              f'  <tr><td align="center" style="padding:0 32px 4px 32px;{txt(20, 26, 800, C["navy"])}">{{{{ catalog_item.title }}}}</td></tr>\n'
              f'  <tr><td align="center" style="padding:0 32px 16px 32px;{txt(18, 24, 800, C["navy"])}">{{% currency_format catalog_item.variant.price|floatformat:2 %}}</td></tr>\n' +
              btn("Shop now", "{{ catalog_item.url }}?variant={{ catalog_item.variant.id }}", "0 32px 24px 32px") +
              nota("You're getting this email because you asked to be notified when this item was back in stock."),
              "{% catalog event.VariantId integration='shopify' %}\n", "{% endcatalog %}\n"),
    # ---- novos (D42)
    "w02": ("Make room for better", "What Homefy is about, and where to start.", "W02 · Boas-vindas 2 · a marca [NOVO]",
            intro("Make room for better.", "Small things that make home easier", "Homefy is a shop for small, clever things that make home easier, warmer and a little more yours. Here's where to start.") +
            rooms() + btn("Start shopping", LOJA) +
            nota("Your 10% welcome code is in our first email. It's valid for 14 days from the day you joined.")),
    "w03": ("Your 10% off is still here", "Your welcome code is valid for 14 days from the day you joined.", "W03 · Boas-vindas 3 · lembrete do código [NOVO]",
            intro("A quick reminder", "Your 10% off is still here", "Your welcome code is valid for 14 days from the day you joined the list. Use it at checkout on your first order.") +
            '  <tr><td align="center" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:360px;">'
            f'<tr><td align="center" style="padding:18px 16px;background-color:{C["mist"]};border:2px dashed {C["navy"]};border-radius:12px;'
            f'{txt(24, 30, 800, C["navy"], "letter-spacing:2px;")}">HOMEFY10</td></tr></table></td></tr>\n' +
            nota("One use per customer.", "12px 32px 24px 32px") + btn("Use my code", LOJA, "0 32px 40px 32px")),
    "b01": ("Take another look", "Here it is again, in case you want another look.", "B01 · Navegação abandonada [NOVO]",
            intro("Still looking?", "Take another look", "You were looking at this recently. Here it is again, in case you want to pick up where you left off.", 16) +
            produto_catalogo("View the product") + nota("Questions about this item? Reply to this email and we'll help."),
            "{% catalog event.ProductID unpublished=\"cancel\" %}\n", "{% endcatalog %}\n"),
    "k01": ("It's still in your cart", "Your cart is saved. " + ENVIO, "K01 · Carrinho abandonado [NOVO]",
            intro("Your cart is saved", "It's still in your cart", "You added this to your cart and it's still there, ready when you are.", 16) +
            produto_catalogo("Go back to the product") + nota("Questions about this item? Reply to this email and we'll help."),
            "{% catalog event.ProductID unpublished=\"cancel\" %}\n", "{% endcatalog %}\n"),
    "r01": ("See what's new at Homefy", "A few places to start, room by room.", "R01 · Cliente de volta [NOVO]",
            intro("It's been a while", "See what's new at Homefy", "It's been a little while since your last order. Here are a few places to start, room by room.") +
            rooms() + btn("Shop all products", LOJA + "/collections/all-products") + nota(ENVIO)),
}


def montar(cod, preview=False):
    e = EMAILS[cod]
    titulo, pre, com, corpo = e[:4]
    antes, depois = (e[4], e[5]) if len(e) > 4 else ("", "")
    ctx = {"spacer": L.SPACER_PREVIEW if preview else L.SPACER_KLAVIYO}
    html = (L.hb01({}, ctx) + f"<!-- {com} · Homefy {L.VERSAO} -->\n" + antes + L.abre() + corpo + L.fecha(ctx) + depois +
            L.hb12({}, ctx) + L.hb15({}, ctx))
    return L.documento(html, titulo, pre)


if __name__ == "__main__":
    SAIDA.mkdir(parents=True, exist_ok=True)
    for cod in EMAILS:
        (SAIDA / f"{cod}.html").write_text(montar(cod), encoding="utf-8")
        (SAIDA / f"{cod}-preview.html").write_text(montar(cod, True), encoding="utf-8")
        print(cod, len(montar(cod)))
