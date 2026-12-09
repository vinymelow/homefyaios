# ClickUp da Homefy: pacote de carga (dados que já temos)

Preparado em 09/12/2026 para carregar quando o limite do conector voltar. Fundamento: plano do dono "ClickUp da Homefy" (09/12/2026) e `docs/runbooks/clickup-homefy-setup.md` (IDs das listas).

**Fontes:** Shopify lido em 09/12/2026 (preço, stock, template, tema publicado), `knowledge/ops/klaviyo-account.md`, `knowledge/ops/returns_policy.md`, `knowledge/ops/shipping_policy.md`, `docs/fontes/ugc-studio-2026-12-05/` (02-produtos, 10-registo-de-producao), e os runbooks de prompts do Dreamina.

**Regras da carga:** nada inventado. O que falta fica `[A CONFIRMAR]`. Tudo fica atribuído ao Vinycius Melo. Preços em USD: a moeda base da loja passou de EUR para USD em 09/12/2026 (C-31), com os mesmos números.

## Ordem de carga (para caber no limite de 100 chamadas)

1. `clickup_get_custom_fields` nas listas com campos (8 chamadas): pegar os IDs dos campos e das opções.
2. `task.create_many` por lista (7 chamadas): Produtos → Páginas & Site → Criativos → Assets → Flows Klaviyo → Semana.
3. Ligar as relações → Produto (`task.update_many` ou na própria criação).
4. Doc "Procedimentos Homefy" no Space OPERAÇÕES & GESTÃO: 1 doc + 5 páginas (6 chamadas).
5. Sobra: vistas e automações.

Antes do passo 2 em Assets: ler a lista e continuar a numeração HF-xxx que já existir.

---

## 1. Produtos (lista 1500780000006568)

Estado de todos: **a preparar**. Têm página, mas nenhum tem 3 criativos prontos nem teste de ads decidido (regra do plano).

Campos comuns: Mercados = US, CA, UK, AU, NZ. Fonte da ideia = Catálogo antigo. Custo do produto, Custo de envio, Fornecedor, Pontuação = vazio (`[A CONFIRMAR]` na descrição).

| Nome | Shopify handle | Preço de venda (US$) | Preço "de" (US$) | Variantes | Stock | Nicho |
|---|---|---|---|---|---|---|
| Curlify | curlify | 39.90 | 99.00 | White, Black, Rosé | 296 | Beleza (cabelo) |
| Browfy | browfy | 12.99 | — | 5 cores, 1.5 g | 7539 | Beleza (sobrancelha) |
| Musclefy | musclefy | 82.90 | 119.50 | única | 41 | Bem-estar |
| LiftPro | furnitures-liftpro | 35.99 | 58.65 | única | 589 | Casa |
| MixerPro | mixer-pro | 38.90 | 59.90 | Pink, White | 874 | Cozinha |
| Pedify | pedicure-callus-remover | 19.99 | 39.99 | única | 192 | Beleza (pés) |
| Sleepfy | sleepfy | 29.99 | 45.90 | Black, Silver | 886 | Bem-estar (sono) |
| Vacuum Turbo | vacuum-cleaner-turbo | 32.95 | 49.99 | Black, White | 559 | Casa |
| Glowfy Ball | glowfyball | 54.90 | 117.00 | única | 67 | Desporto |
| Digital Spoon Scale | digital-spoon-scale | 19.99 | 34.50 | Black, White | 4579 | Cozinha |

### Descrição de cada produto (markdown da task)

Molde:
```
**Página:** <url> · <estado da página>
**O que faz:** ...
**Factos permitidos:** ...
**Proibido até confirmar:** ...
**Problemas no cadastro:** ...
**[A CONFIRMAR]:** custo do produto, custo de envio, fornecedor, prazo de envio.
```

