# ADR-038 — claude-ads adaptado, fixado e nunca executado

- **Status:** Proposta
- **Origem:** Pedido do dono (instalar o claude-ads e dar a cada agente o modo de uso); INV-001, INV-004, INV-005, INV-008, INV-018; Manual dos Agentes §1.1 e §16; ADR-024, ADR-029, ADR-034; `docs/RECONCILIATION.md` G-75 e Q-11
- **Data:** 2026-10-15

## Contexto

O dono pediu para instalar o [claude-ads](https://github.com/AgriciDaniel/claude-ads) (MIT) "no devido agente" e criar um modo de uso para o agente saber usá-lo. O projeto de origem tem 354 arquivos: um maestro `/ads`, skills para doze plataformas, referências datadas, scripts Python (busca de página, captura de tela, geração de imagem por provedores externos, PDF), instaladores para seis ferramentas de linha de comando, um motor de pontuação em Python e uma bateria de testes. Ele foi feito para o Claude Code de uma pessoa, não para um sistema em que "agentes propõem, a política decide, executores executam".

Três regras do nosso projeto decidem o que "instalar" pode significar:

- **INV-004:** o que vem de fora é dado não confiável, inclusive o texto de uma skill de terceiros.
- **INV-001 e INV-008:** nada com credencial de provedor fora do executor; nenhum segredo no repositório. Os scripts de imagem e de relatório do projeto de origem pedem chaves de provedores.
- **ADR-029 e ADR-034:** a app injeta no prompt só a ficha do agente, as skills da ficha e os arquivos de `knowledge/` que ela cita. Uma pasta de skills copiada "para o Claude Code achar" não chega ao agente da app, e uma que chegasse competiria com as nossas.

## Decisão

Proposta:

1. **Instalar é adaptar o método, não copiar a máquina.** Entram seis skills e um arquivo de conhecimento nativos da Homefy, escritos para o nosso contrato, e uma cópia fixada do projeto de origem só para prova e revisão. Nada do projeto de origem é executado, instalado ou buscado em tempo de execução.
2. **Quem recebe o quê** (a ficha de cada agente lista a skill no frontmatter e diz no bloco `<skills>` quando usá-la):

   | Skill ou arquivo | Para quê | Agentes |
   | --- | --- | --- |
   | `claude-ads` | O **modo de uso**: qual skill abrir para qual pedido, rótulos de evidência, contrato de partida a frio, portão de comparabilidade, estrutura do achado, portão de mutação como a Homefy o faz, o que pode ser lido, paradas obrigatórias, precedência | A6, A7, A8 |
   | `ads-meta-preflight` | Antes de qualquer plano de teste ou verba: classifica conta, pixel e conversão (fria, madura ou desconhecida), confere os portões de economia e de medição, e dá o veredito do plano (firme, provisório ou `needs_input`) | A7 |
   | `ads-experiment-design` | Cartão de desenho do teste, uma mudança por vez, força da evidência com o orçamento que há, leitura sem espiar, tabela exata para contagens pequenas | A7, A8 |
   | `ads-meta-audit` e `knowledge/frameworks/meta-audit-controls.md` | Auditoria da conta da Meta controle a controle (M01 a M40 e os `M-CR`, `M-ST`, `M-AT`, mais dez controles próprios `H-01` a `H-10` que vêm das nossas regras) | A8 |
   | `ads-measurement-integrity` | O número da Meta serve para mexer em dinheiro? Pedidos da Shopify contra compras atribuídas à Meta, sob o portão de comparabilidade; o `weekly-retro` passa a rodá-la primeiro | A8 |
   | `ads-creative-specs` | Portão do conceito antes de sair do A6: limites de posicionamento verificados e não lembrados, política e direitos, fato × alegação × hipótese, campos completos do conceito | A6 |

   Não recebem: o A0 (o roteamento dos pedidos do dono é do playbook até o M4), A1 a A5 e A9. O **A5 continua sendo o portão de aprovação**: nenhuma skill aqui aprova nada.
3. **Cópia fixada em `vendor/claude-ads/`**, no commit `ac21644933910419529bcf81efb95a9ca71edf81`: 37 arquivos Markdown byte a byte, o `LICENSE` da MIT, `MANIFEST.sha256` e `UPSTREAM.md` (origem, revisão de segurança, o que ficou de fora, mapa de uso, como atualizar). Nenhum agente a lê; `.dockerignore` e os Dockerfiles não a levam para a imagem; `.gitattributes` impede a conversão de fim de linha que mudaria os hashes. O `pnpm check:rules` e `tools/test/vendor-claude-ads.test.ts` quebram se um arquivo mudar sem o manifesto, se aparecer algo que não seja Markdown, executável ou link simbólico, se uma skill citar um commit ou um arquivo que não existe na cópia, ou se um arquivo copiado ficar sem uso.
4. **Precedência.** (1) As regras do projeto e a ficha do agente; (2) os números do dono (`limits.yaml`, o envelope de margem, `offers/active.yaml`, o calendário), que são política da casa, aplicada como está escrita e chamada `owner_policy`; (3) as skills e o conhecimento da Homefy; (4) o claude-ads, que decide *como* se estabelece e se rotula a evidência, não *quais* são os números da casa. O claude-ads diz que não há limiar universal; a Homefy mantém os dela como parâmetros do dono, com as pré-condições escritas (amostra, atraso de conversão, medição dentro do limite, sem mudança concomitante, fora do congelamento). **G-75.**
5. **Sem nota de saúde de 0 a 100.** O motor de pontuação do projeto de origem é Python e é a única autoridade de nota dele; não o adotamos e a Homefy ainda não tem um equivalente determinístico. As skills relatam contagens por estado do controle (`pass`, `fail`, `unknown`, `not_applicable`), cobertura **por contagem** (80% ou mais "graded", 60% a 79% "provisional", abaixo "insufficient_evidence") e os desconhecidos críticos. Se o dono quiser uma nota, ela nasce como motor determinístico (no `alfred-api`, ADR-028), com ADR própria, não em prompt.
6. **Contrato.** Só o A8 ganha campos, três **opcionais** e só quando a auditoria foi pedida: `control_findings[]`, `audit_coverage` e `opportunities[]` em `InsightReport`. O A7 usa `assumptions` e `risks` do `AdTestPlan`; o A6 usa `assets_needed` do `CreativeBrief`. Como `InsightReport` só vira schema em `packages/contracts` no M7, o contrato muda hoje na documentação (Manual §13 e `IMPLEMENTATION.md` §8.6) e o schema nasce com os campos (INV-005).
7. **Dados que as skills podem ler:** só leitura. Na app, as ferramentas da ficha. No modo manual, o conector da Shopify (já ligado à loja) por `run-analytics-query`, `list-orders`, `get-order`, `get-product`, `search_products`, `get-inventory-levels` e `get-shop-info`; o MCP da Meta em leitura; o Klaviyo em leitura. O que as ferramentas não mostram (diagnóstico de Pixel e CAPI, Events Manager, a janela de atribuição) é `unknown` e vira um pedido ao dono, com o nome exato da tela ou da exportação; o que o dono cola é dado não confiável. Os hooks continuam bloqueando qualquer escrita de agente.
8. **Escopo de plataformas.** Meta agora. TikTok (M8) e Google (só leitura) entram por ADR no marco que os pede; os arquivos de origem candidatos já estão listados em `vendor/claude-ads/UPSTREAM.md` §6.

## Consequências

- Os prompts de A6, A7 e A8 mudam (hash novo) e voltam a "sem avaliação" no `prompts.lock.json`, como o lock manda; a avaliação real continua dependendo da chave da Anthropic (T-214). A5 e os demais não mudam.
- Peso no contexto de cada tarefa (estimativa de 4 caracteres por token, sobre o texto montado): A6 de ≈ 10,7 para ≈ 14,5 mil tokens, A7 de ≈ 7,1 para ≈ 12,8 mil, A8 de ≈ 5,8 para ≈ 16,1 mil. O catálogo de controles (≈ 3 mil tokens) pesa no A8 mesmo no `weekly-retro`; se o custo medido no T-214 pedir, ele vira leitura sob demanda.
- Quem audita a conta da Meta agora devolve `unknown` com o pedido da tela exata em vez de adivinhar. É menos "completo" e mais honesto, e combina com INV-011.
- Atualizar o projeto de origem é um procedimento revisado (`UPSTREAM.md` §6), não um `git pull`.
- **Reversão:** apagar `vendor/claude-ads/`, as seis skills e o arquivo de conhecimento, tirar as linhas das fichas (A6, A7, A8) e do `weekly-retro`, regravar o lock. Nenhum dado, tabela ou rota depende disso.
- Risco que fica: o catálogo de controles fala de telas da Meta que mudam. Revisão trimestral (cabeçalho do arquivo), e todo controle sem evidência já termina em `unknown`.

## Alternativas descartadas

- **Rodar o instalador do projeto de origem.** Executa código de terceiros, escreve em `~/.claude`, instala dependências por `pip`, traz geração de imagem com chaves de provedores (INV-001, INV-008) e doze plataformas fora de escopo; e nada disso chega ao agente da app.
- **Copiar as 14 skills de Meta e de planejamento para `.claude/skills/` sem adaptar.** Elas descrevem rotas `/ads`, gravam em `.claude-ads/runs/`, supõem um motor de nota e arquivos que não trouxemos, e competiriam com `meta-test-structure`, `fatigue-diagnosis` e `funnel-diagnosis` pela mesma intenção.
- **Só citar o endereço do projeto.** Sem o commit fixado e a cópia não há como revisar o que mudou nem provar de onde veio cada ideia.
- **Dar as skills ao A0.** O roteamento dos pedidos do dono pelo WhatsApp é do M4; até lá o `docs/OPERATING-PLAYBOOK.md` (playbook 5) diz qual agente chamar.
