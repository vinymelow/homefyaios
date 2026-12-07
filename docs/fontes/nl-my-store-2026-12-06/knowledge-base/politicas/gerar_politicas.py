# -*- coding: utf-8 -*-
"""Gerador das políticas da Homefy (v1.4, 05/12/2026: Freight removido; v1.3: Priority 12-24 h e opções em cartões; v1.2: valores definidos, D45; v1.1: navegação em lista).

Saída:
  saida/<nome>.html          corpo pronto a colar no Shopify (só estilos inline)
  saida/<nome>-preview.html  pré-visualização numa moldura de loja

Factos lidos no Shopify a 05/12/2026 (zonas e preços de envio). Tudo o que
não foi confirmado leva um marcador TO CONFIRM, que bloqueia a publicação.
Tokens: marca/design-system/tokens.css (brand book v1.0, D36).
"""
import os, re

NAVY = "#1E2D7D"; NAVY_DEEP = "#131C52"; MIST = "#F3F5F6"; INK = "#1A1A1A"
MUTED = "#5E6573"; LINE = "#E1E3E4"; GREEN = "#66BF01"; PERI = "#A3AFEF"; JOYS = "#E6EAF7"
FONT = "Montserrat,'Helvetica Neue',Helvetica,Arial,sans-serif"
EMAIL = "send@homefyshop.online"
LEGAL = "RONISOFT IT EXPRESS LLC"
ADDRESS = "1279 Beaulieu Dr, Bay Point, CA 94565, United States"

LINKS = [
    ("Shipping", "/policies/shipping-policy", "shipping"),
    ("Returns & refunds", "/policies/refund-policy", "refund"),
    ("Privacy", "/policies/privacy-policy", "privacy"),
    ("Terms of service", "/policies/terms-of-service", "terms"),
    ("Contact", "/policies/contact-information", "contact"),
]

# ---------- componentes ----------

def tc(texto):
    """Marcador de facto por confirmar. Nenhuma política sai com um destes."""
    return (f'<span data-to-confirm="1" style="background-color:#FFF4CC;border:1px dashed #B7791F;'
            f'border-radius:6px;padding:1px 6px;color:{INK};font-weight:600;">TO CONFIRM: {texto}</span>')

def P(t, extra=""):
    return f'<p style="margin:0 0 14px 0;font-family:{FONT};font-size:16px;line-height:26px;color:{INK};{extra}">{t}</p>'

def a(texto, href):
    return f'<a href="{href}" style="color:{NAVY};font-weight:700;text-decoration:underline;">{texto}</a>'

def mail():
    return a(EMAIL, f"mailto:{EMAIL}")

def hero(eyebrow, titulo, intro, data_txt):
    return (f'<div style="background-color:{NAVY_DEEP};border-radius:20px;padding:36px 28px;margin:0 0 24px 0;">'
            f'<div style="font-family:{FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:{PERI};margin:0 0 10px 0;">{eyebrow}</div>'
            f'<h2 style="margin:0 0 12px 0;font-family:{FONT};font-size:32px;line-height:38px;font-weight:800;color:#FFFFFF;letter-spacing:-0.3px;">{titulo}</h2>'
            f'<p style="margin:0 0 16px 0;font-family:{FONT};font-size:16px;line-height:26px;color:{JOYS};">{intro}</p>'
            f'<div style="font-family:{FONT};font-size:13px;line-height:18px;color:{PERI};">{data_txt}</div>'
            f'</div>')

def cartoes(itens):
    cs = "".join(
        f'<div style="flex:1 1 200px;min-width:0;background-color:{MIST};border-radius:12px;padding:18px 16px;">'
        f'<div style="font-family:{FONT};font-size:20px;line-height:26px;font-weight:800;color:{NAVY};margin:0 0 4px 0;">{t}</div>'
        f'<div style="font-family:{FONT};font-size:14px;line-height:20px;color:{MUTED};">{d}</div></div>'
        for t, d in itens)
    return f'<div style="display:flex;flex-wrap:wrap;gap:12px;margin:0 0 8px 0;">{cs}</div>'

