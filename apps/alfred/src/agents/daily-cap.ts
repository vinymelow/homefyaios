/**
 * O teto de IA do dia para as tarefas dos agentes (G-208; auditoria de 10/11/2026; INV-010, INV-011). O teto `ai.daily_cap_cents` já barrava
 * vídeo e imagem (pelo motor de políticas), mas não as chamadas dos agentes: cada tarefa só tinha o teto próprio (`maxBudgetMicros`), e um laço
 * de tarefas podia gastar sem limite no dia. Aqui o runtime confere, ANTES de chamar o modelo, o gasto do dia no livro (`cost_ledger`, tudo:
 * agentes, vídeo, imagem e voz, porque o teto é um só, G-163) contra o teto que o dono definiu no painel de tetos. Quem responde é uma função do banco
 * (`ai_daily_cap_reached`, migração 0044): o processo dos agentes continua sem ler tetos nem o livro de custos (INV-001, INV-021).
 *
 * Sem teto definido não há o que conferir: vale só o teto por tarefa, como antes (o dono define o do dia no painel; G-208 registra a escolha).
 * O "dia" é o do dono, o mesmo dos cartões de custo. Dinheiro em inteiros: micro-dólares no livro, centavos no teto.
 */
import { dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';

export const AI_DAILY_CAP_KEY = 'ai.daily_cap_cents';

const MICROS_PER_CENT = 10_000;

export interface DailyCapState {
  capCents: number;
  /** O gasto do dia, em centavos, arredondado para cima. */
  spentCents: number;
  /** O dia do dono (`AAAA-MM-DD`). */
  day: string;
}

/** O estado do teto quando ele JÁ foi atingido; `null` se há margem ou se o dono ainda não definiu o teto. */
export async function aiDailyCapReached(
  db: Queryable,
  now: Date,
  ownerTimeZone: string,
): Promise<DailyCapState | null> {
  const day = localDate(now, ownerTimeZone);
  const { start, end } = dayBoundsUtc(day, ownerTimeZone);
  // O processo dos agentes não lê `limits` nem `cost_ledger` (INV-001, INV-021): a função do banco responde só esta pergunta (0044).
  const { rows } = await db.query<{ cap_cents: string; spent_micros: string }>(
    'SELECT cap_cents::text AS cap_cents, spent_micros::text AS spent_micros FROM ai_daily_cap_reached($1, $2)',
    [start, end],
  );
  const row = rows[0];
  if (!row) return null;
  const micros = BigInt(row.spent_micros);
  const spentCents = Number((micros + BigInt(MICROS_PER_CENT - 1)) / BigInt(MICROS_PER_CENT));
  return { capCents: Number(row.cap_cents), spentCents, day };
}
