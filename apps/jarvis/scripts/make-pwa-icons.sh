#!/usr/bin/env bash
# Gera os ícones do app instalado (ADR-065) a partir de um desenho único: o anel do Jarvis em amarelo sobre o fundo escuro do tema.
# Uso: bash scripts/make-pwa-icons.sh   (precisa do ImageMagick: `convert`). Os PNG gerados ficam versionados em public/icons.
# O desenho cabe no círculo central de 69% do lado, então o mesmo arquivo serve de ícone "maskable" (zona segura de 80%).
set -euo pipefail
cd "$(dirname "$0")/.."
out=public/icons
mkdir -p "$out"
bg='#15130F'
gold='#F6D45A'
gold_dim='#8A7220'

convert -size 1024x1024 "xc:$bg" \
  -fill none -stroke "$gold_dim" -strokewidth 22 -draw 'circle 512,512 512,302' \
  -stroke "$gold" -strokewidth 44 -draw 'arc 182,182 842,842 -70,235' \
  -stroke "$gold" -strokewidth 44 -draw 'arc 182,182 842,842 250,290' \
  -stroke none -fill "$gold" -draw 'circle 512,512 512,442' \
  -alpha off -depth 8 -strip "$out/source-1024.png"

for size in 512 192; do
  convert "$out/source-1024.png" -resize "${size}x${size}" -alpha off -strip "$out/icon-${size}.png"
done
# iOS arredonda o ícone sozinho e exige quadrado opaco.
convert "$out/source-1024.png" -resize 180x180 -alpha off -strip "$out/apple-touch-icon.png"
rm "$out/source-1024.png"
ls -la "$out"
