/**
 * A cota diária de cartões no WhatsApp (ADR-039 ponto 6; G-79): quantos cartões NORMAIS já estão programados ou enviados para cada dia
 * do relógio do dono. O planejador decide com ela, e o Núcleo mostra "cartões de hoje contra a cota" com a MESMA conta.
 */
import type { Queryable } from '@homefy/db';

/**
 * `now` é o relógio de QUEM pergunta (o do planejador, que nos testes é fixo): a janela de dois dias não pode usar o `now()` do
 * banco, senão o mesmo teste dá outro resultado conforme o dia em que roda. Em produção os dois relógios são o mesmo.
 */
export async function cardsPerDay(
  db: Queryable,
  timeZone: string,
  now: Date = new Date(),
): Promise<Map<string, number>> {
  const { rows } = await db.query<{ day: string; n: number }>(
    `SELECT to_char((coalesce(send_after, created_at) AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS day,
            count(*)::int AS n
       FROM messages
      WHERE direction = 'out' AND kind = 'card' AND severity = 'normal'
        AND status IN ('queued', 'sending', 'sent')
        AND coalesce(send_after, created_at) >= $2::timestamptz - interval '2 days'
      GROUP BY 1`,
    [timeZone, now],
  );
  return new Map(rows.map((r) => [r.day, r.n]));
}
