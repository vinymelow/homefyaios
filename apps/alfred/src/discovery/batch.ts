/**
 * O lote de descoberta (M5a; ADR-044 §2, §6, §9; HANDOFF §5.4): roda NO PROCESSO DOS AGENTES, o único com a credencial de leitura do
 * WinningHunter (INV-001, G-154). O agendador (domingo) e a API (lote manual) só enfileiram; este código faz o trabalho:
 *
 *   crédito → busca (sob o teto) → deduplica → lê a página do concorrente → monta o dossiê → o Research (A11) tria o lote UMA vez →
 *   o código calcula nota e decisão → quem PAROU é gravado sem gastar o A1 → o A1 analisa o resto, pela nota → grava → Ledger.
 *
 * O Research (M14; ADR-057 §8; G-197) é falha segura (INV-011): desligado, desativado, com erro, saída inválida ou teto estourado, o lote segue
 * EXATAMENTE como antes (ordenado por dias no ar, todos pelo A1) e o motivo curto do lote diz, em português, que ele não rodou e por quê.
 *
 * Princípios (INV-011: o padrão seguro é parar):
 *  - sem o `check_credits` ou sem crédito, o lote NÃO busca; entrega o "lote menor com o motivo", sem sucesso falso;
 *  - o teto de buscas por lote, o de candidatos analisados (cada um é uma chamada de IA) e o teto mensal de recomendações são lidos
 *    de arquivo e nunca passam do limite; nenhuma tentativa automática (o job não se repete sozinho: seria laço de custo);
 *  - tudo o que vem da fonte e das páginas é dado não confiável (INV-004): o dossiê é determinístico e vai pelo schema (INV-005);
 *  - todo passo vai ao Ledger (`discovery.*`, ator `agent:A1`; o do Research, `agent:A11`; INV-009); nada se apaga (INV-006).
 */
import type { DiscoveryEvidence } from '@homefy/contracts';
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
import {
  causeOf,
  evaluateResearch,
  researchSkipReason,
  type CandidateResearch,
  type Researcher,
  type ResearchEvaluation,
} from './research';
import type { ResearchConfig } from './research-config';
import type { DiscoveryJob } from './queues';

const ACTOR = 'agent:A1';
const RESEARCH_ACTOR = 'agent:A11';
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
  /**
   * O Research (A11; M14; ADR-057): tria o lote uma vez, antes do A1. `null` = não disponível neste processo (o lote segue sem ele e diz isso).
   * Ausente = o lote de antes do M14, sem o passo e sem o evento (só os testes antigos do lote o montam assim).
   */
  researcher?: Researcher | null;
  /** Lê `knowledge/ops/research.yaml` A CADA lote (o dono edita o arquivo). Lança se o arquivo estiver inválido: o lote segue sem o Research. */
  researchConfig?: () => ResearchConfig;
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

    const candidates = pool_.slice(0, config.maxCandidatesPerBatch);

    // 4) O Research (A11) tria o lote UMA vez, antes do A1. Falhou ou está desligado: `research.evaluation` é nulo e nada muda abaixo.
    const research = await researchStep(deps, { batchId, correlationId, candidates });
    const judged = (result: WinningHunterResult): CandidateResearch | undefined =>
      research.evaluation?.byRef.get(research.refs.get(result) ?? '');

    // 5) Quem o código mandou PARAR é gravado com o motivo e NÃO gasta chamada do A1.
    let found = 0;
    let recommended = 0;
    const forA1: WinningHunterResult[] = [];
    for (const result of candidates) {
      const verdict = judged(result);
      if (verdict?.decision !== 'STOP') {
        forA1.push(result);
        continue;
      }
      await recordCandidate(deps, {
        batchId,
        correlationId,
        result,
        prepared: research.prepared.get(result),
        research: verdict,
      });
      found += 1;
    }
    // O resto vai ao A1 pela nota do Research (maior primeiro); quem não tem nota fica depois, na ordem de antes (dias no ar). Ordenação estável.
    forA1.sort((a, b) => (judged(b)?.score ?? -1) - (judged(a)?.score ?? -1));

    // 6) Cada candidato: a página, o dossiê, a análise do A1, a gravação e o evento.
    for (const result of forA1) {
      if (recommended >= target) break;
      const status = await recordCandidate(deps, {
        batchId,
        correlationId,
        result,
        prepared: research.prepared.get(result),
        research: judged(result),
      });
      found += 1;
      if (status === 'recommended') recommended += 1;
    }

    // 7) O fechamento: lote menor, sempre com o motivo; e, se o Research não rodou, o porquê.
    const short =
      recommended >= target
        ? null
        : (stop ??
          (found === 0
            ? 'a busca não trouxe produtos novos'
            : `a busca trouxe ${found} produtos novos e ${recommended} passaram na análise (alvo ${target})`));
    const reasons = [short, research.skipReason].filter((r): r is string => Boolean(r));
    return await close(
      'closed',
      found,
      recommended,
      reasons.length > 0 ? reasons.join('. ').slice(0, 300) : null,
    );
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

