# Pendências

O que falta decidir para fechar a versão 1 e o que a loja mostra hoje que contradiz este brand book. Lido no Shopify e na página inicial a 03/12/2026. Atualizado a 03/12/2026 com as decisões do primeiro chat do projeto, a 04/12/2026 com a biblioteca e a 05/12/2026 com a D34 (paleta da loja) (detalhe em `registo/decisoes.md`). O que bloqueia o primeiro envio está resumido em `claude/mapa-do-sistema.md` §8.

## Decisões tomadas (03/12/2026)

| # | Decisão | Resultado | Registo |
| --- | --- | --- | --- |
| 1 | Regra de imagens geradas por IA | **Aprovada:** cenários e ambientes sim; produto e pessoas reconhecíveis não; o produto entra a partir da foto real | D02 |
| 2 | Promessa longa | **Aprovada:** "Small, clever things that make home easier, warmer and a little more yours." | D03 |
| 3 | Público principal | **Fica hipótese [A CONFIRMAR]:** validar com vendas por país e produto no Shopify (Leva 3) | D04 |
| 4 | Prazos de entrega e devoluções por mercado | **Nenhum email os cita** até as políticas da loja serem reescritas com uma tabela por mercado | D05, D16 |
| 5 | Conjunto de ícones | **Lucide**, traço 1,75 px, cantos arredondados, 24 px, até haver ícones próprios | D06 |
| 6 | Verde do "fy" em fundo claro | **Manter `#66BF01`** no logotipo (desde a D34, só no logotipo) | D07 |

## Decisões tomadas (05/12/2026)

| # | Decisão | Resultado | Registo |
| --- | --- | --- | --- |
| 7 | Loja azul e emails linho/verde | **Manda a loja:** emails passam ao azul `#1E2D7D`, branco e cinza `#F3F5F6`; botão verde `#008A00` com texto branco | D34 |

## Decisões novas em aberto

| Tema | Proposta | Registo |
| --- | --- | --- |
| Nome do remetente e reply-to | "Homefy" + `send.homefy@gmail.com` | `registo/decisoes.md` › Em aberto |
| Domínio próprio para envio | Endereço em `@homefyshop.online` com domínio autenticado no Klaviyo | Idem |
| HF1 Boas-vindas live antes das políticas | Pausar até às políticas, ou exceção à D16 | Idem |
| Coleções por território | Criar 4 coleções (Organize, Comfort, Care, Little joys) para o HB14; alternativa provisória em `biblioteca/blocos.md` HB14 | Idem |
| Figma | Decidir se a Homefy terá ficheiros de design no Figma (se não, `protocolos/figma.md` não se cria) | — |
| Ativos na paleta antiga | Ícones dos badges, Universal Content, popup e emails dos flows | Idem (D34) |

## A corrigir na loja (encontrado na leitura)

| Onde | O que se vê | Porquê importa | Estado |
| --- | --- | --- | --- |
| Campo "vendor" de vários produtos | Frases de venda no lugar da marca: "Only 18 left in stock!" (Cablefy™, 53.104 unidades), "Only 16 left" (Pedify™), "Only 22 left" (LiftPro), "Only 17 units in stock!" (Eletric Shoes Dryer, 39.963 unidades), "BUY 1 GET 1 FREE! 😴", "BUY 5 PAY FOR 3" | Falsa escassez visível ao cliente e risco legal (D19) | Aberto |
| Tema publicado | Azul `#1e2d7d` e verde `#00aa00` | ~~Não são as cores da marca~~ **Passaram a ser as cores da marca (D34).** Fica só: o botão `#00AA00` com texto branco falha o contraste (3,1:1); sugerido `#008A00` | Resolvido em parte 05/12/2026 |
| Logotipo do tema e do checkout | `BIEL-LOGO` em PNG de 2022 | Confirmar que é o mesmo desenho do `homefy-logo-fundo-claro`; se não, trocar | Aberto |
| Título do Sleepfy | "Sleepfy™ Bluetooth Comfort Mask - Buy 1 Get 1 Free" | A oferta no título passa para todos os emails e fica velha quando acabar | Aberto (05/12/2026) |
| Riscados das 7 páginas novas | Ex.: Curlify $39.90 / $99.00 | Riscado só se o preço antigo foi praticado (risco legal nos EUA); não verificável pelo Claude | Aberto (05/12/2026) |
| Contactos | `help.homefy@gmail.com` (loja), `homefyus@gmail.com` (políticas, Klaviyo), `help.homefyusa@gmail.com` (rodapé); telefone cortado no rodapé | Contacto oficial passa a `send.homefy@gmail.com` (D12) | Aberto |
| Títulos e tipos de produto | "Eletronics", "Silicione Lid Coverfy", "Door Stopped", "Corner Bathroom Shelve", "Eletric Shoes Dryer", "Browfy - Eyebrow Microblanding" | Erros passam para emails e anúncios | Aberto |
| Vendor "Homefy - Sweet for you." | Segunda assinatura da marca | Uma só promessa: "Cozy details for everyday living." | Aberto |
| Banner | "New Year Free Worldwide Shipping" | Contradiz a regra de envio (D14) | Aberto |
| Políticas (08/10/2022) | Envio vazia; reembolso com contacto `customerservice@cutebrow.com`; privacidade e termos falam de `homefyusa.com`; termos com o texto da privacidade | Bloqueia o primeiro envio (D16) e a publicação do popup | Aberto |
| Produtos ACTIVE fora da loja online | Bamboofy Premium Knee Sleeve ($3.97–$4.12) e Browfy ($1.75–$1.93), com preço que parece custo | Não podem entrar em emails | Aberto |
| `compareAtPrice` menor que o preço | Storage Pull, 2 Tier Under-Sink Drawer: $37.49 / $26.79; Iron Holders $13.50 / $2.12; Bouquet Puzzle $24.50 / $19.90 (05/12) | Riscado inválido | Aberto |
| Coleções | Não há coleção por território nem coleção "New in" | HB14 e botão do HT1B sem destino certo | Aberto (04/12/2026) |
| Envio | Free a partir de $9, Priority a $0, sem zona AU/NZ | — | **Resolvido 03/12/2026** (D13, D15) |
