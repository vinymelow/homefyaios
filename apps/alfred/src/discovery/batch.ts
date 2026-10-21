/**
 * O lote de descoberta (M5a; ADR-044 §2, §6, §9; HANDOFF §5.4): roda NO PROCESSO DOS AGENTES, o único com a credencial de leitura do
 * WinningHunter (INV-001, G-154). O agendador (domingo) e a API (lote manual) só enfileiram; este código faz o trabalho:
 *
 *   crédito → busca (sob o teto) → deduplica → lê a página do concorrente → monta o dossiê → o A1 analisa → grava → Ledger.
 *
 * Princípios (INV-011: o padrão seguro é parar):
 *  - sem o `check_credits` ou sem crédito, o lote NÃO busca; entrega o "lote menor com o motivo", sem sucesso falso;
 *  - o teto de buscas por lote, o de candidatos analisados (cada um é uma chamada de IA) e o teto mensal de recomendações são lidos
 *    de arquivo e nunca passam do limite; nenhuma tentativa automática (o job não se repete sozinho: seria laço de custo);
 *  - tudo o que vem da fonte e das páginas é dado não confiável (INV-004): o dossiê é determinístico e vai pelo schema (INV-005);
 *  - todo passo vai ao Ledger (`discovery.*`, ator `agent:A1`, INV-009); nada se apaga (INV-006).
 */
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { extractPage } from '@homefy/html';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { FetchedPage, PageFetcher } from '../agents/web/fetch';
import {
  isWinningHunterError,
  type WinningHunterReader,
  type WinningHunterResult,
} from '../connectors/winninghunter';
import type { CandidateAnalysis, CandidateAnalyzer } from './analyzer';
import type { DiscoveryConfig } from './config';
import { buildDossier } from './dossier';
import type { DiscoveryJob } from './queues';

const ACTOR = 'agent:A1';
/** Um lote `open` mais velho que isto perdeu o worker (caiu no meio): é fechado como falho, e outro pode abrir. */
const STALE_OPEN_MS = 60 * 60 * 1_000;
/** Quantos resultados cada busca pede (o conector corta em 50). */
const SEARCH_LIMIT = 20;

export interface DiscoveryBatchDeps {
  /** O papel `agents_rw`: é o único que escreve nas tabelas do lote. */
  pool: Pool;
  /** `null` = a conta não está conectada (P-05): o lote fecha falho dizendo isso. */
  reader: WinningHunterReader | null;
  fetcher: PageFetcher;
  analyzer: CandidateAnalyzer;
  config: DiscoveryConfig;
  /** O fuso da loja: o mês do teto mensal é o dele. */
  timeZone: string;
  logger?: Logger;
}

export type BatchOutcome =
  | { kind: 'skipped'; reason: 'duplicate' | 'busy' }
  | {
      kind: 'finished';
      batchId: string;
      status: 'closed' | 'failed';
      found: number;
      recommended: number;
      shortReason: string | null;
    };