/** O que o lote observa de UM candidato antes de qualquer análise: a página lida e o dossiê determinístico. */
interface Prepared {
  retrievedAt: string;
  evidence: DiscoveryEvidence;
  sourceUrls: string[];
}

async function prepare(deps: DiscoveryBatchDeps, result: WinningHunterResult): Promise<Prepared> {
  const retrievedAt = new Date().toISOString();
  const landing = result.url as string; // só entra no pool quem tem URL
  const fetched = await readPage(deps, landing);
  const extracted = fetched.page ? extractPage(fetched.page.html, fetched.page.url) : null;
  const evidence = buildDossier({ result, page: extracted, pageFailure: fetched.failure });
  const sourceUrls = [...new Set([landing, ...(fetched.page ? [fetched.page.url] : [])])];
  return { retrievedAt, evidence, sourceUrls };
}

interface ResearchStep {
  /** `null` = o Research não rodou (ou nem está ligado): o lote segue como antes. */
  evaluation: ResearchEvaluation | null;
  /** Por que não rodou, em português; `null` quando rodou ou quando o passo nem existe (lote de antes do M14). */
  skipReason: string | null;
  /** As páginas já lidas para o Research: o A1 reusa (a mesma leitura, uma vez só). */
  prepared: Map<WinningHunterResult, Prepared>;
  refs: Map<WinningHunterResult, string>;
}

/**
 * O passo do Research (A11; ADR-057 §8). Nunca lança: qualquer falha vira `evaluation: null` com o motivo, e o evento
 * `discovery.research.completed` registra `ran = false`. O que o agente devolve é só relato: a nota e a decisão saem de `evaluateResearch`.
 */
