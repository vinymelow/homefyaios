# ClickUp da Homefy: estado da montagem

Fundamento: plano do dono "ClickUp da Homefy — plano completo de implementação" (09/12/2026). Este arquivo guarda o que já existe e o que falta, para continuar sem refazer.

Conta do conector: a da Homefy. Workspace `90122193176`. Limite do conector: **100 chamadas por dia**.

## Feito em 09/12/2026

### Spaces e listas

| Space | ID | Pasta | Lista | ID da lista |
|---|---|---|---|---|
| PRODUTO | 1500780000002423 | — | Produtos | 1500780000006568 |
| | | — | Fornecedores | 1500780000006569 |
| | | — | Páginas & Site | 1500780000006570 |
| MARKETING (antes HOMEFY MARKETING) | 1500780000002323 | Conteúdos | Calendário de Conteúdos | 1500780000006198 |
| | | Conteúdos | Ideias | 1500780000006199 |
| | | Biblioteca | Assets | 1500780000006200 |
| | | Ads & Criativos (1500780000003552) | Criativos | 1500780000006571 |
| | | Ads & Criativos | Testes de ads | 1500780000006572 |
| | | Email (1500780000003553) | Flows Klaviyo | 1500780000006573 |
| OPERAÇÕES & GESTÃO | 1500780000002424 | — | Encomendas & Suporte | 1500780000006574 |
| | | — | Semana | 1500780000006575 |
| | | — | Projetos | 1500780000006576 |

### Estados

Todos como no plano. Produtos e Semana usam os estados do Space; as outras listas têm estados próprios. Assets passou a `disponível → arquivado`.

### Campos

Todos os campos do plano, por lista. Moeda: **EUR** (moeda base da loja no Shopify, conferida).

- Produtos: Margem = Preço de venda − Custo do produto − Custo de envio (fórmula).
- Relações com a lista Produtos: Páginas & Site, Criativos, Testes de ads, Assets, Calendário de Conteúdos, Encomendas & Suporte. Produtos → Fornecedor. Testes de ads → Criativos. Encomendas → Fornecedor.
- Opções escolhidas por mim (o plano não listava): Fonte da ideia, Tipo de fornecedor, Tipo de asset. "Dreamina" entrou em Ferramenta.

Notas técnicas: campos só por `field.create` genérico (`type` + `type_config`); relação usa `type_config.subcategory_id`; fórmula usa `CUSTOM_FIELD_<uuid com _>`; Spaces novos precisam da feature `custom_fields` ligada.

## Falta

1. **Vistas** (nenhuma confirmada; conferir se "Board por estado" ficou em Produtos): Board e Margens (Produtos), Por prazo (Fornecedores), Board (Criativos), Resultados (Testes de ads), Paradas e Por tipo e produto (Encomendas), Esta semana e Hoje (Semana).
2. **Modelos de task** (5): Produto novo, Briefing de criativo, Teste de ads, Incidência; `/nl MODELO` já existe.
3. **Rotinas** (6) na lista Semana, recorrentes.
4. **Flows Klaviyo**: 4 tasks (boas-vindas, carrinho abandonado, pós-compra, win-back).
5. **Produtos**: carregar do Shopify (só os com página própria ou todos: decisão do dono).
6. **Doc Procedimentos Homefy** com 5 páginas.
7. **Automações** (5), conferindo cada gatilho.
8. Renomear ou apagar os Spaces de exemplo "Space" e "Team Space": só com o "sim" do dono.

Usar `task.create_many` e sempre `query` nas respostas para caber no limite diário.

## Pacote de carga

Os dados que já temos (10 produtos, páginas, criativos, flows, assets, rotinas, pendências e procedimentos) estão prontos em `docs/runbooks/clickup-homefy-carga.md`. Carregar por essa ordem quando o limite voltar.

**Moeda (09/12/2026):** a loja passou para USD. Na carga, mudar os campos de moeda das listas (Custo do produto, Custo de envio, Preço de venda, Orçamento diário, Gasto, CPA, Valor) de EUR para USD (`field_option`/`field` update) antes de preencher.

## Prompts do Dreamina (10/12/2026)

Doc **Prompts Dreamina** no Space MARKETING, com uma página por produto (Browfy, Glowfy Ball, Digital Spoon Scale): https://app.clickup.com/90122193176/docs/2kxv728r-652. A fonte continua nos runbooks `*-dreamina-prompts.md`; se um mudar, atualizar o Doc.

## Prompts do Nano Banana 3, estáticos (11/12/2026)

Doc "Prompts Nano Banana 3 — estáticos" no Space MARKETING: https://app.clickup.com/90122193176/docs/2kxv728r-672
Páginas: Método e regras, Curlify, MixerPro, Furniture LiftPro. Fonte: `docs/runbooks/nb3-*.md`.