/** A URL sem ruído para comparar: host em minúsculas, sem âncora, sem barra final, sem parâmetros de rastreio. */
export function canonicalUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$|ttclid$|ref$)/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}${url.search}`;
  } catch {
    return null;
  }
}

const REASON_TEXT: Record<string, string> = {
  credits_exhausted: 'o crédito do plano acabou',
  unauthorized: 'a chave do WinningHunter foi recusada',
  timeout: 'o WinningHunter demorou demais',
  network: 'não consegui falar com o WinningHunter',
  unavailable: 'o WinningHunter está fora do ar',
};
const reasonOf = (error: unknown): string =>
  isWinningHunterError(error)
    ? (REASON_TEXT[error.reason] ?? 'o WinningHunter respondeu algo inesperado')
    : 'falha inesperada ao falar com o WinningHunter';

export async function runDiscoveryBatch(
  deps: DiscoveryBatchDeps,
  job: DiscoveryJob,
): Promise<BatchOutcome> {
  const { pool, config } = deps;
  const log = deps.logger ?? noopLogger;
  const batchId = uuidv7();
  const correlationId = uuidv7();

  await closeStaleBatches(pool, log);
  const open = await pool.query(`SELECT 1 FROM discovery_batches WHERE status = 'open' LIMIT 1`);
  if (open.rows.length > 0) return { kind: 'skipped', reason: 'busy' };

  // Abre: o evento e a linha na mesma transação. A mesma ocorrência (dueAt/requestId) não abre dois lotes.
  const occurrence = job.dueAt ?? job.requestId ?? batchId;
  const opened = await withTransaction(pool, async (tx) => {
    const event = await emit(tx, {
      type: 'discovery.batch.opened',
      subject: { type: 'discovery_batch', id: batchId },
      actor: ACTOR,
      payload: { source: 'winninghunter', trigger: job.trigger, target: config.weeklyTarget },
      correlationId,
      idempotencyKey: `discovery-batch-opened:${occurrence}`,
    });
    if (!event.inserted) return false;
    await tx.query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, target, correlation_id)
       VALUES ($1, 'winninghunter', $2, $3, $4)`,
      [batchId, job.trigger, config.weeklyTarget, correlationId],
    );
    return true;
  });
  if (!opened) return { kind: 'skipped', reason: 'duplicate' };

  const close = async (
    status: 'closed' | 'failed',
    found: number,
    recommended: number,
    shortReason: string | null,
  ): Promise<BatchOutcome> => {
    await withTransaction(pool, async (tx) => {
      await tx.query(
        `UPDATE discovery_batches
            SET status = $2, closed_at = now(), found = $3, recommended = $4, short_reason = $5
          WHERE id = $1`,
        [batchId, status, found, recommended, shortReason],
      );
      await emit(tx, {
        type: 'discovery.batch.closed',
        subject: { type: 'discovery_batch', id: batchId },
        actor: ACTOR,
        payload: { status, found, recommended, shortReason },
        correlationId,
        idempotencyKey: `discovery-batch-closed:${batchId}`,
      });
    });
    log.info({ batchId, status, found, recommended, shortReason }, 'lote de descoberta fechou');
    return { kind: 'finished', batchId, status, found, recommended, shortReason };
  };

  try {
    // 1) O teto mensal de recomendações (G-157): o que sobra do mês, no fuso da loja.
    const used = await pool.query<{ used: number }>(
      `SELECT coalesce(sum(recommended), 0)::int AS used
         FROM discovery_batches
        WHERE status = 'closed' AND id <> $1
          AND opened_at >= (date_trunc('month', now() AT TIME ZONE $2) AT TIME ZONE $2)`,
      [batchId, deps.timeZone],
    );
    const remainingMonth = config.monthlyCap - (used.rows[0]?.used ?? 0);
    if (remainingMonth <= 0) {
      return await close(
        'closed',
        0,
        0,
        `o teto do mês (${config.monthlyCap} recomendações) já foi usado`,
      );
    }
    const target = Math.min(config.weeklyTarget, remainingMonth);

    // 2) A fonte e o crédito: sem eles, nada roda (INV-011).
    if (!deps.reader) {
      return await close('failed', 0, 0, 'o WinningHunter ainda não está conectado (P-05)');
    }
    try {
      const credits = await deps.reader.checkCredits();
      if (credits.remaining < Math.max(config.minCreditsToRun, 1)) {
        return await close('closed', 0, 0, `sem crédito no plano (restam ${credits.remaining})`);
      }
    } catch (error) {
      log.warn(
        { batchId, code: isWinningHunterError(error) ? error.code : 'unknown' },
        'check_credits falhou',
      );
      return await close('failed', 0, 0, `não consegui conferir o crédito: ${reasonOf(error)}`);
    }

    // 3) A busca, sob o teto de buscas e o de candidatos.
    const known = await knownUrls(pool);
    const pool_: WinningHunterResult[] = [];
    const inPool = new Set<string>();
    let searches = 0;
    let stop: string | null = null;
    const terms = job.query ? [job.query] : config.terms;
    search: for (const term of terms) {
      for (const kind of config.kinds) {
        if (searches >= config.maxSearchesPerBatch) {
          stop = `o teto de ${config.maxSearchesPerBatch} buscas por lote`;
          break search;
        }
        if (pool_.length >= config.maxCandidatesPerBatch) break search;
        searches += 1;
        let results: WinningHunterResult[];
        try {
          results = await deps.reader.search({
            kind,
            terms: term,
            market: config.market,
            limit: SEARCH_LIMIT,
          });
        } catch (error) {
          stop = reasonOf(error);
          log.warn(
            { batchId, code: isWinningHunterError(error) ? error.code : 'unknown' },
            'busca falhou',
          );
          break search;
        }
        for (const result of results) {
          const key = result.url ? canonicalUrl(result.url) : null;
          if (key === null || known.has(key) || inPool.has(key)) continue;
          inPool.add(key);
          pool_.push(result);
        }
      }
    }
    // Quem roda há mais tempo vem primeiro (um sinal, não uma prova de lucro; HANDOFF §5.3).
    pool_.sort((a, b) => (b.daysRunning ?? -1) - (a.daysRunning ?? -1));

    // 4) Cada candidato: a página, o dossiê, a análise do A1, a gravação e o evento.
    let found = 0;
    let recommended = 0;
    for (const result of pool_.slice(0, config.maxCandidatesPerBatch)) {
      if (recommended >= target) break;
      const status = await recordCandidate(deps, { batchId, correlationId, result });
      found += 1;
      if (status === 'recommended') recommended += 1;
    }

    // 5) O fechamento: lote menor, sempre com o motivo.
    const short =
      recommended >= target
        ? null
        : (stop ??
          (found === 0
            ? 'a busca não trouxe produtos novos'
            : `a busca trouxe ${found} produtos novos e ${recommended} passaram na análise (alvo ${target})`));
    return await close('closed', found, recommended, short ? short.slice(0, 300) : null);
  } catch (error) {
    log.error({ err: error, batchId }, 'o lote de descoberta falhou');
    return await close('failed', 0, 0, 'erro inesperado no lote; nada foi recomendado');
  }
}

