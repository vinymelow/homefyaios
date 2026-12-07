---
doc: claude/mapa-do-sistema.md
versao: 2.1
data: 05/12/2026
dono: Claude (propõe) · Vinycius (aprova)
revisao: a cada doc novo ou mudado
---

# Mapa do sistema · Newsletter Homefy

Índice da knowledge base. Diz o que cada doc faz, quando lê-lo e qual doc é dono de cada tipo de regra. Uma regra vive num só doc; os outros apontam para ele. Em conflito entre docs, vale `registo/decisoes.md` pela data mais recente.

## 1. Estado da KB (05/12/2026)

| Leva | O quê | Estado |
| --- | --- | --- |
| 1 | Marca | **Brand book v1.0 (12/2026) é a base (D36)**: `claude/marca-brandbook.md` + `marca/design-system/`. `marca-tokens.json` v3 e `marca-visual.md` v3 alinhados; `marca-identidade.md` e `marca-voz.md` com o envio a $9 (D39); `marca-email.md` ainda da v1 (rever no próximo M6) |
| 2 | Núcleo operacional: mapa, modos, configuração, shopify, checklist, decisões, envios | Feita (03 e 04/12/2026); `envio/configuracao.md` v1.2 a 05/12 (D39) |
| 3 · KB | Biblioteca, gerador, protocolos, testes, cópia das instruções | Feita a 04/12; **gerador v3.2 e 8 templates HT01–HT16 gerados a 05/12 (D36, D39, D40, D41)**; hero playbook (D37); `biblioteca/blocos.md` v2 e `biblioteca/imagens.md` v2 (D40) |
| 3 · contas | Imagem 600 × 1, logotipo fundo escuro, ícones navy, Universal Content no Klaviyo | P0 do Klaviyo e do Shopify passaram a 05/12 (D35). Biblioteca do Klaviyo com a mídia da loja (D40). Spacer, logotipo fundo escuro e ícones navy subidos a 05/12 (D42). Universal Content HB01, HB12, HB15 e popup `RUDGxC` na v3 a 05/12 (D43) |
| 4 · plano | Fundação de email: flows, famílias de template, kits de produto, GIFs, hero | Proposta em `propostas/plano-fundacao-email.md` (§1 decidido: D34/D36). Os kits de produto e os GIFs estão no Klaviyo desde 05/12 (D40) |

O que bloqueia o primeiro envio está no §8. Enquanto um doc obrigatório não existir ou um item do §8 estiver aberto, o pedido que depende dele não avança: o Claude diz o que falta.

## 2. Docs e quando ler

