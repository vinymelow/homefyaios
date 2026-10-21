/**
 * A porta 1 da descoberta (M5a; ADR-044 §7; D-04; G-161): o dono ESCOLHE quais candidatos do lote seguem. Cada escolha vira um produto
 * (`SUBMITTED`) e o evento `product.submitted` em modo `proactive_discovery` dá a partida no fluxo de venda (o A1 roda de novo, no
 * playbook normal, e a pesquisa de mercado só começa depois). Nada acontece sem a escolha: o lote só RECOMENDA (INV-011).
 *
 * Tudo numa transação só (a API, `api_rw`): produto, elo `discovery_selections`, `product.submitted` e `discovery.candidate.selected`
 * entram juntos ou nenhum. O candidato é imutável; a escolha fica no elo, e a chave primária do elo impede escolher duas vezes (duas
 * abas, dois pedidos ao mesmo tempo). Descartado (`dismissed`) não se escolhe: o A1 o recusou. `needs_data` se escolhe (é o dono quem
 * dá o custo), mas sem custo o A1 devolve `NEEDS_DATA` e nada avança para anúncios.
 */
import type { DiscoverySelectRequest, DiscoverySelectResponse } from '@homefy/contracts';
import { ConflictError, NotFoundError, uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import { assertLinkFree, supplierIdOf } from '../products/submit';

interface CandidateRow {
  id: string;
  batch_id: string;
  source_urls: string[];
  retrieved_at: Date;
  title: string;
  status: 'recommended' | 'needs_data' | 'dismissed';
}

/** Só `http(s)` válido vai para o evento (o contrato exige `z.url()`); o resto da lista (dado não confiável, INV-004) fica de fora. */
function httpUrls(urls: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    try {
      const url = new URL(raw);
      if (url.protocol === 'http:' || url.protocol === 'https:') out.push(url.toString());
    } catch {
      /* ignora o que não é endereço */
    }
  }
  return out;
}

export async function selectCandidates(
  tx: PoolClient,
  request: DiscoverySelectRequest,
): Promise<DiscoverySelectResponse> {
  const items: DiscoverySelectResponse['items'] = [];
  for (const item of request.items) {
    const { rows } = await tx.query<CandidateRow>(
      `SELECT id, batch_id, source_urls, retrieved_at, title, status
         FROM discovery_candidates WHERE id = $1`,
      [item.candidateId],
    );
    const candidate = rows[0];
    if (!candidate) {
      throw new NotFoundError('discovery.candidate_not_found', 'Este candidato não existe.');
    }
    if (candidate.status === 'dismissed') {
      throw new ConflictError(
        'discovery.candidate_dismissed',
        `"${candidate.title}" foi descartado pelo A1. Peça um novo lote.`,
      );
    }
    const taken = await tx.query(`SELECT 1 FROM discovery_selections WHERE candidate_id = $1`, [
      candidate.id,
    ]);
    if (taken.rows.length > 0) {
      throw new ConflictError(
        'discovery.already_selected',
        `"${candidate.title}" já foi escolhido. Abra-o no Pipeline.`,
      );
    }

    const urls = httpUrls(candidate.source_urls);
    const landing = urls[0];
    if (!landing) {
      throw new ConflictError(
        'discovery.no_link',
        `"${candidate.title}" não tem um link válido para o A1 ler.`,
      );
    }
    await assertLinkFree(tx, landing, null);

    const productId = uuidv7();
    const supplier = new URL(landing).hostname.replace(/^www\./, '').slice(0, 80);
    const supplierId = await supplierIdOf(tx, supplier);
    await tx.query(
      `INSERT INTO products
         (id, title, stage, market, source_url, supplier_id, unit_cost_cents, regulated)
       VALUES ($1, $2, 'SUBMITTED', 'US', $3, $4, $5, false)`,
      [productId, candidate.title, landing, supplierId, item.unitCostCents],
    );
    await emit(tx, {
      type: 'product.submitted',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: {
        sourceUrl: landing,
        supplier,
        market: 'US',
        notes: '',
        unitCostCents: item.unitCostCents,
        sourceMode: 'proactive_discovery',
        discovery: {
          source: 'winninghunter',
          sourceUrls: urls.slice(0, 20),
          retrievedAt: candidate.retrieved_at.toISOString(),
        },
      },
    });
    await tx.query(`INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`, [
      candidate.id,
      productId,
    ]);
    await emit(tx, {
      type: 'discovery.candidate.selected',
      subject: { type: 'discovery_batch', id: candidate.batch_id },
      actor: 'operator',
      payload: {
        candidateId: candidate.id,
        productId,
        title: candidate.title,
        unitCostCents: item.unitCostCents,
      },
      idempotencyKey: `discovery-selected:${candidate.id}`,
    });
    items.push({ candidateId: candidate.id, productId, title: candidate.title });
  }
  return { items };
}