/** Um lote que ficou `open` por mais de uma hora perdeu o worker: fecha como falho, para outro poder abrir. */
async function closeStaleBatches(pool: Pool, log: Logger): Promise<void> {
  const { rows } = await pool.query<{ id: string; correlation_id: string }>(
    `SELECT id, correlation_id FROM discovery_batches
      WHERE status = 'open' AND opened_at < now() - ($1 || ' milliseconds')::interval`,
    [String(STALE_OPEN_MS)],
  );
  for (const row of rows) {
    const reason = 'o lote anterior foi interrompido (o processo parou antes de terminar)';
    await withTransaction(pool, async (tx) => {
      const { rows: counts } = await tx.query<{ found: number; recommended: number }>(
        `SELECT count(*)::int AS found, (count(*) FILTER (WHERE status = 'recommended'))::int AS recommended
           FROM discovery_candidates WHERE batch_id = $1`,
        [row.id],
      );
      const found = counts[0]?.found ?? 0;
      const recommended = counts[0]?.recommended ?? 0;
      await tx.query(
        `UPDATE discovery_batches SET status = 'failed', closed_at = now(), found = $2, recommended = $3, short_reason = $4
          WHERE id = $1 AND status = 'open'`,
        [row.id, found, recommended, reason],
      );
      await emit(tx, {
        type: 'discovery.batch.closed',
        subject: { type: 'discovery_batch', id: row.id },
        actor: ACTOR,
        payload: { status: 'failed', found, recommended, shortReason: reason },
        correlationId: row.correlation_id,
        idempotencyKey: `discovery-batch-closed:${row.id}`,
      });
    });
    log.warn({ batchId: row.id }, 'lote de descoberta interrompido foi fechado');
  }
}

