# ADR-071 — O rascunho do A9 vira template e campanha em RASCUNHO no Klaviyo

- **Status:** Aceita
- **Origem:** pedido do dono em 07/12/2026: "o intuito é o agente criar até a campanha, mas deixar em draft para eu visualizar e aprovar" (C-23, Q-34a). No mesmo dia: "já configurei no Jarvis o Klaviyo, em princípio já está ativo" (resposta a Q-37: Klaviyo real, só rascunho).
- **Data:** 2026-12-07

## Contexto

Até aqui o A9 escrevia o rascunho e o dono colava no Klaviyo à mão (G-179). O projeto NL do dono criava templates e campanhas pelo conector, sem a máquina de propostas. A casa não deixa um agente com LLM ter a chave (INV-001). E exige que o modelo não escreva HTML (INV-005, Q-34b).

## Decisão

1. **Campanha é um tipo de rascunho.** `RETENTION_FLOWS` ganha `campaign`: um e-mail, sem espera, com o **tema** (`brief`, 3 a 500 caracteres) que o dono escreve no Jarvis. O tema é obrigatório na campanha e proibido nos fluxos (contrato e CHECK no banco). Não há um contrato `CampaignDraft` separado: o `RetentionDraft` já tem tudo (assunto, prévia, blocos, botão, texto simples).
2. **O HTML é do código** (`retention/email-html.ts`): tabelas de 600 px com os tokens de `email-design.md` (barra navy, faixa do título, texto, um botão verde, rodapé com descadastro e endereço). Todo texto do modelo é escapado. Só as marcas do Klaviyo passam. O link do botão é uma variável do Klaviyo ou a loja; qualquer outro vira a loja. É um porte simples dos blocos HB, não o `lib_blocos.py` inteiro.
3. **Proposta → política → executor.**
   - O dono clica em "Criar rascunho no Klaviyo". A API abre a proposta `retention.klaviyo_draft` (origem `operator`).
   - A política `POL-KLAVIYO-001` pede a aprovação do dono (nível 4, 7 dias).
   - Aprovada, o X3 (`executors/retention-klaviyo.ts`, só no `alfred-executor`) cria um template por e-mail. Para `campaign`, cria também a campanha em rascunho com o público de `retention.yaml` (`klaviyo.campaign_audience`; a base antiga X02 fica excluída).
4. **O escritor só cria.** `connectors/klaviyo/drafts.ts` tem `createTemplate` e `createCampaignDraft`. Não tem método de agendar, enviar, cancelar, apagar nem tocar em perfil ou lista. Enviar continua sendo do dono, no Klaviyo (P5).
5. **Revisão fixada** `2026-10-15` para escrever (INV-007). A forma do corpo veio do esquema do conector do Klaviyo em 07/12/2026; o site da documentação estava fora do alcance. Da resposta só o `id` é lido (INV-004).
6. **Idempotência e rastro (INV-003, INV-009).** Cada template criado vai na hora para o `rollback` da ação. Uma retomada não cria de novo. A conclusão grava `retention_klaviyo_drafts` (um por rascunho, só-acréscimo) e emite `retention.klaviyo.drafted` (`executor:X3`), com o `rollback_ref` (`klaviyo:campaign:…;template:…`). Falha do Klaviyo: a ação termina `failed`, com a frase para o dono e o que já foi criado. Não tenta de novo sozinha (INV-011).
7. **Modo.** Com `KLAVIYO_API_KEY_WRITE` e `CONNECTORS_MODE=real`, o escritor é o real. Com a chave em modo falso, o escritor é o falso (ids `FAKET…`/`FAKEC…`). Sem chave, o executor não existe e a proposta espera.

## Consequências

- O dono confere o rascunho no Klaviyo (nome `[RASCUNHO Alfred] dd/mm/aa …`), ajusta o público se quiser e envia por lá.
- A primeira aprovação em modo real é a prova do contrato da API. Se o Klaviyo recusar, a frase aparece na tela E-mail e nada é enviado.
- "Copiar" e "Colei no Klaviyo" continuam valendo para quem prefere colar.
- Fluxos viram só templates; montar o fluxo (gatilho e esperas) continua à mão até o T-726.

## Reversão

Tirar `KLAVIYO_API_KEY_WRITE` do executor desliga a criação (a proposta espera). A migração `0047` só reverte se não houver rascunho no Klaviyo nem campanha. Os rascunhos já criados no Klaviyo são apagados à mão pelo dono, pelos ids do `rollback_ref`.
