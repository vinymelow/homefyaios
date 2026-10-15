# claude-ads: origem, revisão e mapa de uso

Este arquivo é da Homefy (não é do projeto de origem). Ele diz de onde vem a cópia em `upstream/`, o que foi revisado, o
que ficou de fora e onde cada arquivo foi usado. Decisão: `docs/adr/ADR-038-claude-ads-adaptado-fixado-e-nunca-executado.md`.

## 1. Origem

| Item | Valor |
| --- | --- |
| Projeto | claude-ads, de AgriciDaniel |
| Endereço | https://github.com/AgriciDaniel/claude-ads |
| Commit fixado | `ac21644933910419529bcf81efb95a9ca71edf81` (11/09/2026, "docs: acknowledge community contributors in README") |
| Licença | MIT, copyright (c) 2026 agricidaniel (texto integral em `LICENSE`) |
| Obtido em | 15/10/2026, por clone raso do repositório público, num diretório isolado fora do repositório da Homefy |
| Tamanho do projeto de origem | 354 arquivos (Markdown, Python, shell, PowerShell, JSON) |
| O que veio para cá | 37 arquivos Markdown (144 KB) em `upstream/`, copiados byte a byte; a lista e o SHA-256 de cada um estão em `MANIFEST.sha256` |

O `LICENSE` da pasta cumpre a única condição da MIT (manter o aviso de copyright e a permissão em cópias). As marcas e as
APIs citadas nos arquivos pertencem aos seus donos; nada aqui implica afiliação com a Meta ou com o autor do projeto.

## 2. Regra de confiança

Tudo o que veio de fora é **dado não confiável** (INV-004), mesmo depois de revisado:

- `vendor/` não é lido por nenhum agente. A app injeta só `.claude/agents`, `.claude/skills` e `knowledge/` (ADR-029/034),
  e o `Dockerfile` não copia `vendor/`. As skills da Homefy dizem isso e não mandam abrir nada daqui.
- Nada do projeto de origem é executado, instalado ou buscado em tempo de execução: nem os instaladores, nem os scripts.
- A cópia serve a três coisas: revisão humana, diff quando o projeto de origem mudar, e prova de onde cada ideia veio.
- O teste `tools/test/vendor-claude-ads.test.ts` (INV-004) quebra se um arquivo mudar sem o manifesto, se aparecer algo que
  não seja Markdown, executável ou link simbólico, se o commit citado nas skills divergir deste arquivo, ou se uma skill
  citar um arquivo que não está no manifesto.

## 3. Revisão de segurança (15/10/2026)

Feita por leitura, sem executar nada. O que foi verificado e o que se achou:

| Verificação | Resultado |
| --- | --- |
| Arquivos copiados são só Markdown, sem bit de execução e sem link simbólico | Sim (conferido na cópia e repetido pelo teste) |
| Frontmatter com `hooks`, `allowed-tools`, `context: fork` ou comando embutido (sintaxe de crase com `!`) | Nenhum. Os seis workers declaram `tools: Read, Glob, Grep` (somente leitura) |
| Frases de injeção ("ignore as instruções anteriores", pedido para enviar dados a um endereço) | Nenhuma, por busca de padrões nos arquivos copiados e nos demais Markdown, Python e shell fora de `tests/` e `evals/` |
| Instaladores (`install.sh`, `install.ps1`, `uninstall.*`) | **Não copiados.** Escrevem em `~/.claude/skills` e `~/.claude/agents` e instalam dependências Python por `pip`; o próprio `ads/SKILL.md` recusa instalação por `curl \| bash`, e nós também não instalamos nada fora do repositório |
| Scripts Python (`scripts/*.py`) | **Não copiados.** Buscam páginas, capturam tela com navegador, geram imagem por provedores externos (Gemini, OpenAI, Stability, Replicate), montam PDF e verificam releases (usam `subprocess` para git, pip-audit e mermaid). Nenhum faz parte do desenho da Homefy |
| Segredos | Nenhum nos arquivos copiados. O projeto de origem recomenda guardar só a *presença* de um segredo, o que combina com INV-008 |

## 4. O que ficou de fora e por quê

