/**
 * A fila do executor (M3; ADR-036 ponto 1). Alimentada pelo despachante (`policy.decided` e `approval.decided`) e pela varredura do
 * próprio executor; consumida só pelo `alfred-executor`. O migrador a cria, com a política de tentativas abaixo. O pg-boss cuida de
 * falha de INFRAESTRUTURA (a loja fora do ar, o banco que piscou); a falha do TRABALHO (a loja recusou, a verificação não bateu)
 * é registrada na ação (`actions.error`) e não se repete sozinha.
 */
import type { QueueSpec } from '@homefy/db';
import { X3_QUEUE } from '../channels/queues';
import { X6_QUEUE } from '../social/queues';

export const EXECUTOR_QUEUES = {
  /** Uma proposta liberada (pela política ou pelo dono) à espera da escrita. */
  run: 'executor.run',
  /** Uma mensagem ao dono à espera do envio pelo WhatsApp (X3; M4, ADR-039). Alimentada pelo `alfred-api`, que grava a linha `queued`. */
  x3: X3_QUEUE,
  /**
   * O andamento de um vídeo no X5 (M5; ADR-041, ponto 4): a consulta ao provedor a cada `X5_POLL_SECONDS`, o download e a guarda. Quem
   * a alimenta é o próprio X5 (com `start_after`) e a varredura; a chave de deduplicação é o id do criativo.
   */
  x5: 'executor.x5',
  /**
   * O comentário com a palavra à espera da DM (X6; M15, ADR-073 ponto 4). Alimentada pelo webhook do `alfred-api` (na transação que grava
   * o comentário) e pela varredura do X6; a chave de deduplicação é `<plataforma>:<id do comentário>`.
   */
  x6: X6_QUEUE,
} as const;

export const EXECUTOR_QUEUE_SPECS: readonly QueueSpec[] = [
  // O laço é idempotente (a chave `x1:<proposalId>` e o estado gravado antes de cada efeito): tentar de novo é sempre seguro.
  // `short`: no máximo UM job esperando por proposta (a `singletonKey` é o id dela). A varredura reenfileira a mesma proposta a cada
  // poucos segundos enquanto ela não anda, e numa fila `standard` cada passada empilhava um job novo: com várias propostas abertas o
  // fluxo de jobs ficava maior do que o worker esvaziava, e o job de uma proposta nova esperava atrás das duplicatas (visto no CI do
  // Compose: a reversão liberada pela política ficava minutos sem começar). Mesma correção do X3 e do X5 (G-100).
  {
    name: EXECUTOR_QUEUES.run,
    policy: 'short',
    retryLimit: 5,
    retryDelaySeconds: 15,
    retryBackoff: true,
    expireInSeconds: 600,
  },
  // O envio é pelo menos uma vez, e o estado da linha de `messages` é gravado antes do efeito: tentar de novo é seguro, e a
  // falha do envio em si (a Evolution fora do ar) é decidida pelo X3 com `attempts`, não pelo pg-boss.
  // `short`: no máximo UM job esperando por mensagem (a `singletonKey` é o id dela). Sem isso o pg-boss NÃO deduplica nada, e a
  // varredura, que roda a cada poucos segundos, empilhava um job novo para cada mensagem ainda na fila: o backlog crescia mais
  // depressa do que o worker (um job por consulta) o esvaziava, e a mensagem nova esperava atrás de duplicatas (G-100).
  {
    name: EXECUTOR_QUEUES.x3,
    policy: 'short',
    retryLimit: 3,
    retryDelaySeconds: 15,
    retryBackoff: true,
    expireInSeconds: 300,
  },
  // O X5 grava o estado do vídeo ANTES de cada efeito (o envio ao provedor, o download, a guarda): tentar de novo é seguro, e o que
  // não se pode repetir (pagar duas vezes) é decidido pelo estado, não pela fila (G-113). `short`, pelo mesmo motivo do X3 (G-100).
  {
    name: EXECUTOR_QUEUES.x5,
    policy: 'short',
    retryLimit: 5,
    retryDelaySeconds: 15,
    retryBackoff: true,
    expireInSeconds: 900,
  },
  // O X6 grava a linha `sending` ANTES do envio (uma por comentário, para sempre): tentar de novo nunca manda duas DMs. `short`, pelo
  // mesmo motivo do X3 (G-100). Expira cedo: a janela da Meta é de dias, mas a DM que demora horas já perdeu o momento.
  {
    name: EXECUTOR_QUEUES.x6,
    policy: 'short',
    retryLimit: 3,
    retryDelaySeconds: 15,
    retryBackoff: true,
    expireInSeconds: 300,
  },
];