- **Curlify.** Página: https://homefyshop.online/products/curlify · no ar (template `curlify`). O que faz: modelador de caracóis automático e sem fios. Factos: sem fios; 6 níveis de calor, 150 a 200 °C; 3 cores. Proibido: "8 seconds per curl", "salon-quality", o preço riscado de 99. Cadastro: fabricante "Only 13 units left in stock!" (escassez falsa). Criativo: 1 vídeo UGC (lote 1, o mais forte).
- **Browfy.** Página: https://homefyshop.online/products/browfy · no ar (template `browfy`). O que faz: caneta de sobrancelha com 4 pontas. Prompts: `docs/runbooks/browfy-dreamina-prompts.md`. Marca do fornecedor visível nos vídeos aceite pelo dono (C-32/Q-39).
- **Musclefy.** Página: https://homefyshop.online/products/musclefy · no ar (template `musclefy`). O que faz: pistola de massagem. Proibido: alegações de dor ou recuperação. Atenção: só 41 em stock.
- **LiftPro.** Página: https://homefyshop.online/products/furnitures-liftpro · no ar (template `liftpro`). O que faz: alavanca e plataformas com rodas para mover móveis. Factos: rodas que giram 360°; pontas de borracha. Proibido: limites de peso ou alegações sobre costas e lesões. Cadastro: fabricante "Only 22 left in stock!". Criativo: 1 vídeo UGC (lote 1).
- **MixerPro.** Página: https://homefyshop.online/products/mixer-pro · no ar (template `mixerpro`). O que faz: garrafa liquidificadora portátil. Factos: 4 lâminas em aço inox; bebe-se da própria garrafa; carregamento sem fios. Proibido: "crushes ice in seconds" como tempo medido; "waterproof". Cadastro: fabricante "Only 9 left in stock!". Em aberto: o produto real tem "FRESH JUICE" impresso? Criativo: 1 vídeo UGC (lote 1).
- **Pedify.** Página: https://homefyshop.online/products/pedicure-callus-remover · no ar (template `pedify`). O que faz: removedor de calos com rolo. Cadastro: fabricante "Only 16 left in stock!".
- **Sleepfy.** Página: https://homefyshop.online/products/sleepfy · no ar (template `sleepfy`). O que faz: máscara de dormir com Bluetooth. Proibido: falar de insónia. Em aberto: o "Buy 1 Get 1 Free" do título existe mesmo no checkout?
- **Vacuum Turbo.** Página: https://homefyshop.online/products/vacuum-cleaner-turbo · no ar (template `vacuum`). O que faz: aspirador de mão sem fios que também sopra. Factos: sem fios; aspira e sopra; chega a cantos apertados. Proibido: "award-winning design". Criativo: 1 vídeo UGC (lote 1), a refazer (o bocal muda entre planos).
- **Glowfy Ball.** Página: construída (`pdp-glowfy`), mas o produto ainda usa o template `product`. O que faz: bola de basquete tamanho 7 com capa holográfica que reflete a luz; não acende sozinha. Prompts: `docs/runbooks/glowfy-ball-dreamina-prompts.md`. Cadastro: fabricante "Only 14 left in stock!"; "Glowing" no título; "patented" e "52% off" na descrição; preço "de" 117. Logo "F" de terceiro nas fotos do fornecedor.
- **Digital Spoon Scale.** Página: construída (`pdp-spoon`) com todos os assets, mas o produto ainda não usa o template `spoon`. O que faz: colher-balança digital. Prompts: `docs/runbooks/spoon-scale-dreamina-prompts.md`. 14 imagens na biblioteca do Klaviyo. Em aberto: apagar o preço "de"? Alguns botões gerados por IA mostram "+" e um ícone de ligar em vez de TARE, MODE e HOLD.

---

## 2. Páginas & Site (lista 1500780000006570)

Nome: `Produto · página de produto`. Tipo = Produto. → Produto = a task do produto.