def secao(n, titulo, corpo):
    return (f'<div style="margin:36px 0 0 0;">'
            f'<div style="width:32px;height:4px;border-radius:2px;background-color:{NAVY};margin:0 0 12px 0;"></div>'
            f'<h3 id="s{n}" style="margin:0 0 12px 0;font-family:{FONT};font-size:22px;line-height:28px;font-weight:800;color:{NAVY};">{titulo}</h3>'
            f'{corpo}</div>')

def lista(itens):
    lis = "".join(f'<li style="margin:0 0 8px 0;font-family:{FONT};font-size:16px;line-height:26px;color:{INK};">{i}</li>' for i in itens)
    return f'<ul style="margin:0 0 14px 0;padding:0 0 0 22px;">{lis}</ul>'

def tabela(cab, linhas):
    th = "".join(f'<th style="text-align:left;padding:12px 14px;background-color:{MIST};font-family:{FONT};font-size:13px;line-height:18px;font-weight:700;color:{NAVY};border-bottom:1px solid {LINE};">{c}</th>' for c in cab)
    trs = ""
    for l in linhas:
        tds = "".join(f'<td style="vertical-align:top;padding:12px 14px;font-family:{FONT};font-size:15px;line-height:22px;color:{INK};border-bottom:1px solid {LINE};">{c}</td>' for c in l)
        trs += f"<tr>{tds}</tr>"
    head = f"<thead><tr>{th}</tr></thead>" if any(cab) else ""
    return (f'<div style="overflow-x:auto;margin:0 0 14px 0;border:1px solid {LINE};border-radius:12px;">'
            f'<table style="width:100%;border-collapse:collapse;">{head}<tbody>{trs}</tbody></table></div>')

def opcoes(itens):
    """Opções de envio em cartões (no telemóvel empilham; a tabela de 4 colunas cortava)."""
    cs = ""
    for nome, preco, linhas in itens:
        lis = "".join(f'<div style="font-family:{FONT};font-size:14px;line-height:20px;color:{MUTED};margin:6px 0 0 0;">{l}</div>' for l in linhas)
        cs += (f'<div style="flex:1 1 200px;min-width:0;background-color:{MIST};border-radius:12px;padding:18px 16px;">'
               f'<div style="font-family:{FONT};font-size:20px;line-height:26px;font-weight:800;color:{NAVY};margin:0 0 4px 0;">{preco}</div>'
               f'<div style="font-family:{FONT};font-size:16px;line-height:22px;font-weight:700;color:{INK};">{nome}</div>{lis}</div>')
    return f'<div style="display:flex;flex-wrap:wrap;gap:12px;margin:0 0 14px 0;">{cs}</div>'

def destaque(t):
    return (f'<div style="background-color:{MIST};border-left:4px solid {NAVY};border-radius:12px;padding:16px 18px;margin:0 0 14px 0;'
            f'font-family:{FONT};font-size:15px;line-height:24px;color:{INK};">{t}</div>')

def passos(itens):
    out = ""
    for i, (t, d) in enumerate(itens, 1):
        out += (f'<div style="display:flex;gap:14px;align-items:flex-start;margin:0 0 14px 0;">'
                f'<div style="flex:0 0 32px;width:32px;height:32px;border-radius:16px;background-color:{NAVY};color:#FFFFFF;text-align:center;font-family:{FONT};font-size:15px;line-height:32px;font-weight:800;">{i}</div>'
                f'<div style="flex:1 1 auto;min-width:0;font-family:{FONT};font-size:16px;line-height:24px;color:{INK};"><span style="font-weight:700;">{t}</span><br><span style="color:{MUTED};">{d}</span></div></div>')
    return out

def cta():
    return (f'<div style="background-color:{MIST};border-radius:20px;padding:28px 24px;margin:40px 0 0 0;text-align:center;">'
            f'<div style="font-family:{FONT};font-size:20px;line-height:26px;font-weight:800;color:{NAVY};margin:0 0 6px 0;">Still have a question?</div>'
            f'<p style="margin:0 0 18px 0;font-family:{FONT};font-size:15px;line-height:24px;color:{MUTED};">Write to us with your order number and we\'ll help.</p>'
            f'<a href="mailto:{EMAIL}" style="display:inline-block;background-color:{GREEN};color:{INK};font-family:{FONT};font-size:16px;line-height:20px;font-weight:600;text-decoration:none;padding:14px 28px;border-radius:12px;">Email us</a>'
            f'</div>')

