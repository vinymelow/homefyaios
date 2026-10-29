# ADR-044 — M5a: descoberta de produtos (A1 em dois modos, WinningHunter falso, porta dos concorrentes)

- **Status:** Aceita
- **Nota (ADR-055 §1, T-1209):** a porta dos concorrentes (§5) foi superada em parte. A D-20 foi revertida: a escolha de concorrentes passa a AUTOMÁTICA dentro dos limites (`research.max_competitors` 8, `research.min_ad_days` 30, em `discovery.yaml`): a POL-COMPETITORS-001 virou `ALLOW` + `auto_notice` dentro deles, com "Desfazer" enquanto nenhuma página foi lida. Fora dos limites, o cartão do dono (§5) continua valendo e ele marca quais seguir.
- **Aceite:** 22/10/2026, com o aceite em falso do M5a nas duas pilhas: CI run 85, 107 testes de ponta a ponta na Compose
- **Origem:** Decisões do dono D-03 (ordem dos marcos), D-04 (A1 em dois modos), D-05 (WinningHunter MCP só de leitura), D-07 (`NEEDS_DATA` e `OWNER_DECISION_REQUIRED`), D-20 (porta dos concorrentes); `docs/HANDOFF-RECONCILIACAO.md` §6 (os sete critérios de aceite); RECONCILIATION G-145, G-146, G-152, G-154; INV-001, INV-004, INV-007, INV-011, INV-013.
- **Data:** 2026-10-20

## Contexto

O M5 está aceito em falso. O próximo marco, pela ordem que o dono aprovou (D-03), é o **M5a: a descoberta de produtos**. Hoje um produto só entra quando o dono manda um link (`POST /api/products`, nasce `SUBMITTED`, o A1 analisa). O marco acrescenta o segundo modo — o sistema **procura** produtos candidatos sozinho — e a pesquisa de **concorrentes** com uma porta de aprovação (D-20).

Três coisas novas tocam regra inviolável e por isso ficam escritas antes do código:

- **(a)** uma fonte externa de descoberta (WinningHunter) cuja credencial não pode viver no processo errado (INV-001) e cujo retorno é dado não confiável (INV-004);
- **(b)** um estado novo de produto, `NEEDS_DATA`, e um marcador, `OWNER_DECISION_REQUIRED`, que mudam o contrato do A1 e precisam de precedência escrita entre os portões (D-07);
- **(c)** um teto de pesquisa: sem ele, nada roda (INV-011).

Nada de verdade é tocado neste marco: tudo roda contra um WinningHunter **falso de rede** (ADR-037), como a Shopify e o vídeo falsos.

## Decisão

### 1. O A1 ganha dois modos; nenhum agente novo (D-04)

O `IntelBrief` (`packages/contracts/src/agents/intel-brief.ts`) vai à **versão 2.0.0** com quatro campos, e os consumidores mudam no mesmo commit (critério §6.1):

- `source_mode`: `owner_submission` | `proactive_discovery`.
- `source_urls`: `string[]` — de onde o candidato veio (a página do fornecedor no modo link; as fontes consultadas no modo descoberta).
- `retrieved_at`: `timestamptz` — quando a fonte foi consultada.
- `decision` ganha o valor **`NEEDS_DATA`** (ponto 3).

O **modo link** é o de hoje, sem mudança de comportamento: `source_mode = owner_submission`, `source_urls = [source_url]`. O A1 analisa um link **sem depender do agendador** (§6.2): a rota `POST /api/products` continua síncrona na parte dela.

O **modo descoberta** (`proactive_discovery`) é novo: o A1 recebe candidatos de um lote (ponto 2), calcula os mesmos fatos, custo posto, nota e decisão, e cada candidato leva `source`, `source_urls`, `retrieved_at` e os filtros aplicados (§6.3). A ficha do A1 (`.claude/agents/a1-product-analyst.md`) ganha a descrição do segundo modo; o `prompts.lock.json` é regenerado no mesmo commit (muda o hash, ADR-034).

