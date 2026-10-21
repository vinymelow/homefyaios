/**
 * A fila da ingestão de métricas (M6; ADR-047 ponto 8). Alimentada pelo agendador (oito ocorrências por dia, a cada 3 horas), não pelo
 * Ledger. `short`: uma passada pedida enquanto outra ainda espera é desnecessária (a que espera já relê a janela inteira), então a fila a
 * recusa em vez de acumular. Falha da Meta (limite, indisponibilidade) é refeita com espera crescente; sem sucesso o dado fica velho e o
 * E1 não propõe escala (INV-011).
 */
import type { QueueSpec } from '@homefy/db';

export const ADS_QUEUES = {
  ingest: 'ads.ingest',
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
];