def nav(atual):
    """Lista das outras políticas: linhas com seta, sem pílulas (pedido do Vinycius 05/12, 12:50)."""
    linhas = ""
    outras = [l for l in LINKS if l[2] != atual]
    for k, (nome, href, chave) in enumerate(outras):
        borda = "" if k == len(outras) - 1 else f"border-bottom:1px solid {LINE};"
        linhas += (f'<a href="{href}" style="display:flex;justify-content:space-between;align-items:center;padding:16px 18px;{borda}'
                   f'text-decoration:none;font-family:{FONT};font-size:16px;line-height:22px;font-weight:700;color:{NAVY};">'
                   f'<span>{nome}</span><span style="color:{NAVY};font-size:20px;line-height:20px;font-weight:400;">&rarr;</span></a>')
    return (f'<div style="margin:32px 0 0 0;">'
            f'<div style="font-family:{FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:{MUTED};margin:0 0 10px 0;">More from our policies</div>'
            f'<div style="border:1px solid {LINE};border-radius:12px;background-color:#FFFFFF;">{linhas}</div></div>')

def pagina(chave, corpo):
    return (f'<!-- HOMEFY · politica {chave} · gerado por politicas/gerar_politicas.py v1.4 · 05/12/2026 · nao editar a mao -->\n'
            f'<div style="max-width:760px;margin:0 auto;padding:8px 0 24px 0;font-family:{FONT};color:{INK};text-align:left;">'
            f'{corpo}{cta()}{nav(chave)}</div>\n')

# Valores definidos em 05/12/2026 (D45). Mudar aqui e regenerar; nunca à mão nos HTML.
DATA_PUB = "December 5, 2026"            # atualizar no dia em que as políticas forem escritas na loja
PREPARO = "1 to 3 business days"          # preparo do pedido até sair
ENTREGA = "5 to 20 business days"         # trânsito depois de sair, os 5 países, igual em todas as opções
PRIORITY = "12 to 24 hours"               # Priority: sai em 12 a 24 h, seg a sex (decisão do Vinycius 05/12 15:58)
RESPOSTA = "2 business days"              # prazo de resposta a emails, segunda a sexta
EXTRAVIO = "30 business days"             # sem entrega após este prazo, conta como extraviado
PARADO = "7 days"                         # rastreio sem mudança
DATA = "Last updated: " + DATA_PUB

# ---------- conteúdo ----------

def shipping():
    c = hero("Shipping policy", "How shipping works",
             "Where we ship, what it costs and how to follow your order, in plain words.", DATA)
    c += cartoes([("From $9", "Free shipping on orders of $9 or more"),
                  ("5 countries", "US, Canada, UK, Australia and New Zealand"),
                  ("Tracked", "Free and Priority Shipping include a tracking code")])
    c += secao(1, "Where we ship", P("We ship to the United States, Canada, the United Kingdom, Australia and New Zealand. We don't ship to other countries at the moment."))
    c += secao(2, "Shipping options and costs",
        opcoes([
            ("Free Shipping", "Free", ["Orders of $9 or more", f"Ships within {PREPARO}", f"Arrives {ENTREGA} after it ships", "Tracking code included"]),
            ("Priority Shipping", "$14.90", ["Any order", f"Ships within {PRIORITY}, Monday to Friday", f"Arrives {ENTREGA} after it ships", "Tracking code included"]),
        ]) +
        P("Priority Shipping gets your order out of our hands faster. Once it ships, the time in transit is the same for both options.") +
        P("All prices are in US dollars. Orders under $9 ship with Priority Shipping.", f"color:{MUTED};font-size:15px;"))
    c += secao(3, "Processing time",
        lista([f"<b>Free Shipping:</b> we prepare and ship your order within {PREPARO}.", f"<b>Priority Shipping:</b> your order ships within {PRIORITY} of placing it, Monday to Friday."]) +
        P("When your order ships, we email you a tracking code."))
    c += secao(4, "Delivery times",
        P(f"Once your order ships, delivery to the United States, Canada, the United Kingdom, Australia and New Zealand usually takes {ENTREGA}. Many orders arrive in about two weeks.") +
        P("These are estimates. Weather, customs checks and busy seasons can add a few days.", f"color:{MUTED};font-size:15px;"))
    c += secao(5, "Tracking your order",
        P("Use the tracking code from your shipping email on our " + a("Track your order", "/pages/track-your-order") + " page.") +
        P("If your order has more than one item, it may arrive in separate parcels. We email you a tracking code for each one.") +
        destaque(f"If your tracking hasn't changed for {PARADO}, write to us at " + mail() + " and we'll look into it."))
    c += secao(6, "Customs, duties and taxes",
        P("Our prices don't include import duties or taxes. If your country charges them on your order, the carrier may collect them on delivery, and they're paid by the recipient.") +
        P("Please check your country's rules for imported parcels before you order.", f"color:{MUTED};font-size:15px;"))
    c += secao(7, "Address changes and delivery problems",
        P("Please check your shipping address at checkout. If you spot a mistake, write to us as soon as possible: we can change the address before your order ships.") +
        P("If your order arrives damaged or you receive the wrong item, see our " + a("returns and refunds policy", "/policies/refund-policy") + ": we cover it.") +
        P(f"If tracking shows your parcel is lost, or it hasn't arrived {EXTRAVIO} after it shipped, write to us and we'll send a replacement or a full refund."))
    return pagina("shipping", c)