| Doc | Função | Ler quando |
| --- | --- | --- |
| `claude/mapa-do-sistema.md` | Este índice e o estado | Início de cada chat |
| `claude/marca-brandbook.md` | **Brand book v1.0 transcrito: a base de marca** (estratégia, voz, cor, tipo, logotipo, fotografia, layouts, a corrigir) | Antes de qualquer copy, hero ou HTML |
| `marca/design-system/README.md` · `tokens.css` | Design system "Homefy Brand Guidelines": direção A escolhida, regras da direção, tokens CSS | Ao mexer em tokens ou no gerador |
| `claude/instrucoes-project.md` | Cópia literal das instruções em uso (v1.5, colada a 05/12) | Quando as instruções mudarem |
| `claude/metodo.md` | Princípios, erros a evitar, receitas genéricas (método, não factos) | Ao desenhar processos novos |
| `fluxo/modos.md` | Modos M1 a M6: entrada, saída, exemplo | Ao receber qualquer pedido |
| `biblioteca/hero-playbook.md` | **Hero: foto inteira com texto e botão desenhados, camadas, zona, copy, prompts, escolha, revisão** | Em cada hero (M1, M2) |
| `biblioteca/categorias.md` | **Sinal no brief → template HTNN → audiência**; desempate; flows HF01–HF11; rotação (v2, D41) | M1, M5, logo na resposta 1 |
| `propostas/catalogo-templates.md` | Catálogo aprovado: 20 templates em 6 famílias, 11 flows, porquê de cada um, ondas | Ao criar um template novo |
| `biblioteca/blocos.md` | Os 15 blocos HB: dados, regras, formatos de texto com foto, **mídia do Klaviyo por bloco (§3)**, linha 600 × 1 | Ao montar qualquer email |
| `biblioteca/templates.json` | Cada template como lista de blocos | Ao montar qualquer email |
| `biblioteca/gerador/` | `lib_blocos.py` (v3.3), `montar_templates.py`, `montar_flows.py`, `compor_hero.py` (v3) | Para gerar o HTML e o hero; nunca editar os gerados à mão |
| `biblioteca/templates/htNN-<nome>.html` | 8 templates gerados a 05/12 (v3.3); ficam na KB, não sobem ao Klaviyo como base (D43): HT01, HT02, HT03, HT04, HT07, HT11, HT12, HT16, cada um com `-preview.html` | Como ponto de partida de cada email |
| `biblioteca/flows.md` | Índice dos flows (HF01 a HF10), IDs e estado (v3) | Antes de mexer num flow |
| `politicas/gerar_politicas.py` · `politicas/saida/` | **Políticas da loja (D45)**: envio, devoluções, termos, privacidade, contacto e abertura da página `contact`, em HTML com o design system; previews em `politicas-homefy-preview.html` | Antes de citar prazos, devoluções ou dados pessoais; antes de gravar políticas no Shopify |
| `biblioteca/flows-v3/<codigo>.html` | **Emails dos flows na v3 (D42)**: 13 no Klaviyo, todos em rascunho: os 8 de base e os 5 novos W02, W03, B01, K01, R01 (D44). Gerados por `montar_flows.py` | Ao mexer num flow |
| `biblioteca/flows/<flow>/` | Planos e IDs de cada flow; HTML v1 só como histórico | Para o plano e os IDs |
| `biblioteca/imagens.md` | **Inventário da biblioteca do Klaviyo (kits de produto, capas, GIFs, banners, o que não usar), regras de peso, imagens fixas e IDs do Universal Content** | Ao escolher qualquer imagem; antes de mexer em HB01, HB12, HB15 |
| `envio/configuracao.md` | Remetente, listas, rodapé, oferta de envio, mercados, conformidade | M1, M2, M5; antes de qualquer escrita no Klaviyo |
| `envio/audiencias.md` | Segmentos com IDs, quem recebe cada envio (§4), D21 | Ao escolher a audiência |
| `envio/tags.md` | Tags do Klaviyo e propriedades de perfil | Ao criar campanha ou flow |
| `protocolos/shopify.md` | Conta esperada, consultas testadas, preço e nomes | Sempre que um email mostra produto ou preço |
| `protocolos/klaviyo.md` | Conta esperada, permissões, receitas, imagens, biblioteca fixa | Antes de qualquer chamada ao Klaviyo |
| `protocolos/clickup.md` | Task-modelo e estados (sem espaço da Homefy ainda) | Quando o brief vier do ClickUp |
| `qa/checklist.md` | Portões P0 a P5, estados, controlos com evidência | Antes de cada entrega e de cada escrita |
| `qa/testes-regressao.md` | T01 a T26 e resultados | A cada versão grande; num chat de teste |
| `registo/decisoes.md` | Decisões datadas, fonte única de regras novas | Em conflito entre docs; no fecho de cada chat (M6) |
| `registo/envios.md` | Histórico de envios e rotação | M1 e M5 |
| `marca-identidade.md` · `marca-voz.md` · `marca-email.md` | Marca (identidade e voz já com o envio a $9; email da v1) | Só com o brand book ao lado |
| `marca-visual.md` · `marca-tokens.json` | Resumo visual e tokens v3 (derivados do brand book) | Ao montar HTML |
| `marca-pendencias.md` | O que falta decidir e o que a loja contradiz | Antes de usar uma regra [A CONFIRMAR] |
| `biblioteca/templates/new-in/` | NI01 e NI02, feitos à mão (antecessores do HT02 e do HT01) | Só como histórico |
| `propostas/` | Plano da fundação, catálogo de templates, instruções v1.2 a v1.5 | Quando o Vinycius as pedir |

