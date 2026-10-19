# Painel Homefy (Artifact): fonte

O **Painel Homefy** é uma página do Claude (um Artifact, privado) com quatro abas: **Decisões** (o dono aprova, rejeita, ajusta ou adia; grava no banco da própria página), **Agentes** (o que cada agente, motor, executor e conector faz, e em que estado está), **Estado** (os marcos e as dificuldades) e **Como usar**. Ele decide só sobre o **projeto**; as decisões do sistema vivo (cartões de página, vídeo e anúncio) continuam no Jarvis, no WhatsApp e na voz (RECONCILIATION Q-15 e Q-16). A página não guarda credencial nem toca a loja (INV-001, INV-008).

| Arquivo | O que é |
| --- | --- |
| `decisions.json` | As decisões D-01 a D-17: o que o handoff pede, o que existe hoje, a recomendação e o padrão seguro. |
| `components.json` | A matriz de agentes, motores, executores, conectores e telas, com os rótulos do §3 do handoff. |
| `template.html` | O molde da página (CSS, abas, cartões e o código que fala com o banco do Artifact). |
| `build_page.py` | Junta o molde e as duas listas em `painel.html` (o que se publica). |
| `build_docs.py` | Gera `docs/HANDOFF-RECONCILIACAO.md` das MESMAS duas listas, para a página e o documento nunca divergirem. |
| `test-panel.mjs` | Teste da página inteira num Chromium, com um banco de mentira no lugar do `window.claude`. |

## Como atualizar

1. Edite `decisions.json` ou `components.json` (ou o molde, para o texto da aba Estado).
2. `python3 docs/painel/build_docs.py` e `python3 docs/painel/build_page.py`.
3. `node docs/painel/test-panel.mjs docs/painel/painel.html /tmp/painel-shots` (precisa do Chromium do Playwright).
4. Publique `docs/painel/painel.html` no mesmo Artifact (o link não muda). As decisões do dono ficam no banco da página (`decisions/D-xx`), não no arquivo, e sobrevivem às republicações.

`painel.html` é gerado e não é versionado.