/** As URLs que já viraram candidato ou produto do catálogo: o candidato não volta (dedup entre lotes, ADR-044 §2). */
async function knownUrls(pool: Pool): Promise<Set<string>> {
  const { rows } = await pool.query<{ url: string }>(
    `SELECT unnest(source_urls) AS url FROM discovery_candidates
     UNION
     SELECT source_url FROM products WHERE source_url IS NOT NULL`,
  );
  const set = new Set<string>();
  for (const { url } of rows) {
    const key = canonicalUrl(url);
    if (key) set.add(key);
  }
  return set;
}

async function readPage(
  deps: DiscoveryBatchDeps,
  url: string,
): Promise<{ page: FetchedPage | null; failure?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.config.pageTimeoutMs);
  try {
    return { page: await deps.fetcher.fetch(url, { signal: controller.signal }) };
  } catch {
    return { page: null, failure: 'Não consegui ler a página do concorrente' };
  } finally {
    clearTimeout(timer);
  }
}

async function recordCandidate(
  deps: DiscoveryBatchDeps,
  args: { batchId: string; correlationId: string; result: WinningHunterResult },
): Promise<CandidateAnalysis['status']> {
  const { result } = args;
  const log = deps.logger ?? noopLogger;
  const retrievedAt = new Date().toISOString();
  const landing = result.url as string; // só entra no pool quem tem URL
  const fetched = await readPage(deps, landing);
  const extracted = fetched.page ? extractPage(fetched.page.html, fetched.page.url) : null;
  const evidence = buildDossier({ result, page: extracted, pageFailure: fetched.failure });
  const sourceUrls = [...new Set([landing, ...(fetched.page ? [fetched.page.url] : [])])];

  let analysis: CandidateAnalysis;
  try {
    analysis = await deps.analyzer.analyze({
      correlationId: args.correlationId,
      title: result.title,
      sourceUrls,
      retrievedAt,
      market: deps.config.market,
      evidence,
    });
  } catch (error) {
    log.warn({ err: error, batchId: args.batchId }, 'a análise do A1 não terminou');
    analysis = {
      status: 'needs_data',
      score: null,
      reason: 'A análise do A1 não terminou; vale tentar de novo',
      briefArtifactId: null,
    };
  }
  // Recomendar exige nota (o banco também recusa): sem nota, o candidato espera.
  if (analysis.status === 'recommended' && analysis.score === null) {
    analysis = { ...analysis, status: 'needs_data', reason: 'Sem nota do A1; não recomendo ainda' };
  }

  const candidateId = uuidv7();
  await withTransaction(deps.pool, async (tx) => {
    await tx.query(
      `INSERT INTO discovery_candidates
         (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason, brief_artifact_id)
       VALUES ($1, $2, 'winninghunter', $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
      [
        candidateId,
        args.batchId,
        sourceUrls,
        retrievedAt,
        result.title.slice(0, 200) || 'Sem título',
        JSON.stringify(evidence),
        analysis.score,
        analysis.status,
        analysis.reason.slice(0, 300),
        analysis.briefArtifactId,
      ],
    );
    await emit(tx, {
      type: 'discovery.candidate.found',
      subject: { type: 'discovery_batch', id: args.batchId },
      actor: ACTOR,
      payload: {
        candidateId,
        title: result.title.slice(0, 200) || 'Sem título',
        status: analysis.status,
        score: analysis.score,
        reason: analysis.reason.slice(0, 300),
      },
      correlationId: args.correlationId,
      idempotencyKey: `discovery-candidate:${candidateId}`,
    });
  });
  return analysis.status;
}
