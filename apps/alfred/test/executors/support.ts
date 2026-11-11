/**
 * A bancada do executor X1: Postgres 17 real, o orquestrador e os agentes em modo falso levando um produto até a proposta de
 * publicação, o motor de políticas (E3) decidindo e o dono aprovando, e a Shopify FALSA (em memória) com os dois lados ligados:
 * o leitor (token de leitura) e o escritor (token de escrita). Nada aqui toca loja, modelo ou rede de verdade.
 */
import { expect } from 'vitest';
import type { Pool } from '@homefy/db';
import {
  createFakeShopify,
  productGid,
  type FakeShopify,
  type FixtureProduct,
} from '../../src/connectors/shopify/fake';
import { FAKE_RUNTIME_BUCKET } from '../../src/connectors/shopify/fake/server';
import type { ShopifyReader } from '../../src/connectors/shopify/reader';
import type { ShopifyWriter } from '../../src/connectors/shopify/writer';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { X1Executor, type X1Options } from '../../src/executors/x1';
import { NOW, pipelineFor } from '../agents/support';
import { captureLogger } from '../helpers';
import { createRig, eventsOf, type Rig } from '../orchestrator/rig';

export interface ExecRig {
  rig: Rig;
  fake: FakeShopify;
  /** O pool do papel `executor_rw`: o único que o X1 usa. */
  pool: Pool;
  executor: X1Executor;
  engine: PolicyEngine;
  p: ReturnType<typeof pipelineFor>;
  log: ReturnType<typeof captureLogger>;
  /** Um produto da fixture ligado a uma proposta de publicação esperando a política. */
  propose(options?: ProposeOptions): Promise<Proposed>;
  /** `propose` + a política decide + o dono aprova: pronta para o executor. */
  approved(options?: ProposeOptions): Promise<Proposed>;
  /**
   * `propose` + autonomia 3 para a ação + a política libera sozinha: pronta para o executor sem aprovação. A autonomia FICA em 3
   * (o executor a relê); `clean()` a remove.
   */
  allowed(options?: ProposeOptions): Promise<Proposed>;
  /** O estado de uma proposta e da ação dela. */
  state(proposalId: string): Promise<{
    status: string;
    action: null | {
      id: string;
      status: string;
      error: string | null;
      response: Record<string, unknown> | null;
      rollback: Record<string, unknown> | null;
      external_ref: string | null;
    };
  }>;
  /** Os eventos de um tipo ligados a uma ação ou proposta. */
  eventsOfAction(type: string, actionId: string): Promise<Awaited<ReturnType<typeof eventsOf>>>;
  /** As escritas que a loja falsa recebeu (mutações). */
  writes(): number;
  /** Zera o que um teste deixou no banco compartilhado e que pode mudar a decisão do seguinte (autonomia, kill switch). */
  clean(): Promise<void>;
  close(): Promise<void>;
}

export interface ProposeOptions {
  /** `ACTIVE` (padrão) ou `DRAFT`: de que produto da fixture a proposta trata. */
  status?: 'ACTIVE' | 'DRAFT';
  /** Produto sem endereço na Shopify (envio novo). */
  noGid?: boolean;
}

export interface Proposed {
  productId: string;
  runId: string;
  proposalId: string;
  /** O produto da fixture e o endereço dele na loja falsa. */
  numericId: number;
  gid: string;
  /** O que a loja tinha antes de qualquer escrita. */
  before: FixtureProduct;
}