| Nome | Estado | URL |
|---|---|---|
| Curlify · página de produto | publicado | https://homefyshop.online/products/curlify |
| Browfy · página de produto | publicado | https://homefyshop.online/products/browfy |
| Musclefy · página de produto | publicado | https://homefyshop.online/products/musclefy |
| LiftPro · página de produto | publicado | https://homefyshop.online/products/furnitures-liftpro |
| MixerPro · página de produto | publicado | https://homefyshop.online/products/mixer-pro |
| Pedify · página de produto | publicado | https://homefyshop.online/products/pedicure-callus-remover |
| Sleepfy · página de produto | publicado | https://homefyshop.online/products/sleepfy |
| Vacuum Turbo · página de produto | publicado | https://homefyshop.online/products/vacuum-cleaner-turbo |
| Glowfy Ball · página de produto | em revisão | https://homefyshop.online/products/glowfyball?view=glowfy |
| Digital Spoon Scale · página de produto | em revisão | https://homefyshop.online/products/digital-spoon-scale?view=spoon |

Descrição comum: "Seção `<nome da seção>` no tema publicado `WAREHOUSE + Browfy (rascunho 2026-12-08)`." Glowfy e Spoon acrescentam: "Falta ligar o template ao produto (só com o OK do dono). Glowfy espera as imagens do Dreamina."

Mais uma task, Tipo = Tema, estado em revisão:
- **Tema · edições só numa cópia nova.** O tema onde as páginas foram feitas está publicado. As próximas edições vão para uma cópia em rascunho (ADR-064).

---

## 3. Criativos (pasta Ads & Criativos, lista 1500780000006571)

Lote 1, de 05/12/2026: vídeos UGC em inglês dos EUA, feitos com Wan 3.0 no Picsart, atores em Seedream 5.0.

Campos: Formato = Vídeo UGC; Ferramenta = Picsart; → Produto. Estado: **em revisão**, porque as vozes ainda não foram ouvidas.

| Nome | Ângulo / hook | Link do ficheiro |
|---|---|---|
| Curlify · UGC · demo | demo, hook A, atriz Tessa | https://gcdn.picsart.com/editing-temp/7ebfb782-077a-49ae-b3f5-3ff87db82b48.mp4 |
| MixerPro · UGC · rotina | rotina, hook A, ator Cole | https://gcdn.picsart.com/editing-temp/c3c749d9-6e72-43c4-8126-f001908d9c04.mp4 |
| Vacuum Turbo · UGC · problema e solução | problema e solução, hook A, atriz Sierra | https://gcdn.picsart.com/editing-temp/0200c17c-25e9-4b11-bb1d-d235301960c6.mp4 |
| LiftPro · UGC · problema e solução | problema e solução, hook A, ator Jake | https://gcdn.picsart.com/editing-temp/1350664b-f087-4843-8c33-b1d1f7bfb516.mp4 |

Descrição comum: "Ficheiro `<nome>_v1`. Também no Picsart Drive, pasta `picsart-genai-mcp`; o link 'editing-temp' pode expirar. Falta: ouvir a voz, legendas e versão 4:5." No Vacuum Turbo: "Refazer: o bocal muda entre planos e há um plano a mais."

---

## 4. Assets (pasta Biblioteca, lista 1500780000006200)

Estado: disponível. Origem = IA. → Produto = Digital Spoon Scale. Código HF-xxx a continuar a partir da numeração já existente na lista.

| Nome (após o código) | Tipo de asset | Klaviyo id |
|---|---|---|
| homefy-spoon-hero-black-1200 | Hero | 418148595 |
| homefy-spoon-black-white-1200 | Foto | 418148631 |
| homefy-spoon-display-1200 | Foto | 418148638 |
| homefy-spoon-duo-counter-1200 | Foto | 418148643 |
| homefy-spoon-pot-1200 | Foto | 418148658 |
| homefy-spoon-problem-1200 | Foto | 418148669 |
| homefy-spoon-coffee-1200 | Foto | 418148686 |
| homefy-spoon-hanging-1200 | Foto | 418148721 |
| homefy-spoon-rice-1200 | Foto | 418148757 |
| homefy-spoon-white-1200 | Foto | 418148766 |
| homefy-spoon-scoop-flour-600 | GIF | 418148777 |
| homefy-spoon-pour-sugar-600 | GIF | 418148809 |
| homefy-spoon-weigh-beans-600 | GIF | 418148844 |
| homefy-spoon-tare-button-600 | GIF | 418148859 |