def refund():
    c = hero("Returns & refunds", "Returns made simple",
             "Changed your mind or something isn't right? Here's how returns and refunds work.", DATA)
    c += cartoes([("30 days", "To return an item, from the day it's delivered"),
                  ("On us", "Damaged, faulty or wrong items"),
                  ("Same rules", "For full-price and sale items")])
    c += secao(1, "Changed your mind",
        P("You can return an item within 30 days of delivery. It needs to be unused, in its original condition and packaging.") +
        lista(["Write to us first at " + mail() + " with your order number.",
               "We'll reply with the return instructions and address.",
               "Return shipping is paid by you for change-of-mind returns."]) +
        P("For hygiene reasons, personal care items that touch the skin, hair or feet can only be returned unopened, in their sealed packaging. This doesn't apply if the item is faulty."))
    c += secao(2, "Damaged, faulty or wrong item",
        P("If your order arrives damaged, doesn't work or isn't what you ordered, we'll make it right at no cost to you.") +
        lista(["Write to us at " + mail() + " with your order number and a photo of the item.",
               "We'll send a replacement or a full refund, including shipping.",
               "In many cases you won't need to send the item back."]) +
        P("Please let us know as soon as you can after delivery.", f"color:{MUTED};font-size:15px;"))
    c += secao(3, "How to start a return",
        passos([("Write to us", "Email " + mail() + " with your order number and the reason for the return."),
                ("Get instructions", f"We reply within {RESPOSTA} with the next steps."),
                ("Get your refund", "We refund you as soon as the return arrives, or as soon as we approve your claim.")]))
    c += secao(4, "Refunds",
        P("We refund to your original payment method within 14 days of receiving your return, or of approving your claim for a damaged, faulty or wrong item.") +
        P("For change-of-mind returns we refund the item price and the standard shipping you paid. The Priority Shipping fee isn't refunded.") +
        P("Your bank or card provider may take a few more business days to show the refund.", f"color:{MUTED};font-size:15px;"))
    c += secao(5, "Cancelling an order",
        P("Write to us before your order ships and we'll cancel it with a full refund. Once it has shipped, you can return it within 30 days of delivery."))
    c += secao(6, "Exchanges",
        P("We don't swap items directly. Return the item for a refund and place a new order for the one you want."))
    c += secao(7, "Your rights",
        destaque("This policy adds to your rights under the consumer law of your country. It doesn't replace or limit them."))
    return pagina("refund", c)

