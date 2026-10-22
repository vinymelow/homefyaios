/**
 * O intervalo com que cada worker olha a fila (`QUEUE_POLL_SECONDS`; IMPLEMENTATION.md §6.1). Um worker pega UM job por olhada e espera o
 * intervalo antes da próxima, então ele é a vazão máxima: com o padrão do pg-boss (2 s), um surto de eventos esperava minutos na fila.
 * Padrão da Alfred: 1 s. Faixa de 0,5 a 10 s (0,5 s é o mínimo do pg-boss).
 */
export const DEFAULT_QUEUE_POLL_SECONDS = 1;

export function queuePollSeconds(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.QUEUE_POLL_SECONDS?.trim();
  if (raw === undefined || raw === '') return DEFAULT_QUEUE_POLL_SECONDS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0.5 || value > 10) {
    throw new Error('QUEUE_POLL_SECONDS deve ser um número de 0,5 a 10 (segundos)');
  }
  return value;
}