Descrição comum: "Na biblioteca do Klaviyo (id acima) e nos Files do Shopify. JPG 1200 px; GIF 600 px, 3 s."

---

## 5. Flows Klaviyo (pasta Email, lista 1500780000006573)

Nome: `HFxx Nome`. Link Klaviyo (flow) = `https://www.klaviyo.com/flow/<id>/edit`.

| Nome | Estado | Trigger | N.º de emails | Id | Emails (espera) |
|---|---|---|---|---|---|
| HF01 Welcome v3 | a otimizar | Entrou na Email List | 3 | UBPHwD | W01 (0) · W02 (+2 d) · W03 (+9 d, só sem compra) |
| HF02 Browse abandonment | ativo | Viewed Product | 1 | SRqQaF | B01 (+4 h) |
| HF03 Cart abandonment | ativo | Added to Cart | 1 | VWv57h | K01 (+2 h) |
| HF04 Checkout abandonment | a otimizar | Checkout Started | 2 | RtBEyz | C01 (+2 h) · C02 (+22 h) |
| HF05 Post-purchase | ativo | Placed Order | 2 | XTc9hw | P01 (0) · P02 (+14 d) |
| HF06 Shipping and tracking | ativo | Fulfilled Order | 1 | RJPFuR | T01 |
| HF07 Review request | ativo | Fulfilled Order | 1 | TLrzXb | PV01 (+14 d) |
| HF08 Back in stock | ativo | Subscribed to Back in Stock | 1 | WRa4Qm | BIS01 |
| HF09 Price drop | planeado | — | — | — | não construído |
| HF10 Customer comeback | ativo | Placed Order | 1 | YhiJSZ | R01 (+60 d, só sem nova compra) |
| HF11 Inactive subscriber | planeado | — | — | — | não construído |

O que vai na descrição de cada flow:

- **Todos os ativos:** "Ligado pelo dono a 05/12/2026. A entrega pelo domínio novo `send.homefyshop.online` ainda não foi provada."
- **HF01:** W01 e W03 mostram o código `HOMEFY10` em texto simples e dizem "valid for 14 days", mas o código no Shopify não tem data de fim.
- **HF04:** os assuntos de C01 e C02 foram mudados no Klaviyo e fogem da voz da casa, por causa dos pontos de exclamação.
- **HF02, HF03 e HF08:** ainda não foram testados com um evento real.

---

## 6. Semana (lista 1500780000006575)

### Rotinas

Para as 6 tarefas abaixo:
- marcar Rotina = sim;
- definir a recorrência no ClickUp; se a API não aceitar, definir à mão.

| Nome | Área | Quando | O que verifica |
|---|---|---|---|
| Rotina · Stock e preço dos fornecedores | Produto | todos os dias | produtos ativos esgotados ou com preço alterado |
| Rotina · Encomendas paradas | Operações | todos os dias | tracking sem movimento, vista "Paradas" |
| Rotina · Newsletters do dia | Marketing | todos os dias | a peça do Calendário com envio hoje |
| Rotina · Resultados de ads | Marketing | segunda | gasto, CPA e ROAS da semana; decisões pendentes |
| Rotina · Suporte da semana | Operações | sexta | n.º de tickets por tipo e por produto |
| Rotina · Margens | Produto | 1.º dia do mês | custo, envio e preço de cada produto ativo |

### Pendências que já existem

Para as 12 tarefas abaixo, marcar Rotina = não. A coluna "Quem" vai na descrição de cada task.

