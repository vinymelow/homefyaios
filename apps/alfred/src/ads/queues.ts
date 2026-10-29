/**
 * A fila da ingestão de métricas (M6; ADR-047 ponto 8). Alimentada pelo agendador (oito ocorrências por dia, a cada 3 horas), não pelo
 * Ledger. `short`: uma passada pedida enquanto outra ainda espera é desnecessária (a que espera já relê a janela inteira), então a fila a
 * recusa em vez de acumular. Falha da Meta (limite, indisponibilidade) é refeita com espera crescente; sem sucesso o dado fica velho e o
 * E1 não propõe escala (INV-011).
 */
import type { QueueSpec } from '@homefy/db';

export const ADS_QUEUES = {
  ingest: 'ads.ingest',
  /** A rodada da regra teste→escala (M12; ADR-055 §5; T-1210): o agendador a enfileira todo dia e ele mesmo a consome (lê `limits` e as métricas). */
  testVerdict: 'ads.test_verdict',
} as const;

export const ADS_QUEUE_SPECS: readonly QueueSpec[] = [
  {
    name: ADS_QUEUES.ingest,
    policy: 'short',
    retryLimit: 3,
    retryDelaySeconds: 120,
    retryBackoff: true,
    expireInSeconds: 900,
  },
  // SEM tentativa automática (como a retro semanal, INV-011): a rodada escreve estágio e cartões; repetir sozinha seria barulho. A ocorrência
  // diária não duplica (`short` + idempotência por produto). A próxima ocorrência refaz o que ficou.
  { name: ADS_QUEUES.testVerdict, policy: 'short', retryLimit: 0, expireInSeconds: 1_800 },
];
