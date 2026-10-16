# Fixtures do provedor de vídeo (M5)

- `media/`: MP4 reais gerados com ffmpeg só para esta pasta (ver `media/README.md`); a verdade de cada um é o `ffprobe`.
- `kling/` e `veo/`: exemplos de **forma** (golden) do que o Alfred envia e lê de cada API. Foram escritos a partir da documentação
  pública e de fontes secundárias e **nunca foram conferidos contra o provedor de verdade**: essa conferência é um portão do dono
  (pendência P3, ADR-041). Os textos de status e de erro são de propósito "instruções" hostis: o Alfred os trata como dado não
  confiável (INV-004) e nunca os repete.
