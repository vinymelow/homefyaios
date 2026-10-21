/**
 * Dado velho (ADR-047 ponto 8; INV-011): se a última coleta de métricas de uma conta é mais antiga que `staleAfterMinutes` (ou nunca
 * aconteceu), o dado é velho e o E1 não propõe escala. Função pura: o Jarvis a usa para mostrar a defasagem; o E1, para barrar a escala.
 */
export function minutesSince(at: Date | null, now: Date): number | null {
  return at === null ? null : Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
}

export function isStale(at: Date | null, now: Date, staleAfterMinutes: number): boolean {
  const minutes = minutesSince(at, now);
  return minutes === null || minutes > staleAfterMinutes;
}
