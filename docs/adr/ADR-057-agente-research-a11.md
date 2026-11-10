# ADR-057 — Agente Research (A11): garimpa e tria antes do A1; o modelo relata, o código decide (M14)

- **Status:** Aceita
- **Origem:** Pacote de formação enviado pelo dono em 06/11/2026 (`jarvis-research.zip`: ficha "R0 Research", 4 skills, `thresholds.yaml`, esquema do dossiê, 10 casos). Delegação do dono em 10/11/2026: "execute agora, sem minha permissão; se for necessário alterar o começo, o meio ou o fim, fique à vontade". RECONCILIATION Q-28 (o conflito) e G-197 (a decisão). ADR-044 (M5a), ADR-049 (o molde de como entra um agente), ADR-023 (elenco), ADR-034 (runtime e modo falso). INV-001, INV-004, INV-005, INV-009, INV-010, INV-011, INV-013.
- **Data:** 2026-11-10

## Contexto

O pacote traz um método com valor: rotas de caça no Winning Hunter, validação em 7 passos, 5 portões de evidência de 1 a 5 (nota = soma × 4), teste de saturação, mapa de ângulos e 3 hipóteses de lacuna. Ele colide com o que estava aprovado (Q-28):

- D-04 e ADR-044 §1 diziam "nenhum agente novo"; o pacote cria um.
- D-05 diz Winning Hunter só de leitura; o pacote usa três ferramentas de escrita.
- O dossiê do pacote usa dólares decimais e JSON Schema; aqui o contrato é zod e o dinheiro é inteiro em centavos (INV-005, INV-010).
- O pacote deixa o modelo calcular a nota, a economia e a decisão.

Hoje todo candidato da descoberta termina `NEEDS_DATA` (falta o custo), então a lista do dono não tem ordem útil.

## Decisão

1. **O agente entra no elenco como A11**, nome `research`, ficha `.claude/agents/a11-research.md`, modelo `opus`. Supera a D-04 **só em parte**: o A1 continua com os dois modos; o A11 garimpa e tria **antes** do A1.
2. **A D-05 fica.** No app o A11 só tem `wh_check_credits`, `wh_search` (tipos `product`, `facebook_ad`, `tiktok_ad`, `shopify_store`) e `fetch_page`. As escritas do pacote (seguir marca, seguir loja, salvar anúncio, favoritar página) são proibidas na ficha e nas skills. As skills descrevem as rotas **pela intenção** e dizem quais existem no app hoje; as outras só no modo manual, com o MCP do Winning Hunter, lendo a lista de ferramentas antes e sem adivinhar nome de filtro.
3. **O modelo nunca decide.** O agente relata fatos, portões de 1 a 5 com os ids da evidência, insumos de economia e hipóteses. O **código** (`packages/core/src/research.ts`, puro e determinístico) calcula:
   - nota = soma dos cinco portões × 4; portão sem fato registrado vale 1;
   - margem = preço − (custo + frete + preço × taxa de pagamento + preço × reserva de devolução); `cpa_max` = razão × margem. Só inteiros: centavos e pontos-base. Arredonda **contra** o negócio: taxa e reserva para cima, `cpa_max` para baixo;
   - eliminatórios (qualquer um para): conformidade = 1; demanda = 1; preço do concorrente fora da faixa sem kit com nome que o traga para dentro; `cpa_max` abaixo do piso;
   - saturação: líder com mais anúncios ativos que o limite **e** em queda **e** nenhuma hipótese viva → lacuna = 1 e para;
   - decisão: `PROCEED` (nota ≥ mínimo, sem eliminatório, fornecedor ≥ 3, custo cotado); `INVESTIGATE` (mesma nota, mas algo pendente); `STOP` (o resto);
   - "conte marcas, não páginas": agrupa anunciantes pelo domínio registrável da página de destino.
   Se a nota ou a decisão escritas pelo modelo divergem, **vale a do código** e a divergência vai ao log só com números e rótulos.
