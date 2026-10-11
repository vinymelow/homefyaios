/**
 * Contagem regressiva do prazo de um cartão (§13.3): o que vence primeiro aparece primeiro, e o texto diz quanto falta.
 * Pura: quem chama passa o "agora" (o relógio do navegador, ou fixo nos testes).
 */
export interface Remaining {
  /** Passou do prazo: a proposta vence e nada acontece (INV-011). */
  expired: boolean;
  /** "faltam 3 h 12 min", "faltam 2 d 4 h", "falta menos de 1 min" ou "venceu". */
  text: string;
  /** Falta menos de duas horas: a tela chama a atenção. */
  urgent: boolean;
  ms: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const URGENT_BELOW = 2 * HOUR;

export function remaining(expiresAt: string, now: number): Remaining {
  const ms = Date.parse(expiresAt) - now;
  if (ms <= 0) return { expired: true, text: 'venceu', urgent: false, ms };

  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  let text: string;
  if (days > 0) text = `faltam ${days} d ${hours} h`;
  else if (hours > 0) text = `faltam ${hours} h ${minutes} min`;
  else if (minutes > 0) text = `faltam ${minutes} min`;
  else text = 'falta menos de 1 min';
  return { expired: false, text, urgent: ms < URGENT_BELOW, ms };
}

/** Há quanto tempo algo aconteceu: "há 12 min", "há 3 h", "há 2 d". Menos de 1 min vira "agora há pouco". */
export function age(since: string, now: number): string {
  const ms = Math.max(0, now - Date.parse(since));
  if (ms >= DAY) return `há ${Math.floor(ms / DAY)} d`;
  if (ms >= HOUR) return `há ${Math.floor(ms / HOUR)} h`;
  if (ms >= MINUTE) return `há ${Math.floor(ms / MINUTE)} min`;
  return 'agora há pouco';
}
