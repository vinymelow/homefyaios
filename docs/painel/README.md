# Painel Homefy (Artifact): fonte

O **Painel Homefy** é uma página do Claude (um Artifact, privado) com nove telas: **Visão geral**, **Aprovações**, **Pipeline**, **Testes**,
**Performance**, **Agentes**, **Autonomia e limites**, **Estado do projeto** e **Como usar**. Foi construído sobre o protótipo do dono
(`AVALIACAO-PROTOTIPO.md` diz o que foi adotado, o que foi corrigido e o que falta).

Ele **decide o projeto** (as decisões D-xx, as ADRs, o handoff) e, na Fase 0 manual, recebe **cartões de operação** que o agente escreve e o dono
decide. Ele **nunca executa nada**: não toca a loja, os anúncios nem credencial (INV-001, INV-008). As decisões do sistema vivo (página, vídeo,
anúncio) continuam no Jarvis, no WhatsApp e na voz (RECONCILIATION Q-15 e Q-16). Como o agente e o dono trocam cartões: `PROTOCOLO.md`.

| Arquivo | O que é |
| --- | --- |
| `AVALIACAO-PROTOTIPO.md` | A avaliação do protótipo: capacidade como Artifact, o que foi adotado e corrigido, o que ainda falta |
| `PROTOCOLO.md` | O contrato entre a página e quem escreve nela: coleções, formatos, estados do cartão, receitas do `ArtifactData` |
| `decisions.json` | As decisões D-01 a D-19: o que o handoff pede, o que existe hoje, a recomendação e o padrão seguro; `answered` guarda o que o dono já respondeu e `applied` o que foi feito com a resposta |
| `components.json` | A matriz de agentes, motores, executores, conectores e telas, com os rótulos do §3 do handoff |
| `agents.json` | Os dez agentes (A0 a A9) ligados aos arquivos de `.claude/agents` (a página lê a ficha de cada um) |
| `pipeline.json` | As seis fases, os 23 estágios do produto e as seis portas |
| `rules-defs.json` | As regras e métricas que o dono define (filtros do Winning Hunter, anúncios, mídia por IA): chave, faixa, referência do pacote e amarras (T-527) |
| `params.json` | Parâmetros além do `knowledge/ops/limits.yaml`, cada um com a sua fonte; os que são proposta minha estão marcados (D-19) |
| `demo.json` | Os casos de exemplo (Fridge Storage Rack e companhia). Só vivem na memória da página, marcados "Exemplo" |
| `src/rules.js` | As regras puras: envelope de orçamento, julgamento de teste e de escala, fadiga, funil, tamanho de amostra, estado do cartão, dinheiro em centavos |
| `src/*.js`, `src/style.css` | O código e o estilo da página, em módulos que o `build_page.py` concatena |
| `template.html` | O molde da página (título, tokens de tema, esqueleto) |
| `build_page.py` | Junta molde, estilo, código e dados em `painel.html` (o que se publica) |
| `build_docs.py` | Gera `docs/HANDOFF-RECONCILIACAO.md` e atualiza `docs/RECONCILIATION.md` das MESMAS listas, para a página e os documentos nunca divergirem |
| `ci.txt` | Uma frase com o resultado da CI, que a aba Estado mostra. Só se escreve depois de conferir no GitHub |
| `harness.mjs`, `test-*.mjs` | A bancada e os testes (veja abaixo) |

## Como atualizar

1. Edite `decisions.json`, `components.json`, `pipeline.json`, `demo.json` ou `params.json` (ou o código em `src/`).
2. `python3 docs/painel/build_docs.py` (os documentos) e `python3 docs/painel/build_page.py` (a página). Precisa de PyYAML.
3. Testes: `node --test docs/painel/test-rules.mjs docs/painel/test-contrast.mjs docs/painel/test-data.mjs docs/painel/test-panel.mjs` (o último precisa do Chromium do Playwright
   em `/opt/pw-browsers/chromium`; `PAINEL_SHOTS=<pasta>` guarda as capturas de tela).
4. Publique `docs/painel/painel.html` no mesmo Artifact (o link não muda). O que o dono decidiu fica no banco da página (`decisions/D-xx`), não no
   arquivo, e sobrevive às republicações.

`painel.html` e `painel.script.js` são gerados e não são versionados.

## O que os testes provam

- `test-rules.mjs` (61): as contas e as regras, uma a uma, inclusive o que **não** pode acontecer (dinheiro como número quebrado ou duvidoso, orçamento sem envelope,
  escala sem dados ou olhando a vida inteira em vez da janela, decisão fora do prazo ou de outra versão, dado sem data, linha fora do formato). Os limites
  são testados no valor exato (20% exatos, 25,0% contra 25,2%), onde o ponto flutuante errava. Um teste de mutação (526 variações do código,
  512 pegas; as 14 que sobram são equivalentes) mediu se os testes pegam o erro, e está contado em `AVALIACAO-PROTOTIPO.md` §7.3.
- `test-contrast.mjs` (3): todo par de texto e fundo passa em 4,5:1 nos dois temas, e os dois blocos escuros são iguais.
- `test-data.mjs` (4): os dados do painel: cada decisão tem departamento e os campos que o dono lê, cada porta pertence a um só departamento, os ícones existem e o nome do empregador do dono não vai para o repositório.
- `test-panel.mjs` (37): a página inteira num Chromium com um banco de mentira no lugar do `window.claude`: as nove telas em claro no computador e em escuro no
  celular sem rolagem lateral e sem erro; decidir, ajustar, adiar e rejeitar gravam o que devem e só o dono grava; o leitor vê e não decide; sem
  `window.claude` a página avisa e continua; os exemplos nunca gravam; alvos de 44 px em tela de toque; o cartão aplicado trava; as aprovações em blocos de
  departamento (ordem, contagem, filtro, recolher e a faixa da visão geral).

O que só existe no visualizador de verdade do Claude (o `db` e o `downloads` reais) é conferido na publicação.