export async function createExecRig(
  options: {
    fake?: Parameters<typeof createFakeShopify>[0];
    executor?: Partial<X1Options>;
    /** Troca o leitor ou o escritor do executor por um que falha onde o teste quer (a loja falsa continua a mesma). */
    wrapReader?: (reader: ShopifyReader) => ShopifyReader;
    wrapWriter?: (writer: ShopifyWriter) => ShopifyWriter;
  } = {},
): Promise<ExecRig> {
  const rig = await createRig();
  const fake = createFakeShopify({
    server: { bucket: FAKE_RUNTIME_BUCKET, ...options.fake?.server },
    reader: { backoffMs: 1, ...options.fake?.reader },
    writer: { backoffMs: 1, ...options.fake?.writer },
  });
  const pool = rig.db.pool('executor_rw');
  const log = captureLogger();
  const policy = loadPolicyConfig();
  const executor = new X1Executor({
    pool,
    reader: options.wrapReader ? options.wrapReader(fake.reader) : fake.reader,
    writer: options.wrapWriter ? options.wrapWriter(fake.writer) : fake.writer,
    policy,
    logger: log,
    clock: () => NOW,
    ...options.executor,
  });
  const engine = new PolicyEngine({ pool: rig.api, config: policy, clock: () => NOW });
  const p = pipelineFor(rig);
  const used = new Set<number>();

  const pick = (status: 'ACTIVE' | 'DRAFT'): FixtureProduct => {
    const all = fake.server.store.list();
    const found = all.find((product) => product.status === status && !used.has(product.numericId));
    if (found) {
      used.add(found.numericId);
      return found;
    }
    // A fixture tem poucos rascunhos (2): quando acabam, nasce um novo, clone de um existente, com identificadores próprios.
    const template = all.find((product) => product.status === status);
    if (!template) throw new Error(`a fixture não tem nenhum produto ${status}`);
    const numericId = 9_000_000 + used.size;
    const clone: FixtureProduct = {
      ...structuredClone(template),
      numericId,
      handle: `${template.handle}-${numericId}`,
      variants: template.variants.map((v, i) => ({
        ...v,
        numericId: numericId * 100 + i,
        inventoryItemNumericId: numericId * 100 + i,
      })),
    };
    fake.server.store.add(clone);
    used.add(numericId);
    return clone;
  };

  const propose = async (opts: ProposeOptions = {}): Promise<Proposed> => {
    const before = structuredClone(pick(opts.status ?? 'ACTIVE'));
    const gid = productGid(before.numericId);
    const { productId, runId } = await p.submitRack('', opts.noGid ? { inStore: false } : {});
    if (!opts.noGid) {
      // O espelho da Shopify (o sincronizador o escreve em produção): o produto da proposta é este da fixture.
      const price = Math.min(...before.variants.map((v) => Math.round(Number(v.price) * 100)));
      await rig.admin.query(
        `UPDATE products SET shopify_gid = $2, shopify_status = $3, price_cents = $4 WHERE id = $1`,
        [productId, gid, before.status, price],
      );
    }
    await p.drive(runId);
    const rows = await p.rows<{ id: string; status: string }>(
      "SELECT id, status FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
      [runId],
    );
    expect(rows).toHaveLength(1);
    return {
      productId,
      runId,
      proposalId: rows[0]?.id as string,
      numericId: before.numericId,
      gid,
      before,
    };
  };

  const approved = async (opts: ProposeOptions = {}): Promise<Proposed> => {
    const proposed = await propose(opts);
    const evaluated = await engine.evaluateProposal(proposed.proposalId);
    if (
      !evaluated.evaluated ||
      evaluated.status !== 'awaiting_approval' ||
      evaluated.shortCode === null
    ) {
      throw new Error(
        `esperava um cartão aberto, e a política respondeu ${JSON.stringify(evaluated)}`,
      );
    }
    const decided = await engine.decide({
      shortCode: evaluated.shortCode,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: true,
    });
    expect(decided.outcome).toBe('approved');
    return proposed;
  };

  const allowed = async (opts: ProposeOptions = {}): Promise<Proposed> => {
    const proposed = await propose(opts);
    await rig.admin.query(
      `INSERT INTO autonomy_levels (action_type, level) VALUES ('shopify.publish_page', 3)
       ON CONFLICT (action_type) DO UPDATE SET level = 3`,
    );
    // A autonomia fica em 3 enquanto o teste roda: o executor a relê no instante da execução. Quem usa `allowed` a limpa depois.
    const evaluated = await engine.evaluateProposal(proposed.proposalId);
    expect(evaluated).toMatchObject({ evaluated: true, decision: 'ALLOW', status: 'allowed' });
    return proposed;
  };

  return {
    rig,
    fake,
    pool,
    executor,
    engine,
    p,
    log,
    propose,
    approved,
    allowed,
    async state(proposalId) {
      const proposal = await rig.admin.query<{ status: string }>(
        'SELECT status FROM proposals WHERE id = $1',
        [proposalId],
      );
      const action = await rig.admin.query<{
        id: string;
        status: string;
        error: string | null;
        response: Record<string, unknown> | null;
        rollback: Record<string, unknown> | null;
        external_ref: string | null;
      }>(
        'SELECT id, status, error, response, rollback, external_ref FROM actions WHERE proposal_id = $1',
        [proposalId],
      );
      return { status: proposal.rows[0]?.status as string, action: action.rows[0] ?? null };
    },
    async eventsOfAction(type, actionId) {
      return (await eventsOf(rig, type)).filter((e) => e.payload.actionId === actionId);
    },
    writes: () => fake.server.requests.filter((r) => r.kind === 'mutation').length,
    async clean() {
      await rig.admin.query('DELETE FROM autonomy_levels');
      await rig.admin.query('UPDATE products SET regulated = false');
      fake.server.requests.splice(0); // cada teste conta as requisições à loja a partir do zero
    },
    async close() {
      await rig.close();
    },
  };
}
