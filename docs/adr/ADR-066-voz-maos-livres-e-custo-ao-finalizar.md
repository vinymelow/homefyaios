# ADR-066 — Voz: conversa de mãos livres como padrão e o custo ao finalizar

- **Status:** Aceita
- **Origem:** o dono pediu em 02/12/2026, usando a voz do Jarvis no celular: "é preciso pressionar sempre no botão? Poderíamos só ter um início e um fim, falar à vontade até apertar em 'finalizar conversa', e ele finaliza e apresenta o custo da ligação."
- **Data:** 2026-12-02

## Contexto

O botão de voz era "segurar para falar" (ADR-040; Blueprint: push-to-talk no começo). Um toque curto travava o microfone aberto, mas isso não é óbvio e não era o padrão. Quando a conversa começa pela palavra de ativação (ADR-054), o microfone já fica aberto a conversa toda. O servidor já devolve, ao encerrar, os segundos e o custo estimado (`VoiceEndResponse`), mas a tela não os mostrava.

## Decisão

1. **Padrão: mãos livres.** "Começar conversa" abre a chamada **e o microfone**; o dono fala à vontade (a Ultravox já separa as vezes de falar) até tocar em **Finalizar conversa**. Não há mais o que segurar.
2. **Silenciar sem encerrar.** Durante a conversa há um botão "Silenciar microfone" / "Falar de novo", que só fecha e abre o microfone; a chamada continua.
3. **"Segurar para falar" continua existindo**, como escolha do dono para lugar com barulho ou gente por perto (um botão "Prefiro segurar para falar" e a volta "Voltar para mãos livres"). A escolha fica guardada **neste aparelho** (`localStorage`, só a palavra `free` ou `ptt`; nada da conversa).
4. **Ao finalizar, a tela mostra o resumo:** duração e **custo estimado** da chamada (segundos × tarifa por minuto, vindo do servidor), com o aviso de que a fatura da Ultravox é a que vale, e o que sobra do teto do dia. O resumo some quando uma nova conversa começa. Nada novo é guardado: o custo já é gravado em `voice_calls` e no `cost_ledger` (INV-009, INV-010: micro-dólares).
5. **Os limites não mudam (INV-011):** o teto diário de minutos, o prazo máximo da chamada (`expiresAt`) e o encerramento ao fechar a aba continuam do servidor. Mãos livres **não** desliga nenhum deles. O fechamento por silêncio (`voice.idle_close_seconds`) continua só para a chamada aberta pela palavra de ativação; na chamada aberta pelo botão o dono é quem finaliza (o pedido dele), limitado pelo prazo e pelo teto.
6. **Decisões por voz seguem protegidas (ADR-040 ponto 4).** O microfone aberto não aprova nada sozinho: `decide` exige a frase exata ("confirmo 214") dita pelo dono e conferida pelo servidor, e acima do teto a decisão vai para o Jarvis com passkey.

## Riscos e o que não está provado

- **Eco e barulho no celular.** Com o microfone aberto, o alto-falante pode ser captado. O navegador aplica cancelamento de eco, mas não foi provado num iPhone real; se atrapalhar, o dono usa fone ou volta ao "segurar para falar".
- **Custo.** A Ultravox cobra por minuto de chamada, aberto o microfone ou não; mãos livres não muda a tarifa, mas torna fácil esquecer a chamada aberta. Por isso o resumo mostra o custo, e o prazo e o teto continuam valendo.
- **O custo mostrado é estimativa** (a tarifa por minuto é a configurada); a fatura da Ultravox é a verdade.

## Reversão

`git revert`: volta o "segurar para falar" como único modo e some o resumo. Não há migração nem dado novo.