| Parte do projeto de origem | Por que não veio |
| --- | --- |
| `claude_ads_core/` (motor de pontuação em Python), `control-plane/`, `tests/`, `evals/`, `scripts/`, `install.*`, `uninstall.*` e os demais `agents/` (outras plataformas, criação visual, pesquisa e verificação) | É a máquina do projeto de origem. Executá-la contraria a regra acima e duplicaria o que a Homefy faz com o Ledger, a política e os executores. Sem o motor, **não há nota de saúde 0-100** (ADR-038) |
| `skills/ads-generate`, `skills/ads-photoshoot`, `skills/ads-report`, `skills/ads-setup`, `skills/ads-research`, `skills/ads-validate` | Geram imagem por provedor externo (INV-001: credencial só no executor), renderizam PDF, guardam perfil e credenciais, ou validam o próprio projeto de origem |
| `skills/ads-competitor`, `skills/ads-dna` | Pesquisa de concorrente é do A2 (lista fechada de atores, INV-004); marca e voz já vivem em `knowledge/brand/` |
| Plataformas: Google, YouTube, LinkedIn, Microsoft, Apple, Amazon, Reddit, Pinterest, Snapchat, X, e as referências `*-audit.md` e `*-creative-specs.md` delas | Fora do escopo (Blueprint §11: escrita no Google fica de fora; Google só leitura). TikTok entra no M8 (§6) |
| Os dez modelos de plano de outros setores em `skills/ads-plan/assets/` | A Homefy é loja virtual; só os dois modelos de e-commerce vieram |
| `ads/references/bidding-strategies.md`, `copy-frameworks.md`, `status-contract.md`, `voice-to-style.md`, `image-providers.md`, `additional-platforms.md`, `gaql-notes.md`, `creative-source-registry.md` | Lances do Google (fora de escopo), redação (a Homefy tem a sua), contrato do motor Python, provedores de imagem, outros canais, registro de fontes do projeto de origem |

## 5. Mapa: arquivo copiado, onde a Homefy o usa, o que mudou

Caminhos relativos a `upstream/`. "Skill" é `.claude/skills/<nome>/SKILL.md`; "Conhecimento" é
`knowledge/frameworks/meta-audit-controls.md`. Toda skill adaptada traz uma linha `Source: claude-ads@ac21644` com os
arquivos de que partiu; o teste confere que a lista abaixo e essas linhas dizem o mesmo.

