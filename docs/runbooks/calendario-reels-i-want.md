# Calendário dos Reels "I WANT" (Instagram + Facebook)

Pedido do dono em 20/12/2026. Os prompts estão em `docs/runbooks/reels-comentario-dm/` no ramo `claude/keen-wright-9bj7gv` (commit 101c96f). Há 100 por produto, 1000 no total.

## Regras do calendário

- **Ritmo:** um Reel por dia, todos os dias, às **18:00 de Lisboa** (13:00 em Nova Iorque).
- **Rotação:** um vídeo de cada produto antes de passar ao seguinte. Acabada a ronda, recomeça no vídeo seguinte do primeiro produto.
  - Ordem: Browfy, Curlify, LiftPro, MixerPro, Pedify, Glowfy Ball, Sleepfy, Musclefy, Vacuum Turbo, Spoon Scale.
  - O dia *d* (a contar de 0) usa o produto `d mod 10` e o vídeo `d div 10 + 1`.
- **Datas:** de 20/12/2026 (Browfy 1) a 14/09/2029 (Spoon Scale 100).
- **Lista completa:** `anexos/calendario-reels-i-want.csv`, com dia, data, produto, vídeo, ficheiro e link com UTM.

## No ClickUp

- **Onde:** MARKETING › Conteúdos › Calendário de Conteúdos. Há uma task por Reel, com a tag `reel-i-want` e a tag do produto.
- **Nome da task:** `/reel DD/MM/AA · Produto N/100 · título`.
- **Data:** o prazo é a hora de publicar.
- **Descrição de cada task:** caminho do prompt, ficheiro, texto na tela, legenda e o link do produto com UTM.
  - UTM: `utm_campaign=reels_i_want`, `utm_content=<produto>_<nnn>`.
- **Checklist:** está na task `/reel MODELO`.
- **Estados:** ideia → em produção → em revisão (auditoria A5 + sim do dono) → agendado → enviado.
- **Automação:** a task "Automação comentário I WANT → DM com o link do produto" está em OPERAÇÕES & GESTÃO › Projetos.

## Avisos

- **Prompts:** ainda não foram auditados pelo A5. Cada vídeo passa pela auditoria antes de ser publicado.
- **Primeiros posts:** saem antes de a automação existir (decisão do dono, 20/12/2026). Até ela funcionar, as DMs são respondidas à mão com o link da task.
- **Ritmo:** medir os 10 primeiros posts antes de o mudar.