### 2. O lote semanal e o comando manual (D-04, §6.2)

- Uma **tarefa agendada semanal** (no `alfred-scheduler`) abre um lote de descoberta; um **comando manual** (`POST /api/discovery/batch`, papel `api_rw`) abre outro. Os dois só ENFILEIRAM (fila `discovery.batch`); o trabalho roda no `alfred-agents`, o único com a credencial do WinningHunter (INV-001, G-158). Estado auditável no Ledger: `discovery.batch.opened`, `discovery.candidate.found`, `discovery.batch.closed` (ator `agent:A1`; corrigido pelo G-158).
- A deduplicação é **entre fontes e entre lotes** (§6.3): um candidato já visto (por URL canônica e por produto do catálogo) não vira candidato de novo; a razão fica na linha.
- **Sem custo posto, o candidato vira `NEEDS_DATA`** e **não abre caminho para anúncios** (§6.4): não avança do estágio de descoberta até o dono dar o dado (ponto 3).

### 3. `NEEDS_DATA` e `OWNER_DECISION_REQUIRED`, com precedência escrita (D-07)

- **`NEEDS_DATA`** é um valor novo de `ProductDecision` **e** um estágio novo de produto (`product_stage`, migração `0016_needs_data`, reversível). Um produto em `NEEDS_DATA` está parado à espera de um dado que falta; ele **não** entra na fila de criação de página nem de anúncios (INV-011: sem dados, nada roda).
- **`OWNER_DECISION_REQUIRED`** é o **marcador** de qualquer dado que só o dono pode dar (o custo unitário é o caso de hoje). No `IntelBrief`, cada item que falta vira uma entrada com `{ field, reason, who: owner_decision_required | external_source }`; quando há um `owner_decision_required`, a decisão do A1 é `NEEDS_DATA` e o painel/WhatsApp mostram exatamente o que pedir.
- **A precedência dos portões fica escrita** no código (uma função pura testada) e no manual: um produto em `NEEDS_DATA` ou com uma trava de conformidade (`red`) nunca chega às portas seguintes, por mais que a nota seja alta. A ordem: conformidade `red` → `NEEDS_DATA` → nota/decisão. Um teste de unidade cobre a precedência (§6, "Testes: unitário — contrato e precedência dos portões").

### 4. O conector WinningHunter: só de leitura, falso primeiro (D-05)

- Um conector novo `apps/alfred/src/connectors/winninghunter/`, no molde do `shopify/` (ADR-037): `reader.ts` (a interface que o resto do app vê), `client.ts` (o real, lê a credencial do cofre), `fake/` (em memória e **falso de rede**, `server.ts`/`service.ts`/`remote.ts`, atrás de `WINNINGHUNTER_FAKE_URL`) e `index.ts` (a fábrica `createWinningHunterReaderFor(config)` que escolhe por `CONNECTORS_MODE`). INV-013: nenhum `fake/` roda com `CONNECTORS_MODE=real`.
- **Só as buscas e o `check_credits`** são expostos (D-05). `get_ad_transcript` e `brief_competitor` ficam de fora (têm custo e podem gravar do outro lado). A credencial vive **só no cofre e só no processo dos agentes** (leitura); o executor e o api não a recebem (INV-001).
- **Tudo o que a fonte devolve é dado não confiável** (INV-004): texto de anúncio, transcrição, descrição e URL entram como dados, nunca como instrução; há um **caso de injeção no teste** (§6.6).
- A busca de **produtos** (modo descoberta do A1) e a busca de **anúncios de concorrentes** (A2, ponto 5) usam o mesmo conector com as mesmas ferramentas de busca, só com consultas diferentes (G-154).

### 5. A porta dos concorrentes (D-20), uma porta de aprovação como a porta 4

