"""
compor_hero.py · Homefy · v3 05/12/2026 (brand book v1.0, D36)

Compõe o hero do email (HB02 variante "composto") como no brand book 2.14.6:
1200 x 1250, título desenhado na imagem em Montserrat Light maiúsculas, texto vivo por baixo.

Layouts (detalhe em biblioteca/hero-playbook.md):
  foto   (PRINCIPAL, por omissão; pedido do Vinycius 05/12) a foto ocupa o hero inteiro e o
         eyebrow, o título, a linha e o botão ficam desenhados por cima, no lado calmo da foto
         (--zona cima ou baixo). A foto é escurecida por um degradê navy deep só na zona do texto
         (nunca contorno no tipo, brand book 2.14.3).
  painel alternativa: fundo navy deep com arcos, texto em cima e a foto num painel em baixo
         (o exemplo "Email hero · navy" do brand book 2.14.6). Para produto recortado ou sem foto ambiente.

Regras (claude/marca-brandbook.md):
- Título em maiúsculas Light, tracking +2%, branco sobre navy deep (16,0:1). Máx. 3 linhas.
- Eyebrow e linha de facto em periwinkle #A3AFEF (7,6:1). Linha de facto só com factos lidos (P1).
- Botão desenhado: verde #66BF01 com texto ink #1A1A1A, SemiBold, sentence case. O botão vivo (HB13) vem logo a seguir no email.
- Sem logotipo na imagem (o HB01 já o mostra). O título vai palavra por palavra no alt.
- Sem travessões. Produto só de foto real; IA só para cenário (D02).

Uso:
  python3 compor_hero.py --foto produto.png --titulo "Make room for better." \
      [--eyebrow "Organize"] [--linha "Fridge boxes, drawers and racks from $13.99."] [--botao "Shop storage"] \
      [--layout foto|painel] [--zona baixo|cima] [--altura 1250] [--fontes DIR] --saida hero.jpg

--fontes: pasta com Montserrat-Light.ttf, Montserrat-SemiBold.ttf (e Regular). Por omissão a raiz da KB ou ./fonts.
"""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

RAIZ = Path(__file__).resolve().parent.parent.parent
NAVY_DEEP = (19, 28, 82)
NAVY = (30, 45, 125)
BRANCO = (255, 255, 255)
PERIWINKLE = (163, 175, 239)
VERDE = (102, 191, 1)
INK = (26, 26, 26)
W = 1200
MARGEM = 96


def fonte(pasta, nome, tamanho):
    for p in (Path(pasta) / nome, RAIZ / nome, RAIZ / "fonts" / nome, Path("fonts") / nome):
        if p.exists():
            return ImageFont.truetype(str(p), tamanho)
    raise FileNotFoundError(f"{nome} não encontrado (põe os .ttf da Montserrat na KB)")


def larg(d, t, f, track=0):
    return d.textlength(t, font=f) + track * max(len(t) - 1, 0)


def escreve(d, x_centro, y, t, f, cor, track=0):
    """Texto centrado com tracking manual."""
    x = x_centro - larg(d, t, f, track) / 2
    for ch in t:
        d.text((x, y), ch, font=f, fill=cor)
        x += d.textlength(ch, font=f) + track


def quebra(d, texto, f, largura, track):
    palavras, linhas, atual = texto.split(), [], ""
    for p in palavras:
        teste = (atual + " " + p).strip()
        if larg(d, teste, f, track) <= largura:
            atual = teste
        else:
            if atual:
                linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    return linhas


def arcos(img, cor=PERIWINKLE, canto="direita-baixo", n=9, passo=70, alpha=70):
    """Padrão 01 Arcos (brand book 2.10): arcos concêntricos a partir de um canto, por baixo do tipo."""
    camada = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(camada)
    Wi, Hi = img.size
    cx, cy = (Wi + 40, Hi + 40) if canto == "direita-baixo" else (Wi + 40, -40)
    for i in range(1, n + 1):
        r = 140 + i * passo
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=cor + (alpha,), width=2)
    img.alpha_composite(camada)