4. **Os números vivem em `knowledge/ops/research.yaml`** (valores iniciais do pacote; o dono edita), validados com zod. Nenhum limite no código. O Instrutor não pode mudar esse arquivo (`knowledge/ops/` é caminho proibido para revisões).
5. **Contrato** (`packages/contracts/src/agents/research.ts`, versão 1.0.0): `ResearchReport` (resumo da sessão, um `ResearchDossier` por candidato da lista curta, os cortes da triagem com a regra). Dinheiro em centavos; toda evidência com ferramenta, URL, data e confiança; exatamente 3 hipóteses; frase de cliente com menos de 15 palavras e a URL.
6. **Banco:** migração `0041_research_agent`, reversível. Aceita `A11` onde hoje se aceita `A10` e acrescenta a `discovery_candidates` as colunas anuláveis `research`, `research_score` e `research_decision`.
7. **No lote de descoberta** (`apps/alfred/src/discovery/batch.ts`): depois de montar os candidatos e **antes** do A1, o A11 roda **uma vez** com o lote como dado não confiável. O código calcula nota e decisão. Quem parou é gravado com o motivo e **não gasta chamada do A1**; o resto vai ao A1 pela nota. Evento novo `discovery.research.completed` (ator `agent:A11`). O custo de IA vai ao livro de custos.
8. **Falha segura (INV-011).** Research desligado, desativado, com erro, saída inválida ou teto estourado: o lote segue **igual a antes** (por dias no ar, todos pelo A1) e o motivo curto diz que ele não rodou e por quê.
9. **Tela Descoberta:** por candidato, a nota e a decisão em português ("Vale testar", "Investigar", "Descartado"), o problema em uma frase e a lacuna 1; e a lista fechada "Descartados pelo Research (n)". A ordem usa a nota do Research.
10. **O leitor do Winning Hunter passa a chegar ao runtime dos agentes.** Antes, `main.agents.ts` montava o runtime sem ele e `wh_search` respondia "não conectado" ao A2 mesmo com a conta ligada. Agora o mesmo leitor vai ao lote e ao runtime.

## O que NÃO está provado

- **Os nomes e campos das ferramentas do Winning Hunter citados no pacote não foram verificados.** O conector daqui foi escrito a partir da documentação e nunca falou com uma conta de verdade (P-05).
- No app o Winning Hunter só devolve título, URL, plataforma e dias no ar. Receita da loja, anúncios ativos por página, alcance e gasto ficam nulos: os portões de demanda e de lacuna saem fracos até a fase 2.
- A qualidade do agente com modelo de verdade (os casos 2, 5 e 10 das avaliações) e o custo real por lote.
- Os testes de ponta a ponta (`e2e/tests/m5a.spec.ts`) foram ajustados, mas não rodaram nesta entrega.

**Fase 2** (conector MCP fixado, com trava da lista de ferramentas e campos mais ricos) só começa **depois do primeiro garimpo real do dono**.

## Consequências

- O dono vê primeiro os melhores candidatos, com o porquê; o A1 deixa de gastar com quem já parou.
- Custo novo: uma tarefa do A11 por lote, com teto duro (US$ 3,00, 40 turnos, 15 minutos, 20 buscas e 20 páginas; `AGENT_*_A11`).
- As páginas dos concorrentes passam a ser lidas antes do Research (uma vez só; o A1 reusa).
- Os números do dono são rígidos: com faixa de 29 a 59 dólares e piso de 15, a margem precisa passar de 30 dólares. Muitos candidatos vão parar na economia até o dono ajustar o arquivo ou trazer cotação.
- Sem cotação do fornecedor nenhum candidato chega a `PROCEED`: o máximo é `INVESTIGATE`.

## Reversão

- Rápida, sem código: `enabled: false` em `knowledge/ops/research.yaml`, ou desativar o A11 na tela Agentes. O lote volta a rodar como antes.
- Completa: reverter os commits. A migração `0041` desce limpa enquanto o A11 não tiver gravado nada; depois disso ela recusa de propósito (nada se apaga, INV-009) e as colunas ficam.

## Alternativas descartadas

- **Absorver o método no A1 e no A2, sem agente novo** (a recomendação inicial da Q-28). O dono delegou a decisão e pediu o agente; a triagem antes do A1 separa bem o custo e a responsabilidade.
- **Deixar o modelo calcular a nota e decidir**, como no pacote. Uma conta errada ou um texto de fora mudaria quem segue; dinheiro e decisão são do código (INV-004, INV-010).
- **Liberar as escritas do Winning Hunter com limite por sessão.** Fere a D-05 e a INV-001; nenhuma escrita tem executor nem reversão.
- **Guardar o dossiê em dólares decimais.** Fere a INV-010.
- **Ligar já o MCP do Winning Hunter no app.** Os nomes não estão verificados; fica para a fase 2.
- **Usar só os cortes do modelo na triagem como decisão final sem regra.** O corte precisa citar uma das cinco regras fechadas; candidato que o agente não citou não é descartado, segue para o A1.
