---
doc: propostas/plano-fundacao-email.md
versao: 0.1 (proposta, por aprovar)
data: 05/12/2026
dono: Claude (propõe) · Vinycius (aprova)
---

# Plano · Fundação de email marketing da Homefy

Proposta. Nada aqui é regra até o Vinycius aprovar; o que for aprovado entra em `registo/decisoes.md` e nos docs donos.

## 0. Ponto de partida (lido a 05/12/2026)

- **Shopify:** P0 passou a 05/12/2026, 08:5x. Loja "Homefy — Cozy details for everyday living." (`homefyshop.online`), plano Basic, USD, fuso MST, EUA. Klaviyo ainda sem P0 neste chat.
- **Flows:** HF1 live (só W01), HF2 a HF6 em rascunho, todos por regenerar com os blocos HB (`biblioteca/flows.md`).
- **Os 7 produtos com página de venda própria** (template dedicado no Shopify, atualizados a 28 e 29/11):

| Produto (título no Shopify) | Handle | Template | Preço / riscado (05/12) |
| --- | --- | --- | --- |
| Furnitures LiftPro Mover Rollers | `furnitures-liftpro` | liftpro | $35.99 / $58.65 |
| MixerPro™ Shake in Seconds | `mixer-pro` | mixerpro | $38.90 / $59.90 |
| Sleepfy™ Bluetooth Comfort Mask - Buy 1 Get 1 Free | `sleepfy` | sleepfy | $29.99 / $45.90 |
| Musclefy Massage Gun | `musclefy` | musclefy | $82.90 / $119.50 |
| Pedify™ Flawless Callus Remover | `pedicure-callus-remover` | pedify | $19.99 / $39.99 |
| Wireless Handheld Vacuum Cleaner Turbo | `vacuum-cleaner-turbo` | vacuum | $32.95 / $49.99 |
| Curlify™ Dream Curls in Seconds | `curlify` | curlify | $39.90 / $99.00 |

- **Assets das páginas** (vistos no Curlify e no Sleepfy; os outros 5 por confirmar): `*-hero-loop.mp4`, `*-step-1/2/3.mp4`, `*-demo-<acabamento>.mp4`, `*-problem.png`, `*-shot-<acabamento>.png`, `*-lifestyle.png`, `*-travel/handbag/bedside.png`. Os vídeos estão nos Ficheiros da loja, não na média do produto (a média do produto só tem imagens).
- **Todas as páginas seguem o mesmo arco:** promessa → problema → 3 passos → características → em ação → comparação → uso fora de casa → acabamentos → caixa → ficha → FAQ → fecho. Esse arco é exatamente o arco de um email de produto, e é isso que torna o reaproveitamento barato.

## 1. A questão da cor (decisão pendente)

**O que existe hoje:** a loja usa o azul-marinho `#1e2d7d` (cor do tema; o CSS das 7 páginas ainda não foi lido). O brand book e os emails usam branco, tinta `#1A1A1A`, linho `#F7F4EE` e o verde `#66BF01`. O `marca-pendencias.md` tratou o azul como herança do tema Warehouse, a trocar.

**Pode haver diferença entre loja e email?** Pequenas diferenças de acento, sim. Uma paleta diferente, não. Quem clica no email aterra na loja; se o email parece outra marca, a confiança cai no momento em que mais importa, e numa loja nova de dropshipping a confiança é a principal barreira à compra. Logotipo, tipo de letra, tom, fotografia e **a cor principal** têm de ser iguais nos dois lados.

**Recomendação:** uma só identidade, e manda o sítio onde o dinheiro entra. Se as 7 páginas novas são azul e branco, o email passa a azul e branco: `#1e2d7d` (ou o azul exato das páginas) como cor principal e botões com texto branco (contraste ~12,6:1), branco como fundo, o verde do logotipo só no logotipo ou como acento pequeno, o linho sai. Custo baixo: muda o `marca-tokens.json`, regenera-se tudo no gerador num chat. O logotipo da loja (`BIEL-LOGO`) e os ficheiros `homefy-logo-*` também têm de ser o mesmo desenho.