| Nome | Área | Quem |
|---|---|---|
| Glowfy Ball · corrigir o cadastro (fabricante, "Glowing", "patented", "52% off", preço "de" 117) | Produto | dono decide |
| Digital Spoon Scale · apagar o preço "de"? | Produto | dono decide |
| Ligar os templates `glowfy` e `spoon` aos produtos | Site | dono decide; a Glowfy só depois das imagens |
| Fabricante com escassez falsa ("Only N left in stock!") em vários produtos | Produto | dono decide; no lote 1 ficou "não alterar por agora" |
| Moeda: loja passou para USD (09/12); conferir catálogo da Meta, Klaviyo e a app de moedas | Operações | dono |
| Preencher fornecedores, custos e prazos de envio (shipping_policy em TODO) | Operações | dono |
| Klaviyo · arquivar o Welcome antigo `XPQTeT` (rascunho) | Marketing | dono |
| Klaviyo · rever os assuntos de C01 e C02 e o "valid for 14 days" do HOMEFY10 | Marketing | dono |
| Klaviyo · provar a entrega pelo domínio novo (email de teste no telemóvel) | Marketing | dono |
| Ouvir as vozes dos 4 vídeos do lote 1 | Marketing | dono |
| MixerPro · o produto real tem "FRESH JUICE" impresso? | Produto | dono |
| Glowfy Ball · gerar as imagens no Dreamina (18 slots) | Marketing | dono |

---

## 7. Doc "Procedimentos Homefy" (Space OPERAÇÕES & GESTÃO)

Uma página por caso. A política vem de `returns_policy.md` e de `shipping_policy.md`. A resposta ao cliente é sempre em inglês. O contacto é sempre `send@homefyshop.online`.

### Encomenda atrasada
1. Ver no Shopify a data da encomenda, o método de envio e o tracking.
2. A política diz:
   - Free Shipping sai em 1 a 3 dias úteis; Priority sai em 12 a 24 h;
   - a estimativa da loja é de 5 a 20 dias úteis depois do envio. Não é um prazo medido.
3. **Se não vai sair no prazo prometido** (ou em 30 dias, se não houve prazo): mandar o aviso de atraso da regra FTC (skill `delay-notice`). O aviso dá a nova data e a escolha entre aceitar ou cancelar com reembolso total.
4. **Se o tracking está parado há mais de 7 dias:** perguntar ao fornecedor e passar a task para *aguardar fornecedor*.

### Produto danificado ou errado
1. Pedir o número da encomenda e uma foto.
2. A política diz:
   - substituição ou reembolso total, incluindo o envio, sem custo;
   - muitas vezes o cliente nem precisa de devolver.
3. Decidir entre reenvio e reembolso e passar a task para *reembolso / reenvio*.
4. Registar o produto e o fornecedor na task.

### Devolução (mudança de ideia)
1. **Prazo:** 30 dias a contar da entrega.
2. **Estado do produto:** sem uso, no estado e na embalagem originais.
3. **Cuidado pessoal** (o que toca pele, cabelo ou pés): só fechado, na embalagem selada, salvo defeito.
4. **O envio de volta** é pago pelo cliente.
5. **Responder em até 2 dias úteis** com as instruções e a morada.
6. **Reembolso:** pelo meio de pagamento original, até 14 dias depois de receber a devolução.
   - Inclui o preço e o envio standard pago.
   - Não inclui a taxa de Priority Shipping.

### Chargeback
1. A task entra com prioridade alta.
2. Juntar as provas:
   - a encomenda;
   - o tracking e a entrega;
   - as mensagens trocadas com o cliente;
   - a política aceite.
3. Responder no prazo do processador de pagamento. O dono decide se contesta ou aceita.

### Produto esgotado no fornecedor
1. Confirmar com o fornecedor.
2. Pausar o produto (estado *pausado*) e propor ao dono parar os anúncios dele.
3. Encomendas já pagas:
   - avisar o cliente com a nova data ou oferecer cancelamento com reembolso total (regra FTC);
   - não deixar a encomenda parada sem aviso.