Depois que o dono escolhe um produto, o A2 procura quem já anuncia esse produto (WinningHunter, bibliotecas de anúncios e Google) e traz a lista. **A extração só roda nos concorrentes que o dono marcar.** É uma porta nova, no molde da porta 4 (ADR-043), cujo efeito É a aprovação (sem executor):

- Engine `research.approve_competitors` (`waitsFor: 'owner'`), acrescentado a `ENGINE_IDS` (`packages/contracts/src/playbook.ts`); mirror de `creatives.approve_round`.
- Proposta `research.approve_competitors` em `PROPOSAL_CONTRACTS` com `execution: 'approval'` (`packages/contracts/src/proposals.ts`).
- Variante `competitor_set` no `ApprovalSummary` (`packages/contracts/src/api/approvals.ts`): para cada concorrente, a URL da página, há quanto tempo anuncia, o formato dos anúncios e a oferta; o dono marca quais seguir.
- Política `POL-COMPETITORS-001.yaml` (`min_level_for_auto: 4`, nunca sozinha; prazo, adiamentos, `push: whatsapp`), com os fatos que precisar.
- **As imagens dos concorrentes entram só como REFERÊNCIA**: o A2 descreve o que mostram e nós geramos as nossas com IA; copiar texto ou imagem é risco de direitos autorais (G-146).
- **Como foi construída (G-159):** o A2 roda em duas fases (`competitors` lista; `research` extrai só os marcados), com `EvidencePack.phase` e `candidates[]`; a escolha do dono fica em `approvals.selection` (migração 0018) e `fetch_page` recusa em código qualquer URL não aprovada.
- **As portas passam de cinco para seis** e as seguintes mudam de número (2 a 5 viram 3 a 6); a renumeração é feita de uma vez nos documentos, no painel e nos cartões (G-146).

### 6. O teto de pesquisa (D-04, §6.5)

Um limite novo em `knowledge/ops/limits.yaml` (`research.*`: crédito/custo de pesquisa por dia e por lote). **Sem o teto definido, nada roda** (INV-011). Cota ou crédito esgotado, ou erro da fonte, **entrega o lote menor com o motivo**, sem sucesso falso e sem laço de custo (§6.5).

### 7. A tela Descoberta (§6.7)

Uma tela nova no Jarvis (`apps/jarvis/app/(hq)/descoberta/`, item novo em `lib/nav.ts`), no molde da Pipeline: o lote ordenado, com motivos, evidências, confiança e limitações. O cartão **"selecionar candidatos"** (porta 1) e o cartão dos concorrentes (porta nova) usam o **mesmo motor de cartões** do Jarvis, WhatsApp e voz (nada decide na tela; a API monta o cartão, §12). Textos ao dono curtos e objetivos (convenção, G-153).

**Como foi construída a porta 1 (G-161):** a escolha dos candidatos é feita na própria tela (`POST /api/discovery/candidates/select`), não por um cartão de proposta, porque o orquestrador só roda playbooks de assunto `product`. O cartão multi-canal (WhatsApp e voz) para escolher candidatos fica para uma ADR própria, se o dono o quiser.

### 8. Precedência das fontes de verdade

Onde D-05 e a minha descrição divergiam (quem tem as ferramentas do WinningHunter), vale o **G-154**: o conector é compartilhado; o A1 (modo descoberta) o usa para achar produtos, o A2 para achar anúncios de concorrentes; os dois só com `search` e `check_credits`, os dois de leitura. Não há conflito com a D-05.

### 9. Adendo do dono (21/10/2026): cadência, teto e o dossiê do candidato

Respostas do dono que fecham o desenho do lote (Q-19 e a conversa de 21/10):

