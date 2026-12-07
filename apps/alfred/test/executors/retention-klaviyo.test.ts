/**
 * O rascunho do A9 no Klaviyo com Postgres de verdade (T-730; ADR-071; POL-KLAVIYO-001). Prova:
 *   - nada é criado sem a aprovação do dono (INV-002);
 *   - aprovado, a campanha vira UM template (HTML do código, com a marca e o descadastro) e UMA campanha em rascunho com o público de
 *     `retention.yaml` (X02 excluído); a linha em `retention_klaviyo_drafts`, o `retention.klaviyo.drafted` e o `rollback_ref` (INV-003);
 *   - um fluxo vira só templates (um por e-mail), sem campanha;
 *   - repetir não cria de novo; o escritor não tem como agendar nem enviar;
 *   - o Klaviyo recusou: a ação termina `failed` com a frase para o dono, e o que já foi criado fica registrado.
 */
import type { RetentionDraft } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createFakeKlaviyoDraftWriter,
  KlaviyoWriteError,
  type KlaviyoDraftWriter,
} from '../../src/connectors/klaviyo/drafts';
import { RetentionKlaviyoExecutor } from '../../src/executors/retention-klaviyo';
import { loadRetentionConfig } from '../../src/retention/config';
import { captureLogger } from '../helpers';

let db: TestDatabase;
beforeEach(async () => {
  db = await createTestDatabase();
});
afterEach(async () => {
  await db.close();
});

const log = captureLogger();
const config = loadRetentionConfig();

const FOOTER = "You're receiving this.\n{% unsubscribe %}\n{{ organization.full_address }}";
const email = (position: number): RetentionDraft['emails'][number] => ({
  position,
  name: `Email ${position}`,
  wait_hours: 0,
  send_condition: 'Can receive marketing',
  subject: `Your kitchen, finally organized ${position}`,
  preview: 'Stackable boxes that fit the door shelf.',
  body_blocks: [
    { type: 'hero', content: 'Make clutter disappear' },
    {
      type: 'text',
      content: 'Hi {{ first_name|default:"there" }},\n\nA <b>tidy</b> drawer & more.',
    },
    { type: 'button', content: 'Shop storage' },
    { type: 'footer', content: FOOTER },
  ],
  cta: { label: 'Shop storage', url_placeholder: '{{ shop_url }}' },
  plain_text: `Hi there.\n\n${FOOTER}`,
});

async function seed(flow: RetentionDraft['flow'], emails: number): Promise<string> {
  const draft: RetentionDraft = {
    channel: 'email',
    flow,
    flow_name: `Homefy | ${flow} (EN)`,
    trigger: 'Trigger',
    markets: ['US'],
    language: 'en',
    exclusions: [],
    emails: Array.from({ length: emails }, (_, i) => email(i + 1)),
    offer_id: null,
    assumptions: [],
    owner_note: ['a', 'b', 'c'],
  };
  const id = uuidv7();
  await db.pool('agents_rw').query(
    `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, content, content_hash, brief)
     VALUES ($1, $2, 1, $3, $4, $5::jsonb, 'h', $6)`,
    [
      id,
      flow,
      uuidv7(),
      draft.flow_name,
      JSON.stringify(draft),
      flow === 'campaign' ? 'Kitchen' : null,
    ],
  );
  return id;
}

/** A proposta como a API a abre (origem `operator`). */
async function propose(draftId: string, flow: string, emails: number): Promise<string> {
  const id = uuidv7();
  await db.pool('api_rw').query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'retention.klaviyo_draft', $2::jsonb, $3::jsonb, 'r', 'low', 0, now() + interval '7 days')`,
    [
      id,
      JSON.stringify({ type: 'retention_draft', draftId }),
      JSON.stringify({ flow, version: 1, emails }),
    ],
  );
  return id;
}

async function approve(proposalId: string): Promise<void> {
  const client = await db.admin.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL session_replication_role = 'replica'`);
    await client.query(`UPDATE proposals SET status = 'approved' WHERE id = $1`, [proposalId]);
    await client.query(
      `INSERT INTO approvals (id, proposal_id, expires_at, decision, decided_at, decided_via)
       VALUES ($1, $2, now() + interval '7 days', 'approve', now(), 'jarvis')`,
      [uuidv7(), proposalId],
    );
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

const executorWith = (writer: KlaviyoDraftWriter): RetentionKlaviyoExecutor =>
  new RetentionKlaviyoExecutor({
    pool: db.pool('executor_rw'),
    writer,
    config,
    storeTimeZone: 'America/Denver',
    logger: log,
  });