async function researchStep(
  deps: DiscoveryBatchDeps,
  args: { batchId: string; correlationId: string; candidates: readonly WinningHunterResult[] },
): Promise<ResearchStep> {
  const log = deps.logger ?? noopLogger;
  const prepared = new Map<WinningHunterResult, Prepared>();
  const refs = new Map<WinningHunterResult, string>();
  const none: ResearchStep = { evaluation: null, skipReason: null, prepared, refs };
  if (deps.researcher === undefined) return none; // o lote de antes do M14: sem o passo e sem o evento
  if (args.candidates.length === 0) return none; // nada para triar: nenhuma tarefa, nenhum custo

  const report = async (
    evaluation: ResearchEvaluation | null,
    skipReason: string | null,
  ): Promise<ResearchStep> => {
    const counts = evaluation?.counts ?? {
      scored: 0,
      proceed: 0,
      investigate: 0,
      stopped: 0,
      diverged: 0,
    };
    await withTransaction(deps.pool, (tx) =>
      emit(tx, {
        type: 'discovery.research.completed',
        subject: { type: 'discovery_batch', id: args.batchId },
        actor: RESEARCH_ACTOR,
        payload: {
          ran: evaluation !== null,
          pool: args.candidates.length,
          ...counts,
          reason: skipReason,
        },
        correlationId: args.correlationId,
        idempotencyKey: `discovery-research:${args.batchId}`,
      }),
    );
    return { evaluation, skipReason, prepared, refs };
  };

  let config: ResearchConfig;
  try {
    if (!deps.researchConfig) return await report(null, researchSkipReason('not_wired'));
    config = deps.researchConfig();
  } catch (error) {
    log.warn(
      { err: error, batchId: args.batchId },
      'research.yaml inválido: o lote segue sem o Research',
    );
    return await report(null, researchSkipReason('config'));
  }
  if (!config.enabled) return await report(null, researchSkipReason('off'));
  if (deps.researcher === null) return await report(null, researchSkipReason('not_wired'));

  // A página de cada candidato é lida AGORA (uma vez só; o A1 reusa): é dela que vem o preço que o Research precisa.
  args.candidates.forEach((result, index) =>
    refs.set(result, `C${String(index + 1).padStart(2, '0')}`),
  );
  for (const result of args.candidates) prepared.set(result, await prepare(deps, result));

  try {
    const run = await deps.researcher.research({
      correlationId: args.correlationId,
      batchId: args.batchId,
      config,
      candidates: args.candidates.map((result) => {
        const seen = prepared.get(result) as Prepared;
        return {
          ref: refs.get(result) as string,
          title: result.title,
          url: result.url as string,
          platform: result.platform,
          daysRunning: result.daysRunning,
          priceCents: seen.evidence.offer.priceCents,
          offerText: seen.evidence.offer.text,
          triggers: seen.evidence.page.triggers,
          hasReviews: seen.evidence.page.hasReviews,
        };
      }),
    });
    const evaluation = evaluateResearch(run, new Set(refs.values()), config);
    // A divergência vai ao log só com números e rótulos: nenhum texto de fora, nenhum segredo (INV-004, INV-008).
    for (const [ref, verdict] of evaluation.byRef) {
      if (!verdict.record.diverged) continue;
      log.warn(
        {
          batchId: args.batchId,
          ref,
          modelScore: verdict.record.model?.score ?? null,
          codeScore: verdict.score,
          modelDecision: verdict.record.model?.decision ?? null,
          codeDecision: verdict.decision,
        },
        'a conta do Research (modelo) divergiu da do código: vale a do código',
      );
    }
    return await report(evaluation, null);
  } catch (error) {
    const cause = causeOf(error);
    log.warn({ batchId: args.batchId, cause }, 'o Research não rodou: o lote segue como antes');
    return await report(null, researchSkipReason(cause));
  }
}

async function recordCandidate(
  deps: DiscoveryBatchDeps,
  args: {
    batchId: string;
    correlationId: string;
    result: WinningHunterResult;
    /** A página já lida para o Research; ausente = lê agora (como antes). */
    prepared?: Prepared | undefined;
    /** O que o código concluiu a partir do Research; `STOP` grava sem chamar o A1. */
    research?: CandidateResearch | undefined;
  },
): Promise<CandidateAnalysis['status']> {
  const { result } = args;
  const log = deps.logger ?? noopLogger;
  const { retrievedAt, evidence, sourceUrls } = args.prepared ?? (await prepare(deps, result));

  let analysis: CandidateAnalysis;
  if (args.research?.decision === 'STOP') {
    // O código parou o candidato: a linha leva o motivo e o A1 não é chamado (nenhum custo de IA a mais).
    analysis = {
      status: 'dismissed',
      score: null,
      reason: args.research.stopReason ?? 'Descartado pelo Research',
      briefArtifactId: null,
    };
  } else {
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
  }
  // Recomendar exige nota (o banco também recusa): sem nota, o candidato espera.
  if (analysis.status === 'recommended' && analysis.score === null) {
    analysis = { ...analysis, status: 'needs_data', reason: 'Sem nota do A1; não recomendo ainda' };
  }

  const candidateId = uuidv7();
  await withTransaction(deps.pool, async (tx) => {
    await tx.query(
      `INSERT INTO discovery_candidates
         (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason, brief_artifact_id,
          research, research_score, research_decision)
       VALUES ($1, $2, 'winninghunter', $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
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
        args.research ? JSON.stringify(args.research.record) : null,
        args.research?.score ?? null,
        args.research?.decision ?? null,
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
