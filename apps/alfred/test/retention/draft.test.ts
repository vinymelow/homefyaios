/**
 * O rascunho do A9, de verdade (M7, T-721/T-722; AGENTS-MANUAL §14; G-179): `AgentRuntime.runRetentionDraft` roda UMA tarefa sem produto, sem passo e sem
 * artefato; o rascunho vai para `retention_drafts` e o evento para o Ledger; o mesmo pedido não escreve duas versões; pedir de novo gera a versão seguinte.
 * O validador recusa o que a política do dono não sustenta. Postgres real; o modelo é o dos roteiros.
 *   INV-001  o A9 só propõe: nada é criado no Klaviyo;  INV-005  saída validada;  INV-009  tarefa e rascunho no Ledger;
 *   INV-011  sem oferta ativa não há desconto, urgência nem prazo.
 */
import { RETENTION_FLOWS, RetentionDraft } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { a9 } from '../../src/agents/fake/a9';
import { pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

const draftOf = async (requestId: string) =>
  (
    await rig.admin.query<{
      id: string;
      flow: string;
      version: number;
      offer_id: string | null;
      content: RetentionDraft;
      produced_by_task: string;
    }>(
      `SELECT id, flow, version, offer_id, content, produced_by_task FROM retention_drafts WHERE request_id = $1`,
      [requestId],
    )
  ).rows[0];

describe('runRetentionDraft', () => {
  it('campanha sem o tema do dono não roda (nada gasta modelo)', async () => {
    const result = await p
      .makeRuntime()
      .runRetentionDraft({ flow: 'campaign', requestId: uuidv7() });
    expect(result).toEqual({ kind: 'skipped', reason: 'disabled' });
  });

  it.each(RETENTION_FLOWS)(
    '%s: o roteiro escreve um fluxo que passa pelo validador e vai para o banco e o Ledger',
    async (flow) => {
      const requestId = uuidv7();
      // A campanha leva o tema do dono (ADR-071); os fluxos, não.
      const result = await p
        .makeRuntime()
        .runRetentionDraft(
          flow === 'campaign' ? { flow, requestId, brief: 'Kitchen storage' } : { flow, requestId },
        );
      expect(result).toMatchObject({ kind: 'finished', status: 'succeeded', artifactId: null });

      const row = await draftOf(requestId);
      expect(row).toBeDefined();
      const parsed = RetentionDraft.parse(row?.content);
      expect(parsed.flow).toBe(flow);
      expect(parsed.channel).toBe('email');
      expect(parsed.language).toBe('en');
      expect(parsed.owner_note).toHaveLength(3);
      // Sem oferta ativa em offers/active.yaml (tudo é EXEMPLO ou TODO), nenhum rascunho usa oferta (INV-011).
      expect(row?.offer_id).toBeNull();

      const { rows: tasks } = await rig.admin.query<{
        product_id: string | null;
        step_id: string | null;
        status: string;
      }>(`SELECT product_id, step_id, status FROM agent_tasks WHERE id = $1`, [
        row?.produced_by_task,
      ]);
      expect(tasks[0]).toMatchObject({ product_id: null, step_id: null, status: 'succeeded' });

      const { rows: events } = await rig.admin.query<{
        actor: string;
        subject_type: string;
        payload: Record<string, unknown>;
      }>(
        `SELECT actor, subject_type, payload FROM events WHERE type = 'retention.draft.created' AND subject_id = $1`,
        [row?.id],
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actor: 'agent:A9', subject_type: 'retention_draft' });
      expect(events[0]?.payload).toMatchObject({
        flow,
        version: row?.version,
        emails: parsed.emails.length,
        offerId: null,
      });
    },
  );

  it('o mesmo pedido não roda de novo; um pedido novo escreve a versão seguinte', async () => {
    const runtime = p.makeRuntime();
    const first = uuidv7();
    const flow = 'winback' as const;
    const v0 = Number(
      (
        await rig.admin.query<{ n: string }>(
          `SELECT COALESCE(MAX(version), 0)::text AS n FROM retention_drafts WHERE flow = $1`,
          [flow],
        )
      ).rows[0]?.n,
    );
    expect((await runtime.runRetentionDraft({ flow, requestId: first })).kind).toBe('finished');
    expect(await runtime.runRetentionDraft({ flow, requestId: first })).toEqual({
      kind: 'skipped',
      reason: 'already_finished',
    });
    const second = uuidv7();
    expect((await runtime.runRetentionDraft({ flow, requestId: second })).kind).toBe('finished');
    expect((await draftOf(first))?.version).toBe(v0 + 1);
    expect((await draftOf(second))?.version).toBe(v0 + 2);
  });

  it('o rascunho gravado não se edita nem se apaga (INV-009)', async () => {
    const requestId = uuidv7();
    await p.makeRuntime().runRetentionDraft({ flow: 'winback', requestId });
    await expect(
      rig.admin.query(`UPDATE retention_drafts SET flow_name = 'x' WHERE request_id = $1`, [
        requestId,
      ]),
    ).rejects.toThrow();
    await expect(
      rig.admin.query(`DELETE FROM retention_drafts WHERE request_id = $1`, [requestId]),
    ).rejects.toThrow();
  });

  const lying = (patch: (d: RetentionDraft) => void): FakeAgentRunner =>
    new FakeAgentRunner({
      scripts: {
        A9: async (ctx) => {
          const draft = (await a9(ctx)) as RetentionDraft;
          patch(draft);
          return draft;
        },
      },
    });

  it.each([
    [
      'uma promessa de entrega',
      (d: RetentionDraft) =>
        void (d.emails[0]!.body_blocks[1]!.content += '\n\nYour order arrives in 5 days.'),
      'C4',
    ],
    [
      'um desconto que não existe',
      (d: RetentionDraft) => void (d.emails[0]!.subject = '15% off for you'),
      'C3',
    ],
    [
      'urgência sem oferta',
      (d: RetentionDraft) => void (d.emails[0]!.preview = 'Hurry, last chance to order'),
      'C3-time',
    ],
    [
      'a palavra garantia sem garantia ativa',
      (d: RetentionDraft) =>
        void (d.emails[0]!.body_blocks[1]!.content += '\n\nBacked by our money-back guarantee.'),
      'garantia',
    ],
    [
      'frete grátis sem a condição da loja ($9 ou mais)',
      (d: RetentionDraft) =>
        void (d.emails[0]!.body_blocks[1]!.content += '\n\nEnjoy free shipping on every order.'),
      '$9 ou mais',
    ],
    [
      'uma variável do Klaviyo fora da lista',
      (d: RetentionDraft) =>
        void (d.emails[0]!.body_blocks[1]!.content += '\n\nYour city: {{ person.city }}'),
      'person.city',
    ],
    [
      'uma oferta que não está ativa',
      (d: RetentionDraft) => void (d.offer_id = 'OFF-HALLOWEEN-2026'),
      'não está ativa',
    ],
    [
      'o rodapé sem o descadastro',
      (d: RetentionDraft) =>
        void (d.emails[0]!.body_blocks = d.emails[0]!.body_blocks.map((b) =>
          b.type === 'footer' ? { ...b, content: 'Homefy' } : b,
        )),
      'rodapé',
    ],
    ['um e-mail a menos', (d: RetentionDraft) => void d.emails.pop(), 'tem 3 e-mails'],
    [
      'HTML cru no bloco',
      (d: RetentionDraft) => void (d.emails[0]!.body_blocks[1]!.content += '\n<script>x</script>'),
      'HTML cru',
    ],
  ])('recusa %s e não grava nada', async (_name, patch, why) => {
    const requestId = uuidv7();
    const result = await p
      .makeRuntime(lying(patch))
      .runRetentionDraft({ flow: 'welcome_early_access', requestId });
    expect(result).toMatchObject({ kind: 'finished', status: 'invalid_output' });
    expect(await draftOf(requestId)).toBeUndefined();
    // Recusado pela razão certa, não por acaso: o texto do erro cita o que estava errado.
    const { rows } = await rig.admin.query<{ error: string }>(
      `SELECT error FROM agent_tasks WHERE agent = 'A9' AND input->'job'->>'requestId' = $1`,
      [requestId],
    );
    expect(rows[0]?.error).toContain(why);
  });

  it('o contrato não tem SMS: um rascunho com canal sms nem é válido', () => {
    expect(RetentionDraft.safeParse({ channel: 'sms' }).success).toBe(false);
  });
});