## 3. Dono de cada tipo de regra

| Tipo de regra | Doc dono |
| --- | --- |
| Papel, limites, portões (resumo) | Instruções do projeto |
| **Marca: estratégia, voz, cor, tipo, logotipo, fotografia** | **`claude/marca-brandbook.md`** (resumo para email em `marca-visual.md`, tokens em `marca-tokens.json`) |
| Hero | `biblioteca/hero-playbook.md` + `compor_hero.py` |
| Modos de trabalho | `fluxo/modos.md` |
| Escolha do template e rotação | `biblioteca/categorias.md` (catálogo em `propostas/catalogo-templates.md`) |
| HTML de cada bloco, linha 600 × 1, formatos de texto com foto, mídia por bloco | `biblioteca/blocos.md` + `biblioteca/gerador/lib_blocos.py` |
| **Que imagem existe, onde, com que peso, e o que não se usa** | **`biblioteca/imagens.md`** |
| Remetente, rodapé, oferta de envio, mercados | `envio/configuracao.md` |
| Audiências | `envio/audiencias.md` |
| Preço, `compareAtPrice`, nomes de produto, stock | `protocolos/shopify.md` |
| Escrita no Klaviyo | `protocolos/klaviyo.md` |
| Controlos de qualidade | `qa/checklist.md` |
| Regra nova ou exceção | `registo/decisoes.md` primeiro, depois o doc dono |

## 4. Fontes, por ordem

