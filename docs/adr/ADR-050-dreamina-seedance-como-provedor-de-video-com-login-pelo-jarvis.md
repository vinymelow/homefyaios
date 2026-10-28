# ADR-050 — Dreamina (Seedance) como provedor de vídeo e imagem, com login e troca de conta pelo Jarvis (M11)

- **Status:** Aceita
- **Origem:** Decisão do dono em 28/10/2026 (G-184): o vídeo aprovado saiu do Seedance 2.5 na Dreamina; "a Dreamina não tem chave de API, só login: quero fazer o login e trocar de conta pela interface". G-182, G-183, ADR-041 (criativos UGC), ADR-045 (credenciais pelo Painel), INV-001, INV-002, INV-003, INV-007, INV-008, INV-010, INV-011.
- **Data:** 2026-10-28

## Contexto

O X5 conhece Kling e Veo (adaptadores escritos pela documentação, nunca chamados no real) e um vídeo falso. A produção real de 28/10 foi feita à mão, na conta do dono, com a CLI oficial `dreamina-canvas` (v1.2.0): login por código de dispositivo, orçamento grátis (`node quote`), teto aprovado (`node confirm --credit-ceiling`), execução com o token (`node run`), espera e download. A Dreamina não tem chave de API; a credencial é a sessão da CLI. O montador de prompt do X5 (`connectors/video/prompt.ts`) segue o método antigo (locução separada, legenda queimada), contra `knowledge/frameworks/ugc-video-production.md`.

## Decisão

1. **Provedor `dreamina`** no catálogo de vídeo e de imagem (`video-providers.yaml`), com os modelos lidos de `model list` (Seedance 2.5 e 2.0 Fast; GPT Image 2.5 Flare e Seedream para imagem), duração 4 a 30 s, 480p para rascunho e 720p para o final. A versão da CLI é fixada e o contrato de cada comando usado tem teste contra uma CLI falsa (INV-007).
2. **A CLI e a sessão vivem só no `alfred-executor`** (INV-001). A sessão fica num volume privado do executor (`DREAMINA_CANVAS_STATE_DIR`), nunca no banco em claro, nunca na API nem no navegador (INV-008).
3. **Login pelo Jarvis (tela Conexões).** "Conectar Dreamina" pede ao executor um login por código de dispositivo; a tela mostra o link oficial e o código; o dono autoriza no site da Dreamina; o executor espera a autorização e grava a sessão. A tela mostra a conta (nome), os créditos disponíveis e quando vencem (`auth account`), e "Testar conexão" lê esses dados. **Trocar de conta** = sair e entrar de novo pela mesma tela; **Desconectar** encerra a sessão. Cada passo vai ao Ledger (`credential.connected`, `credential.tested`, `credential.revoked`, assunto `credential:dreamina`), sem código nem token.
4. **Gastar exige teto.** Cada geração é uma proposta: o executor orça (`node quote`), a política compara com os tetos do dono (por vídeo, por dia, por produto, P8) e, aprovada, o executor confirma com aquele teto e roda com o `submitId` estável (idempotência, INV-003). Sem resposta da Dreamina no prazo, nada roda de novo às cegas: o executor consulta a operação pelo mesmo id (INV-011).
5. **Custo em dinheiro.** Créditos viram micro-dólares por um preço por crédito configurado pelo dono (o valor do plano dividido pelos créditos), gravado no `cost_ledger` (INV-010).
6. **Imagens de referência por link.** As fotos reais do produto entram por `resource upload --source-url` (a Dreamina baixa a imagem da loja); não depende de envio de arquivo pela rede do servidor.
7. **Prompt no método novo.** O montador do X5 passa a seguir `ugc-video-production.md`: voz nativa, uma apresentadora, produto funcionando nos primeiros segundos, referências nomeadas e sem legenda queimada. O antigo continua para Kling e Veo até serem revistos.
8. **Licença:** o uso comercial do conteúdo da Dreamina em anúncios pagos continua no portão P3 (`commercial_use_ok` falso até o dono ler os termos).

## Consequências

- Novo no M11: adaptador `connectors/video/dreamina` (CLI real e CLI falsa), rotas `POST /api/credentials/dreamina/login`, `GET …/login/:id` (estado do login) e `POST …/logout`, a ficha "Dreamina" na tela Conexões e a leitura de créditos.
- O processo de login pede ao executor para falar com a internet (Dreamina) mesmo antes de uma geração; a tela deixa claro que conectar não gera nada.
- **Não está provado até o real:** se a sessão da CLI sobrevive a reinícios do executor (o volume deve resolver) e quanto dura (o login de 28/10 vence em 27/12/2026).
- **Reversão:** tirar `dreamina` de `video-providers.yaml` e desconectar a sessão; nada mais depende dele.

## Alternativas descartadas

- **Guardar e-mail e senha da Dreamina no cofre.** Não há login por senha na CLI, e guardar senha é pior que guardar sessão.
- **agent-media (G-183).** Serviço pago à parte, sem os créditos do dono e com atores de banco.
- **A API rodar a CLI.** A API não pode ter credencial de escrita nem de gasto (INV-001).