def terms():
    c = hero("Terms of service", "The terms of using our store",
             "The rules for buying from Homefy and using homefyshop.online.", DATA)
    c += secao(1, "About us",
        P(f"homefyshop.online is the online store of Homefy, operated by {LEGAL}, {ADDRESS}. In these terms, \"we\" and \"us\" mean Homefy and \"you\" means the person using the store."))
    c += secao(2, "Using our store",
        P("To place an order you must be at least 18, or have the permission of a parent or guardian. Please give accurate details at checkout so we can deliver your order."))
    c += secao(3, "Products and prices",
        P("Prices are shown in US dollars. We work to keep product details, photos and prices accurate. If we find an error in the price or description of an item you ordered, we'll contact you before we ship, and you can cancel for a full refund.") +
        P("Import duties and taxes are explained in our " + a("shipping policy", "/policies/shipping-policy") + "."))
    c += secao(4, "Orders and payment",
        P("You'll get an email to confirm your order. We may cancel an order, with a full refund, if an item is unavailable, if there is a pricing error or if we suspect fraud.") +
        P("Payments are processed by our checkout and payment providers. We don't see or store your full card number."))
    c += secao(5, "Shipping, returns and refunds",
        P("How we ship is set out in our " + a("shipping policy", "/policies/shipping-policy") + ". How returns and refunds work is set out in our " + a("returns and refunds policy", "/policies/refund-policy") + "."))
    c += secao(6, "Discount codes",
        P("Discount codes can't be exchanged for cash and can't be combined unless we say so. Each code has its own conditions, such as an expiry date or one use per customer, shown where we offer it."))
    c += secao(7, "Content and intellectual property",
        P("The texts, photos, logos and design of this store belong to Homefy or to their owners. Please don't copy them without our permission. If you send us a review or a photo, you let us show it on our store and channels with your first name."))
    c += secao(8, "Liability",
        P("We are responsible for the products we sell as required by law. To the extent the law allows, we aren't liable for indirect losses or for delays caused by events outside our control.") +
        destaque("Nothing in these terms limits your rights under the consumer law of your country."))
    c += secao(9, "Governing law",
        P("These terms are governed by the laws of the State of California, United States, without affecting the consumer protections of the country you live in."))
    c += secao(10, "Changes to these terms",
        P("We may update these terms. The date at the top shows the latest version. The terms that apply to your order are the ones in place when you placed it."))
    return pagina("terms", c)

def privacy():
    c = hero("Privacy policy", "How we look after your information",
             "What we collect, why we collect it and the choices you have.", "Effective date: " + DATA_PUB)
    c += cartoes([("No card data", "We never see or store your full card number"),
                  ("Your choice", "Unsubscribe from our emails at any time"),
                  ("Your rights", "Ask to see, correct or delete your data")])
    c += secao(1, "Who we are",
        P(f"Homefy, operated by {LEGAL}, {ADDRESS}, is responsible for the personal information described in this policy. Contact us at " + mail() + "."))
    c += secao(2, "What we collect",
        lista(["<b>Details you give us:</b> name, email, phone, shipping and billing address and the content of your messages to us.",
               "<b>Order details:</b> what you buy, prices, shipping choices and order history. Payment details are handled by our payment providers.",
               "<b>Device and browsing details:</b> IP address, browser, device, pages you view and how you reached our store, collected with cookies and similar tools.",
               "<b>Email activity:</b> if you subscribe, whether you open or click our emails."]))
    c += secao(3, "How we use it",
        lista(["To process, ship and support your orders.",
               "To answer your questions and handle returns.",
               "To prevent fraud and keep our store secure.",
               "To understand how the store is used and make it better.",
               "To send you marketing emails, only if you subscribed. Every email has an unsubscribe link."]))
    c += secao(4, "Who we share it with",
        P("We share only what each service needs to do its job:") +
        lista(["<b>Shopify</b>, which runs our store and checkout.",
               "<b>Payment providers</b>, to process your payment.",
               "<b>Shipping partners and suppliers</b>, to prepare and deliver your order.",
               "<b>Klaviyo</b>, which sends our emails.",
               "<b>Analytics and advertising tools</b>, such as Google Tag Manager and Google Analytics, and the platforms where we show our ads, to measure visits and show relevant ads."]) +
        P("We may also share information when the law requires it or to protect our rights.") +
        P("We don't sell your personal information for money. Some advertising tools may count as \"sharing\" under California law. You can opt out at any time by writing to " + mail() + "."))
    c += secao(5, "Cookies and Do Not Track",
        P("We use cookies to run the store, remember your cart and understand how the store is used. You can block or delete cookies in your browser settings, though some parts of the store may not work without them.") +
        P("Our store doesn't currently respond to Do Not Track signals from browsers."))
    c += secao(6, "Your rights",
        P("Depending on where you live, including California, Canada, the United Kingdom, Australia and New Zealand, you can ask to see, correct or delete your personal information, and stop marketing at any time.") +
        destaque("To make a request, write to " + mail() + ". We reply within 30 days. We may need to confirm your identity first."))
    c += secao(7, "How long we keep it",
        P("We keep order details for as long as we need them to deliver and support your order and to meet tax and legal obligations. We keep marketing details until you unsubscribe or ask us to delete them."))
    c += secao(8, "Where your information is stored",
        P("Our store and service providers are based in the United States and other countries, so your information may be processed outside the country you live in. We use providers that protect it with appropriate safeguards."))
    c += secao(9, "Security",
        P("We use trusted providers and limit who can access your information. No system is completely secure, so please let us know straight away if you think your account or order details have been misused."))
    c += secao(10, "Children",
        P("Our store is not meant for children under 16, and we don't knowingly collect their information."))
    c += secao(11, "Changes to this policy",
        P("When we update this policy, we change the date at the top. If a change is important, we'll also tell you by email or with a notice in the store."))
    return pagina("privacy", c)