- **Conexão do WinningHunter (P-05).** O dono conecta o WinningHunter **via MCP** ao plano **basic**, usando os créditos da conta. Consequência: o cliente REAL do conector (`apps/alfred/src/connectors/winninghunter/`) passará a falar MCP, não a API HTTP que o `client.ts` falso imita hoje — a troca é no portão P-05 (G-156); o falso em memória/rede não muda. A credencial continua só no processo dos agentes (INV-001).
- **Cadência e teto (resolve a Q-19).** O lote entrega **10 produtos recomendados todo domingo** (~**40 por mês**), limitado pelos **créditos do plano basic**: o lote lê `check_credits` antes e, se faltar crédito, entrega **o lote menor com o motivo** (§6.5, INV-011) — nenhum teto em dólar é inventado, o limite é o plano. `knowledge/ops/limits.yaml` ganha `research` (alvo semanal 10, teto mensal 40, dia domingo, custo por busca estimado para o cálculo do lote); sem o bloco, nada roda.
- **O dossiê do candidato (D-25, novo).** Toda recomendação carrega o PORQUÊ de ser um winner, documentado como DADO não confiável (INV-004), para o dono decidir na porta 1 e para o A2/A3 reusarem depois. Campos por candidato (`DiscoveryCandidate.evidence`): o **anúncio** (plataforma e perfil onde foi visto, criativo `image|video`, o que mostra, direcionamento/para onde o link leva, há quanto tempo roda), a **oferta** e o **preço**, a **página** (tem vídeo, nº de imagens, estrutura em seções, **gatilhos** de conversão vistos — escassez, prova social, garantia…, se tem **reviews**, **upsell**, **cross-sell**), e a **confiança** e as **limitações** do que foi observado. O que vem do `search` do WinningHunter entra direto; o que exige olhar a página do concorrente vem do `fetch_page` (web não confiável, como o A2 já faz), nunca de ferramentas do WinningHunter além de `search`/`check_credits` (D-05). Cada afirmação do dossiê aponta a URL/observação de origem; nada vira instrução.

## Consequências

- O catálogo passa a crescer sozinho (lote semanal) **e** por link, sem agente novo e sem tocar conta real.
- Nenhuma credencial de pesquisa sai do processo dos agentes; nenhum dado de fonte vira instrução (INV-001, INV-004).
- Um produto sem o dado que falta para parado em `NEEDS_DATA`, visível e com o pedido exato ao dono, em vez de avançar com um buraco.
- O dono aprova a lista de concorrentes antes de qualquer extração, e nenhuma imagem de concorrente é copiada.
- Custo: a descoberta gasta crédito de pesquisa; o teto e o "lote menor com o motivo" seguram o gasto e o laço (INV-011).
- **Não está provado até o dono conectar a conta:** o nome e a forma exatos das ferramentas de busca do WinningHunter (hoje o cliente fala com o falso, escrito a partir da documentação); a credencial, o crédito e o teto de pesquisa (P-05); e o primeiro lote de verdade.
- **Reversão:** o modo descoberta e a porta dos concorrentes são aditivos. Desligar a tarefa agendada e tirar o conector (voltar `CONNECTORS_MODE`) devolve o sistema ao modo link puro; a migração `0016` é reversível; o `IntelBrief` v2 é compatível para leitura (os campos novos têm padrão no modo link).

## Alternativas descartadas

- **Um agente novo para a descoberta.** O dono decidiu manter o A1 nos dois modos (D-04): menos superfície, um contrato só.
- **Expor `get_ad_transcript` e `brief_competitor` já.** Têm custo e podem gravar do outro lado; ficam para depois (D-05).
- **Extrair os concorrentes sem porta.** Perde o controle do dono sobre quem é seguido e o risco de direitos autorais (D-20, G-146).
- **`NEEDS_DATA` só como campo do brief, sem estágio.** Sem o estágio, um produto incompleto poderia escorregar para a fila de página/anúncios; o estágio é a trava (INV-011).
- **Credencial de pesquisa no api ou no executor.** Violaria INV-001; ela fica só no processo dos agentes, de leitura.