1. Docs da KB (este índice); em marca, `claude/marca-brandbook.md` primeiro; em imagens, `biblioteca/imagens.md`. O artifact antigo do brand book (https://claude.ai/artifact/J59TdUVKErfZjyBi5iHtWs, linho e verde) está **substituído** pelo brand book v1.0.
2. Shopify e site da Homefy (nomes, preços, links, políticas), lidos no dia e datados.
3. O brief do pedido.

`claude/metodo.md` é método. Nunca é fonte de factos.

## 5. Leva 3 · o que está feito e o que falta

| Peça | Onde vive | Estado |
| --- | --- | --- |
| Biblioteca de imagens | Klaviyo + `biblioteca/imagens.md` | **Mídia da loja importada a 05/12 (D40)**: 7 kits de produto, 62 capas, 18 GIFs, banners. Logotipo fundo escuro, ícones navy e spacer subidos (D42). Faltam: versões leves dos ficheiros pesados à medida que forem usados; lista dos vídeos |
| Universal Content | Klaviyo | **HB01, HB12, HB15 na v3 desde 05/12 (D43)**, com a linha 600 × 1; nomes no Klaviyo ainda H01, V01, R01 (renomear a pedido) |
| Audiências | `envio/audiencias.md` + Klaviyo | Feito (03/12) |
| Tags | `envio/tags.md` + Klaviyo | Feito (03/12) |
| Flows base | `biblioteca/flows.md` + Klaviyo | **13 emails na v3 (D42, D44)**; 9 flows live (D47), remetente `hello@send.homefyshop.online`; arquivar `XPQTeT`; HF09 e HF11 por fazer |
| Blocos, templates, categorias, gerador | `biblioteca/` | **v3.2 a 05/12**: catálogo por objetivo (D41), 8 templates com nome legível, renders 600/375 sem transbordo |
| Hero | `biblioteca/hero-playbook.md` + `compor_hero.py` | v3 a 05/12; fotos de base nos kits do Klaviyo (enviadas no chat); falta `Montserrat-Light.ttf` na KB |
| Protocolo Klaviyo | `protocolos/klaviyo.md` | Escrito 04/12; receitas de campanha por testar |
| Protocolo ClickUp | `protocolos/clickup.md` | Modelo escrito; espaço da Homefy por criar |
| Testes de regressão | `qa/testes-regressao.md` | Escritos (T01 a T26); nenhum corrido |

## 6. Conectores

| Conector | Conta esperada | Estado | Uso |
| --- | --- | --- | --- |
| Shopify | Homefy (`homefyshop.online`) | **P0 passou a 05/12/2026** (D35) | Só leitura; escrita só a pedido explícito (D11); P0 de novo em cada chat |
| Klaviyo | Homefy (`TJT57f`) | **P0 passou a 05/12/2026** (conta "Homefy", `homefyshop.online`) | Conforme as instruções e `protocolos/klaviyo.md`; P0 de novo em cada chat |
| ClickUp | Espaço HOMEFY MARKETING (lista Calendário de Conteúdos) | **P0 passou a 05/12/2026** | Leitura; escrita só a pedido explícito (D42) |
| Figma | Ficheiros Homefy (não existem) | Conta que não é da Homefy | Não usar; decidir se a Homefy terá Figma |
| Discounty | — | Conta que não é da Homefy | Não usar |

O Claude não consegue descarregar ficheiros dos CDN do Klaviyo e do Shopify neste ambiente (testado a 05/12): imagens para o `compor_hero.py` vêm do Vinycius, pelo chat ou por uma pasta do computador.

## 7. Como atualizar a KB

- Doc muda só a pedido do Vinycius ou no modo M6, e o Claude diz qual doc mudou.
- Cada regra nova entra primeiro em `registo/decisoes.md` (data, decisão, quem, onde aplicada).
- Cada doc tem cabeçalho com versão, data e dono.
- Escrita na KB com o Projects tool (`project_write`, só texto). PDFs, imagens e fontes carrega-os o Vinycius no Project.

## 8. Antes do primeiro envio (bloqueios abertos)

| # | Bloqueio | Quem | Desbloqueia |
| --- | --- | --- | --- |
| 1 | 9 flows live desde 05/12 (D47). Antes de haver tráfego: arquivar `XPQTeT` (substituído por `UBPHwD`), testar B01/K01 com um evento real e provar que os emails chegam (testes de 05/12 não chegaram) | Vinycius | Entrega; flows HF01 a HF10 |
| 2 | Políticas: rascunho v1 feito (D45); faltam os factos TO CONFIRM (prazos, alfândega, morada de devolução, telefone, ferramentas de análise), a aprovação e a gravação no Shopify | Vinycius | D16, publicar o popup `RUDGxC`, prazos no HF3 |
| 3 | Popup `RUDGxC` já na v3 (D43); publicar só depois das políticas (D16) | Vinycius | Captação de inscritos |
| 4 | Criar as 4 coleções por território (Organize, Comfort, Care, Little joys) | Vinycius | HB14 |
| 5 | Domínio de envio `send.homefyshop.online` autenticado (D47); falta provar a entrega (Spam, propagação do DNS), subir o DMARC de `p=none` e decidir o remetente padrão da conta | Vinycius | Entregabilidade |
| 6 | Loja: lista "To fix" do brand book e textos do tema que contradizem a D39 (banner, "first-time customers", SMS) | Vinycius | Coerência entre email e loja |
| 7 | Aprovar os 8 templates (P3) e o primeiro teste no telemóvel | Vinycius | Estado 5 do primeiro email |
| 8 | Carregar no Project: PDF do brand book, `Montserrat-Light.ttf`, SVGs dos logotipos | Vinycius | Hero final; brand book original na KB |
| 9 | `HOMEFY10` criado na Shopify a 05/12 (10%, 1 uso por cliente, sem fim; D47). Falta decidir os "14 dias" nos emails e testar o código num checkout real | Vinycius | Boas-vindas e popup |