def compor(foto, titulo, saida, eyebrow=None, linha=None, botao=None, layout="foto", zona="baixo",
           altura=1250, fontes=RAIZ):
    for t in (titulo, eyebrow or "", linha or "", botao or ""):
        if "—" in t or "–" in t:
            raise ValueError("Travessão: proibido (marca-voz.md)")
    H = altura
    tela = Image.new("RGBA", (W, H), NAVY_DEEP + (255,))
    d = ImageDraw.Draw(tela)

    # título: Light maiúsculas, desce até caber em 3 linhas
    titulo_up = titulo.upper()
    for tam in (104, 96, 88, 80, 72, 64):
        f_t = fonte(fontes, "Montserrat-Light.ttf", tam)
        track = round(tam * 0.02)
        linhas = quebra(d, titulo_up, f_t, W - 2 * MARGEM, track)
        if len(linhas) <= 3:
            break
    else:
        raise ValueError("Título longo demais (mais de 3 linhas a 64 px)")
    alt_t = int(f_t.size * 1.08)
    f_eb = fonte(fontes, "Montserrat-SemiBold.ttf", 28)
    f_ln = fonte(fontes, "Montserrat-Regular.ttf", 34)
    f_bt = fonte(fontes, "Montserrat-SemiBold.ttf", 34)

    bloco = (48 if eyebrow else 0) + alt_t * len(linhas) + (24 + 46 if linha else 0) + (40 + 96 if botao else 0)

    if layout == "foto":
        img = ImageOps.fit(Image.open(foto).convert("RGB"), (W, H), Image.LANCZOS).convert("RGBA")
        tela.alpha_composite(img)
        # degradê navy deep: opaco (~88%) por baixo de todo o bloco de texto, a desvanecer 320 px para dentro da foto
        grad = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(grad)
        cheio = int(bloco + 2 * MARGEM - 40)   # zona com o texto
        fade = 320
        for i in range(cheio + fade):
            a = 225 if i < cheio else int(225 * (1 - (i - cheio) / fade) ** 1.6)
            yy = H - 1 - i if zona == "baixo" else i
            gd.line([(0, yy), (W, yy)], fill=NAVY_DEEP + (a,))
        tela.alpha_composite(grad)
        y = MARGEM if zona == "cima" else H - MARGEM - bloco
    else:
        arcos(tela)
        y = MARGEM

    d = ImageDraw.Draw(tela)
    cx = W / 2
    if eyebrow:
        escreve(d, cx, y, eyebrow.upper(), f_eb, PERIWINKLE, track=4)
        y += 48
    for ln in linhas:
        escreve(d, cx, y, ln, f_t, BRANCO, track=track)
        y += alt_t
    if linha:
        y += 24
        escreve(d, cx, y, linha, f_ln, PERIWINKLE)
        y += 46
    if botao:
        y += 40
        bw = max(360, int(d.textlength(botao, font=f_bt)) + 120)
        x0 = int(cx - bw / 2)
        d.rounded_rectangle([x0, y, x0 + bw, y + 96], radius=24, fill=VERDE)
        tb = d.textbbox((0, 0), botao, font=f_bt)
        d.text((cx - (tb[2] - tb[0]) / 2, y + 48 - (tb[3] + tb[1]) / 2), botao, font=f_bt, fill=INK)
        y += 96

    if layout == "painel":
        y += 64
        area = (W - 2 * 72, H - y - 72)
        if area[1] < 300:
            raise ValueError("Pouco espaço para a foto: encurta o texto ou aumenta --altura")
        img = ImageOps.fit(Image.open(foto).convert("RGB"), area, Image.LANCZOS)
        mask = Image.new("L", area, 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, area[0], area[1]], radius=40, fill=255)
        tela.paste(img, (72, y), mask)

    saida = Path(saida)
    final = tela.convert("RGB")
    if saida.suffix.lower() in (".jpg", ".jpeg"):
        final.save(saida, quality=85, optimize=True, progressive=True)
    else:
        final.save(saida, optimize=True)
    return saida, titulo  # o segundo valor é o alt do HB02


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--foto", required=True)
    ap.add_argument("--titulo", required=True)
    ap.add_argument("--eyebrow")
    ap.add_argument("--linha")
    ap.add_argument("--botao")
    ap.add_argument("--layout", choices=["foto", "painel"], default="foto")
    ap.add_argument("--zona", choices=["cima", "baixo"], default="baixo")
    ap.add_argument("--altura", type=int, default=1250)
    ap.add_argument("--fontes", default=str(RAIZ))
    ap.add_argument("--saida", required=True)
    a = ap.parse_args()
    s, alt = compor(a.foto, a.titulo, a.saida, a.eyebrow, a.linha, a.botao, a.layout, a.zona, a.altura, a.fontes)
    print(f"{s} · alt do HB02: {alt}")


if __name__ == "__main__":
    main()