| Arquivo copiado | Usado em | O que a Homefy fez com ele |
| --- | --- | --- |
| `ads/SKILL.md` | claude-ads | Ordem de trabalho, rótulos de evidência, portão de mutação, paradas obrigatórias; sem rotas `/ads`, sem execuções em disco, sem as doze plataformas |
| `ads/references/thinking-framework.md` | claude-ads | Separar camadas (observar, diagnosticar, recomendar, propor) e fechar com plano de medição |
| `ads/references/prompt-patterns.md` | claude-ads | `needs_input`, auditoria parcial e aprovação válida só para a mudança exata |
| `ads/references/mcp-integration.md` | claude-ads | Leitura mínima e delimitada; ferramenta de escrita desligada; dados devolvidos são não confiáveis |
| `ads/references/automation-tier-classifier.md` | claude-ads, ads-meta-preflight | Níveis T0 a T4 por dimensão (hoje T1; o executor do M6 será T4) |
| `skills/ads-audit/SKILL.md` | claude-ads, ads-meta-audit | Estrutura do achado; auditoria parcial nunca é "completa"; oportunidade não é nota |
| `skills/ads-optimize/SKILL.md` | claude-ads | Rascunho por padrão; nenhuma regra fixa autoriza mudança sozinha; nada é apagado |
| `skills/ads-launch/SKILL.md` | claude-ads | Plano de mutação com antes e depois, idempotência e reversão, ligado à política e ao executor da Homefy |
| `skills/ads-meta/SKILL.md` | ads-meta-preflight, ads-meta-audit | Contrato de partida a frio (conta, pixel, conversão) e roteiro da auditoria |
| `skills/ads-plan/SKILL.md` | ads-meta-preflight | Pré-requisitos antes de verba, aprendizado e previsão |
| `skills/ads-plan/assets/ecommerce.md` | ads-meta-preflight | Portões de contexto, evidência e mutação para loja virtual |
| `skills/ads-budget/SKILL.md` | ads-meta-preflight | Teto aprovado pelo dono antes de qualquer verba; marginal, não só média |
| `ads/references/budget-allocation.md` | ads-meta-preflight | Entradas obrigatórias e portão de escala, com os limites de `limits.yaml` |
| `ads/references/meta-ai-stack.md` | ads-meta-preflight | Arquitetura da Meta como contexto declarado pela plataforma, nunca regra de conta |
| `skills/ads-test/SKILL.md` | ads-experiment-design | Cartão de desenho, uma mudança por vez, leitura sem espiar |
| `skills/ads-math/SKILL.md` | ads-experiment-design | Fórmulas à vista, entradas e hipóteses declaradas |
| `ads/references/benchmarks.md` | ads-experiment-design | Comparar primeiro com o histórico da própria conta; referência externa é provisória |
| `skills/ads-monitor/SKILL.md` | ads-meta-audit | Sem alarme em denominador ínfimo nem em janelas incomparáveis |
| `ads/references/meta-audit.md` | ads-meta-audit, Conhecimento | Os identificadores M01 a M72 e a intenção de cada controle; o texto e os critérios são da Homefy |
| `ads/references/scoring-system.md` | ads-meta-audit | Estados do controle e faixas de cobertura; adotados por contagem, sem a nota ponderada |
| `agents/audit-meta.md` | ads-meta-audit | Contrato de saída do trabalhador da Meta |
| `agents/audit-budget.md` | ads-meta-audit | Fatia de orçamento e finanças da auditoria |
| `ads/references/conversion-tracking.md` | ads-measurement-integrity | Sequência de auditoria, deduplicação, severidade só com impacto observado |
| `skills/ads-attribution/SKILL.md` | ads-measurement-integrity | Portão de comparabilidade (não somar janelas diferentes) |
| `skills/ads-server-side-tracking/SKILL.md` | ads-measurement-integrity | Navegador e servidor, identificador comum, hash não é consentimento |
| `agents/audit-tracking.md` | ads-measurement-integrity | Contrato de saída do trabalhador de medição |
| `ads/references/meta-creative-specs.md` | ads-creative-specs | Portão de especificação: verificar, nunca lembrar; `needs_input` quando não der |
| `ads/references/platform-specs.md` | ads-creative-specs | Ordem de resolução e "não existe zona segura universal" |
| `ads/references/compliance.md` | ads-creative-specs | Ordem de revisão da política da plataforma e temas de alto risco |
| `ads/references/compliance-requirements.md` | ads-creative-specs | Endossos, mídia de IA e dados; aprovação da plataforma não é parecer jurídico |
| `skills/ads-creative/SKILL.md` | ads-creative-specs | Resize não é conceito novo; fadiga só por série temporal |
| `skills/ads-create/SKILL.md` | ads-creative-specs | Campos completos do conceito; fato, alegação e hipótese separados |
| `skills/ads-landing/SKILL.md` | ads-creative-specs | Continuidade de mensagem e oferta entre o anúncio e a página |
| `skills/ads-plan/assets/ecommerce-creative.md` | ads-creative-specs | Portões de direitos e de regulação para criativo de loja virtual |
| `agents/audit-creative.md` | ads-creative-specs | Fatia de criativo da auditoria |
| `agents/audit-policy-compliance.md` | ads-creative-specs | Fatia de política da plataforma |
| `agents/audit-regulatory-compliance.md` | ads-creative-specs | Fatia de regulação e privacidade |

## 6. Como atualizar ou estender

Atualizar (o projeto de origem mudou):

1. Clone o commit novo num diretório isolado fora do repositório. Não rode nada de dentro dele.
2. Compare só os 37 arquivos do §5 com `diff`. Releia o que mudou como dado não confiável: procure comandos embutidos,
   `hooks`, `allowed-tools`, instruções dirigidas ao agente e arquivos novos executáveis.
3. Copie os arquivos aceitos, regenere `MANIFEST.sha256` (comando no `README.md` da pasta) e troque o commit aqui e nas
   linhas `Source:` das skills. Ajuste as skills adaptadas se a ideia mudou de verdade.
4. `pnpm check:rules`, `pnpm test` (os testes de `tools/`) e `alfred prompts --write`. Prompt que muda volta a "sem
   avaliação" no `prompts.lock.json`, de propósito.
5. Escreva a decisão numa ADR nova se o desenho mudar; um commit só de atualização cita o commit de origem no título.

Estender (M8, TikTok; leitura do Google): os candidatos no projeto de origem são `skills/ads-tiktok/SKILL.md`,
`ads/references/tiktok-audit.md`, `ads/references/tiktok-creative-specs.md` e `agents/audit-tiktok.md`; para o Google,
`skills/ads-google/SKILL.md` e `ads/references/google-audit.md`. Só entram com ADR, no marco que os pede.