## 2. Arquitetura de flows (o mapa de cada ação do lead)

Prioridade pela ordem em que uma loja nova com tráfego de anúncios ganha dinheiro.

| Fase | Código | Flow | Gatilho | Emails e tempo | Objetivo | Estado |
| --- | --- | --- | --- | --- | --- | --- |
| A | HF1 | Boas-vindas | Inscrição no popup (10%) | W01 logo (código) · W02 +2 d (quem somos + 7 heróis) · W03 +2 d (como funciona: envio, rastreio, suporte) · W04 +2 d (lembrete do código, só se o código expira de verdade) | 1.ª compra | W01 live; W02 a W04 novos |
| A | HF2 | Checkout abandonado | Checkout Started | C01 1 h · C02 +23 h · C03 +48 h | Recuperar carrinho com dados de checkout | Rascunho (C01, C02); C03 novo |
| A | HF7 | Carrinho abandonado | Added to Cart sem checkout | K01 4 h · K02 +24 h | Recuperar quem não chegou ao checkout | Novo; precisa do tracking do Klaviyo na loja |
| A | HF8 | Navegação abandonada | Viewed Product sem carrinho | N01 2 h · N02 +24 h | Trazer de volta com o produto visto | Novo; aqui entra o GIF do produto |
| B | HF3 | Pós-compra | Placed Order | P01 1 h (obrigado + o que acontece agora) · P02 quando aplicável (como usar: os 3 passos do produto comprado) · P03 +21 d (cross-sell) | Reduzir ansiedade, tickets e chargebacks; 2.ª compra | Rascunho; P01 depende das políticas (D16) |
| B | HF4 | Rastreio | Fulfilled Order | T01 logo (enviado + link) · T02 opcional (atraso tranquilizador) | Menos "where is my order" | Rascunho |
| B | HF5 | Avaliação | Fulfilled Order +14 d | PV01 | Avaliações reais | Rascunho |
| C | HF9 | Win-back | Sem compra há 60 d | WB01 · WB02 +7 d | Reativar clientes | Novo; quando houver clientes |
| C | HF10 | Sunset | Sem abrir nem clicar há 90 d | SU01 (ficas ou sais?) → supressão | Proteger a entregabilidade | Novo; quando a lista crescer |
| — | HF6 | Back in stock | Subscribed to BIS | BIS01 | — | Rascunho; baixa prioridade |

Regras comuns propostas: saída do flow ao comprar (Placed Order) em todos os de recuperação; HF7 e HF8 com filtro "não recebeu email de flow nas últimas 24 h" para não empilhar; desconto só no HF1 (e, se for decidido, no C03 para quem já tinha o código), para não ensinar a lista a esperar desconto.

## 3. Famílias de template para os flows

Os flows não precisam de 20 desenhos; precisam de 4 famílias feitas de blocos HB:

| Família | Para | Estrutura |
| --- | --- | --- |
| F1 Recuperação | HF2, HF7, HF8 | Cabeçalho · frase curta · **bloco dinâmico do produto** (imagem, título, preço do evento) · botão · garantias (HB value badges) · rodapé |
| F2 Produto em destaque | HF8 N02, W02, campanhas | Hero 4:5 · problema · GIF dos 3 passos · acabamentos · botão · rodapé |
| F3 Operacional | P01, T01, T02 | Cabeçalho · estado da encomenda em primeiro · o que vem a seguir · suporte · rodapé (sem venda acima da dobra) |
| F4 Marca | W02, W03, WB | Hero · texto curto · 3 a 7 produtos · botão |

Bloco novo a criar no gerador: **produto dinâmico do Klaviyo** (`event.Items` / `event.extra.line_items`), com fallback quando falta imagem.

## 4. Sistema de assets: reaproveitar as páginas

### 4.1 Kit por produto
Uma ficha por produto em `produtos/<handle>.md`: título exato, link, preço e riscado lidos com data, frases aprovadas copiadas da página (promessa, problema, 3 passos, características), lista de imagens e vídeos com URL, acabamentos. Assim cada email de produto sai de uma fonte conferida, e o copy leva [SITE].