def contact():
    c = hero("Contact information", "Who we are and how to reach us",
             "Homefy is an online store for small, clever things that make home easier.", DATA)
    c += tabela(["", ""], [
        ["Trade name", "Homefy"],
        ["Legal entity", LEGAL],
        ["Address", ADDRESS],
        ["Email", mail()],
        ["Reply time", f"Within {RESPOSTA}, Monday to Friday"],
    ])
    return pagina("contact", c)

def contact_page():
    """Texto de abertura da página /pages/contact (o formulário vem do tema)."""
    c = hero("Support", "We're here to help",
             "Questions about an order, a product or a return? Write to us and a real person will reply.",
             f"Reply time: within {RESPOSTA}, Monday to Friday")
    c += cartoes([(a("Track your order", "/pages/track-your-order"), "Follow your parcel with your tracking code"),
                  (a("Returns", "/policies/refund-policy"), "30 days to return, damaged items on us"),
                  (a("Shipping", "/policies/shipping-policy"), "Free shipping on orders of $9 or more")])
    c += P("Prefer email? Write to " + mail() + " and include your order number if you have one.", "margin-top:18px;")
    return (f'<!-- HOMEFY · pagina contact (abertura) · gerado por politicas/gerar_politicas.py v1.4 · 05/12/2026 -->\n'
            f'<div style="max-width:760px;margin:0 auto;padding:8px 0 8px 0;font-family:{FONT};color:{INK};text-align:left;">{c}</div>\n')

PAGINAS = [("shipping-policy", "Shipping policy", shipping), ("refund-policy", "Refund policy", refund),
           ("terms-of-service", "Terms of service", terms), ("privacy-policy", "Privacy policy", privacy),
           ("contact-information", "Contact information", contact), ("page-contact", "That's our Support Box", contact_page)]

def moldura(titulo, corpo):
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{titulo} · preview</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700;800&display=swap" rel="stylesheet"></head>
<body style="margin:0;background-color:{MIST};">
<div style="background-color:{NAVY};padding:16px 20px;text-align:center;font-family:{FONT};font-size:22px;font-weight:800;color:#FFFFFF;">home<span style="color:{GREEN};">fy</span></div>
<div style="padding:32px 16px 48px 16px;"><div style="max-width:880px;margin:0 auto;background-color:#FFFFFF;border-radius:20px;padding:32px 20px;">
<h1 style="max-width:760px;margin:0 auto 20px auto;font-family:{FONT};font-size:14px;font-weight:700;color:{MUTED};text-transform:uppercase;letter-spacing:1.2px;">{titulo} <span style="font-weight:400;">(título do tema)</span></h1>
{corpo}</div></div></body></html>"""

if __name__ == "__main__":
    base = os.path.join(os.path.dirname(os.path.abspath(__file__)), "saida")
    os.makedirs(base, exist_ok=True)
    for nome, titulo, fn in PAGINAS:
        corpo = fn()
        assert "—" not in corpo, nome
        open(os.path.join(base, nome + ".html"), "w").write(corpo)
        open(os.path.join(base, nome + "-preview.html"), "w").write(moldura(titulo, corpo))
        print(nome, len(corpo), "bytes,", corpo.count('data-to-confirm="1"'), "por confirmar")