const events = (type: string) =>
  db.admin
    .query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM events WHERE type = $1 ORDER BY seq`,
      [type],
    )
    .then((r) => r.rows);

describe('retention.klaviyo_draft (X3)', () => {
  it('campanha: sem aprovação nada; aprovada, 1 template + 1 campanha em rascunho com o público do arquivo; repetir não duplica', async () => {
    const draftId = await seed('campaign', 1);
    const proposalId = await propose(draftId, 'campaign', 1);
    const writer = createFakeKlaviyoDraftWriter();
    const executor = executorWith(writer);

    expect(await executor.run(proposalId, null)).toEqual({ outcome: 'not_approved' });
    expect(writer.templates).toHaveLength(0);

    await approve(proposalId);
    expect(await executor.run(proposalId, null)).toEqual({ outcome: 'drafted_fake' });

    expect(writer.templates).toHaveLength(1);
    const html = writer.templates[0]!.html;
    expect(writer.templates[0]!.name).toMatch(/^\[RASCUNHO Alfred\] \d{2}\/\d{2}\/\d{2} Homefy/);
    // O HTML é do código: marca, botão verde com texto escuro, o descadastro, e o texto do modelo escapado.
    expect(html).toContain('#1E2D7D');
    expect(html).toContain('background:#66BF01');
    expect(html).toContain("{% unsubscribe 'Unsubscribe' %}");
    expect(html).toContain('{{ organization.full_address }}');
    expect(html).toContain('{{ first_name|default:"there" }}');
    expect(html).toContain('A &lt;b&gt;tidy&lt;/b&gt; drawer &amp; more.');
    expect(html).not.toContain('<b>tidy</b>');
    expect(html).toContain('href="{{ shop_url }}"');
    expect(html.endsWith('</html>')).toBe(true);

    expect(writer.campaigns).toHaveLength(1);
    expect(writer.campaigns[0]).toMatchObject({
      templateId: 'FAKET1',
      subject: 'Your kitchen, finally organized 1',
      fromEmail: 'hello@send.homefyshop.online',
      replyToEmail: 'send@homefyshop.online',
      audience: { included: ['R2U8Rx'] },
    });
    expect(writer.campaigns[0]!.audience.excluded).toContain('UHNUk4'); // X02, a base antiga, nunca recebe

    const { rows } = await db.admin.query(
      `SELECT mode, template_ids, campaign_id, rollback_ref FROM retention_klaviyo_drafts WHERE draft_id = $1`,
      [draftId],
    );
    expect(rows[0]).toEqual({
      mode: 'fake',
      template_ids: ['FAKET1'],
      campaign_id: 'FAKEC1',
      rollback_ref: 'fake:klaviyo:campaign:FAKEC1;template:FAKET1',
    });
    const drafted = await events('retention.klaviyo.drafted');
    expect(drafted).toHaveLength(1);
    expect(drafted[0]!.payload).toMatchObject({ draftId, proposalId, campaignId: 'FAKEC1' });
    const action = await db.admin.query<{ status: string; response: Record<string, unknown> }>(
      `SELECT status, response FROM actions WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(action.rows[0]).toMatchObject({
      status: 'succeeded',
      response: { scheduled: false, sent: false },
    });

    expect(await executor.run(proposalId, null)).toEqual({ outcome: 'already_succeeded' });
    // Outra proposta para o mesmo rascunho não cria de novo.
    const second = await propose(draftId, 'campaign', 1);
    await approve(second);
    expect(await executor.run(second, null)).toEqual({ outcome: 'already_drafted' });
    expect(writer.templates).toHaveLength(1);
    expect(writer.campaigns).toHaveLength(1);
  });

  it('fluxo: um template por e-mail e nenhuma campanha', async () => {
    const draftId = await seed('winback', 2);
    const proposalId = await propose(draftId, 'winback', 2);
    await approve(proposalId);
    const writer = createFakeKlaviyoDraftWriter();
    expect(await executorWith(writer).run(proposalId, null)).toEqual({ outcome: 'drafted_fake' });
    expect(writer.templates.map((t) => t.name.split(' · ')[1])).toEqual(['Email 1', 'Email 2']);
    expect(writer.campaigns).toHaveLength(0);
  });

  it('o escritor não tem como agendar, enviar nem apagar', () => {
    const writer = createFakeKlaviyoDraftWriter() as unknown as Record<string, unknown>;
    for (const forbidden of ['send', 'schedule', 'sendCampaign', 'scheduleCampaign', 'delete']) {
      expect(writer[forbidden]).toBeUndefined();
    }
  });

  it('o Klaviyo recusou a campanha: a ação falha com a frase para o dono e o template já criado fica registrado', async () => {
    const draftId = await seed('campaign', 1);
    const proposalId = await propose(draftId, 'campaign', 1);
    await approve(proposalId);
    const fake = createFakeKlaviyoDraftWriter();
    const writer: KlaviyoDraftWriter = {
      mode: 'real',
      createTemplate: (input) => fake.createTemplate(input),
      createCampaignDraft: () => Promise.reject(new KlaviyoWriteError('rejected', 400)),
    };
    expect(await executorWith(writer).run(proposalId, null)).toEqual({ outcome: 'failed' });
    const { rows } = await db.admin.query<{
      status: string;
      error: string;
      response: { created: { templateIds: string[] } };
    }>(`SELECT status, error, response FROM actions WHERE proposal_id = $1`, [proposalId]);
    expect(rows[0]?.status).toBe('failed');
    expect(rows[0]?.error).toBe('O Klaviyo recusou o rascunho (400). Nada foi enviado.');
    expect(rows[0]?.response.created.templateIds).toEqual(['FAKET1']);
    expect(await events('retention.klaviyo.drafted')).toEqual([]);
    const proposal = await db.admin.query<{ status: string }>(
      `SELECT status FROM proposals WHERE id = $1`,
      [proposalId],
    );
    expect(proposal.rows[0]?.status).toBe('failed');
  });
});