### 4.2 Vídeo no email = GIF
O email não reproduz `.mp4` no Gmail nem no Outlook. O caminho é converter os vídeos das páginas em GIF:
- `*-hero-loop.mp4` → GIF do hero; `*-step-1/2/3.mp4` → GIF de passos (ou um GIF com os 3 seguidos).
- 600 px de largura, 2 a 4 s, 10 a 15 fps, até ~1,5 MB, em loop.
- **O 1.º frame tem de funcionar sozinho** (o Outlook no Windows só mostra o 1.º frame).
- Alojado nas imagens do Klaviyo da Homefy, com `alt`.
- Alternativa: imagem estática com seta de play **que abre o vídeo na página do produto** (funciona, por isso não viola a regra de controlos falsos).

Conversão feita pelo Claude com ffmpeg; o Vinycius anexa os `.mp4` (o ambiente do Claude não descarrega da loja diretamente).

### 4.3 O hero feito pelo Vinycius
Divisão: o Vinycius faz o hero (imagem), o Claude faz copy, blocos, HTML e QA.

Especificação do hero:
- Ficheiro 1200 × 1500 px (4:5), mostrado a 600 × 750. JPG até ~400 KB.
- Margem de segurança de 80 px; texto no terço de cima ou no de baixo, nunca em cima do produto.
- Headline até 6 palavras, ≥ 110 px no ficheiro (≈ 30 px no telemóvel); sub-headline ≥ 60 px (≈ 16 px no telemóvel).
- Produto a partir da foto real; IA só para cenário (D02).
- O CTA pode estar desenhado na imagem (a imagem inteira é link), **mas o botão real vem logo a seguir em HTML**, para quem tem imagens desligadas. O `alt` repete a headline.
- Em flows, 4:5 só no F2 e F4; no F1 e F3 o hero é mais baixo (1200 × 800) para o botão aparecer sem rolar.

## 5. Fases e entregas

| Fase | Entregas | Depende de |
| --- | --- | --- |
| 0 · Decisões | Cor (§1), políticas da loja, domínio de envio, decisão sobre o HF1 live | Vinycius |
| 1 · Fundação | Tokens novos e templates regenerados; famílias F1 a F4 no gerador; bloco dinâmico; HF1 (W01 a W04), HF2 (C01 a C03), HF7, HF8 em rascunho no Klaviyo | Fase 0 + P0 do Klaviyo + spacer 600 × 1 |
| 2 · Assets | 7 fichas de produto; GIFs do hero e dos passos dos 7; guia de hero; primeiros heros | `.mp4` dos 7 produtos |
| 3 · Pós-compra | HF3, HF4, HF5 regenerados com os 3 passos por produto | Políticas (D16) |
| 4 · Campanhas | Calendário (1 a 2 por semana): destaque de produto, coleção, sazonal | Fases 1 e 2 |
| 5 · Otimização | Testes A/B de assunto e hero, HF9, HF10, relatório mensal | Volume de envios |

## 6. Contradições encontradas a 05/12/2026

| Onde | O quê | Porquê importa |
| --- | --- | --- |
| Título do Sleepfy | "… - Buy 1 Get 1 Free" no título | A regra manda usar o título exato; a oferta no título passa para todos os emails e fica velha quando a oferta acaba |
| Iron Holders | Preço $13.50, `compareAtPrice` $2.12 | Riscado inválido; não pode entrar em email |
| Bouquet Puzzle | $24.50 com riscado $19.90 | Idem |
| Riscados dos 7 (ex.: Curlify $99 → $39.90) | Não verificável se o preço riscado já foi praticado | Preço de referência que nunca existiu é risco legal (EUA); confirmar antes de mostrar riscados |
| `marca-pendencias.md` vs. loja | Azul tratado como "a trocar", mas é a cor das páginas novas | Decisão do §1 |
| `claude/mapa-do-sistema.md` §6 | Diz Shopify "não usar"; hoje o P0 passou | Atualizar no M6 |
