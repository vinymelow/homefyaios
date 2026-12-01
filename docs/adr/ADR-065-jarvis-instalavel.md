# ADR-065 — O Jarvis vira um app instalável (PWA), sem guardar dado no aparelho

- **Status:** Aceita
- **Origem:** o dono pediu em 02/12/2026 para o Jarvis ser "um aplicativo": abrir por um ícone, sem entrar no Safari e digitar o endereço. Pedido anterior já previsto no Blueprint (§ Jarvis: "HUD web instalável no celular (PWA)") e em `IMPLEMENTATION.md` §12.5.
- **Data:** 2026-12-02

## Contexto

O Jarvis é uma aplicação web (Next.js) em `jarvis.homefyshop.online`. O dono usa o iPhone e quer abri-lo como app. Havia três caminhos: (1) instalar como app pelo navegador (PWA), (2) uma casca nativa que abre o Jarvis (Xcode, conta Apple Developer, TestFlight) e (3) reescrever em SwiftUI. O código não tinha manifesto, ícone nem service worker, apesar de o §12.5 prometer "PWA instalável".

## Decisão

1. **PWA primeiro (caminho 1).** O Jarvis ganha `app/manifest.ts` (modo `standalone`, `start_url` e `scope` `/`, cores do tema), ícones 192/512 (inclusive `maskable`) e o `apple-touch-icon` de 180 px, e as metatags do iPhone. Os ícones saem de um script (`apps/jarvis/scripts/make-pwa-icons.sh`) com o anel do Jarvis; o PNG do iOS é opaco (sem canal alfa), conferido por teste. O caminho nativo (2) só entra se o PWA não bastar, e exige Mac e conta Apple (decisão do dono, depois de usar).
2. **O service worker faz uma coisa só:** se a rede falhar ao **abrir** uma página, mostra a tela "Sem conexão" (`public/offline.html`, sem script nem estilo dentro da página, por causa da CSP). Atende apenas navegações `GET`; **nunca** toca em `/api` nem `/auth`.
3. **Nada da operação fica no aparelho.** O worker guarda só 3 arquivos estáticos (a tela, o CSS e o ícone). Não há cache de respostas, de páginas, de eventos, nem fila de reenvio. Quem sai da conta não deixa dado no celular; o worker não precisa ser limpo no logout. Uma aprovação sem conexão **falha** e não é repetida depois (INV-011, o padrão seguro é parar).
4. **Estreitamento do §12.5 (G-231).** O texto dizia "sem conexão, mostra o último retrato em modo leitura". Isso exigiria guardar no aparelho dados da operação (vendas, decisões, custos), com risco de privacidade e de mostrar número velho como se fosse atual. Fica fora desta decisão e vira um ticket com pergunta ao dono (T-1523).
5. **Registro e escopo:** o worker é registrado só em produção (`PwaRegister`). Em desenvolvimento um worker antigo atrapalha o recarregamento.
6. **O portão Google deixa passar só quatro arquivos estáticos (emenda da ADR-056).** O iPhone busca o ícone da tela inicial sem cookie e o Chrome busca o manifesto sem credencial; atrás do portão recebiam a página de entrada e o app não ganhava ícone nem instalava. Abrem-se `/manifest.webmanifest` e os três ícones, por caminho exato, só `GET`/`HEAD`, e só ao Jarvis (`@pwa_open` em `infra/caddy/routes.caddy`). O worker e a tela sem conexão ficam atrás do portão.
7. **Sem instalação automática.** O iPhone não mostra "instalar" sozinho: o dono usa Compartilhar → "Adicionar à Tela de Início" (runbook `docs/runbooks/instalar-no-celular.md`).

## Riscos e o que não está provado

- **Passkey no app instalado (iPhone).** A passkey é ligada ao domínio e deve funcionar, mas ainda não foi provada num iPhone real. Se a sessão não persistir no app, o dono entra de novo pelo convite (runbook).
- **Microfone e voz no iPhone instalado.** O wake word "Jarvis" continua só no computador (ADR-054); no celular é toque para falar. O microfone no modo instalado pede permissão do sistema; não foi provado num aparelho real.
- **Safari e Chromium diferem.** Os testes de ponta a ponta rodam no Chromium; o comportamento do Safari (instalação, status bar, safe areas) é conferido pelo dono no aparelho.
- **Notificações push:** fora desta decisão. O aviso principal continua sendo o WhatsApp.

## Reversão

`git revert`: saem o manifesto, o worker, a tela, os ícones, a metatag e o registro. O app instalado no celular, se houver, deixa de atualizar o ícone e volta a abrir como um atalho do navegador; basta removê-lo da tela inicial. Não há migração nem dado no aparelho.
