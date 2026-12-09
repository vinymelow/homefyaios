# ADR-072 — O Jarvis vê tudo o que é preciso e só age com cartão

- **Status:** Aceita
- **Origem:** pedido do dono em 08/12/2026: o Jarvis deve ter acesso a todas as informações possíveis para notificar de tudo, problemas e coisas boas (metas atingidas, tickets sem resposta, oferta fraca porque a janela de Natal fechou), pensando como o dono pensa, sempre dentro das regras da casa.
- **Data:** 2026-12-08

## Contexto

Hoje o Jarvis enxerga pouco: a Shopify só em leitura de produtos, estoque, pedidos e temas; o atendimento só em simulação; descontos, frete, fulfillment e clientes não existem. No chat o Claude faz tudo porque o conector tem acesso amplo e o dono acompanha cada passo. O Jarvis roda sozinho, então o alcance dele precisa ser aberto com cuidado.

## Decisão

1. **Separar ver de agir.** Leitura pode ser ampla; escrita continua estreita (INV-001, INV-002).
   - Ver: tudo o que ajuda a avisar o dono. Escopos só de leitura.
   - Agir: só o executor, só depois do cartão do dono, nascendo desligado (INV-006).
2. **Capacidades de leitura, uma por vez**, cada uma com seu teste de contrato (INV-007):
   - Shopify: descontos, frete e entrega, fulfillment (acrescentar ao app de leitura).
   - Clientes: só contagens e segmentos, sem dados pessoais soltos (INV-004). O endereço do cliente vira código.
   - E-mail de atendimento (Hostinger): IMAP só de leitura. O briefing diz quantos tickets estão sem resposta há mais de X horas e o assunto. O conteúdo é dado não confiável.
   - Klaviyo: métricas de campanhas e fluxos, em leitura.
3. **Capacidades de escrita, depois e com cartão.** Desconto novo, mudança de regra de frete, resposta ao cliente. Um app de escrita por classe de risco, todos só no `alfred-executor`. Cada ação: proposta, política, aprovação, `rollback_ref`, evento no Ledger (INV-003). Teto de dinheiro nos parâmetros, nunca fixo no código (CLAUDE.md).
4. **Notificar o bom e o ruim.** O briefing e os alertas cobrem:
   - problemas (tickets sem resposta, queda de venda, estoque, falha de entrega);
   - boas notícias (meta atingida, recorde, criativo vencedor).
5. **Pensar como o dono: contexto antes de culpar.** Antes de dizer "a oferta está fraca", o Alfred compara com a fase do calendário (`knowledge/calendar/2026-q4.yaml`: fim do corte de Natal, pós-BFCM, janeiro) e com a mesma fase do ano anterior, se houver dado. Sem dado suficiente, ele diz "não sei" e não conclui (INV-011).
6. **Mudança de regra a decidir:** hoje o código recusa qualquer escopo de escrita além de `write_products` no app de escrita. Abrir mais um app de escrita exige alterar essa conferência, `docs/IMPLEMENTATION.md` e os testes no mesmo pull request. Os nomes exatos dos escopos serão conferidos na Shopify antes (o Dev Dashboard muda de tela).

## Respostas do dono (08/12/2026)

- E-mail de atendimento: o da Hostinger, **uma caixa só**.
- Metas: venda de €1.000, margem líquida de 23 a 35%, valor por venda de €20 a €30. Ficam em `knowledge/ops/business-goals.yaml` (G-239).
- Quem responde o cliente no primeiro contato: o dono perguntou. Recomendação registrada: o Jarvis lê e **rascunha**, o dono aprova a resposta (cartão, INV-002). Resposta automática só depois, para categorias seguras (onde está meu pedido), com ADR própria.

## Ainda em aberto

- Quanto tempo sem resposta conta como atrasado (12 h, 24 h)?
- Período da meta de €1.000 (mensal?) — Q-38.
- Moeda da loja EUR contra a INV-010 (USD) — C-31, Q-38.
- Qual capacidade entra primeiro depois dos 2 apps da Shopify?

## Consequências

- O dono passa a receber o quadro completo sem abrir nada.
- Mais leitura significa mais superfície de privacidade: por isso clientes só agregados.
- Cada capacidade nova é um marco pequeno, com critério de aceite, e não um pacote grande.

## Andamento

- 09/12/2026: primeira leitura entregue na conversa (voz e texto): `store_catalog` e `store_numbers` (T-1533). Leem só o banco do Alfred; nenhuma credencial nova.
- Próximas, uma por vez (ROADMAP T-1534 a T-1538): histórico de pedidos, Shopify Analytics (`read_reports`), descontos/frete/fulfillment, gasto real da Meta, e mais pedidos aos departamentos por cartão.

## Reversão

É só texto. Reverter esta ADR não altera nenhum código; cada capacidade nova traz a sua própria reversão.
