/**
 * O contrato do A9 (M7; T-720; G-179): só e-mail, só inglês, quatro fluxos, três linhas em português para o dono. O resto é do validador de domínio.
 */
import { describe, expect, it } from 'vitest';
import { AGENT_OUTPUTS, RETENTION_FLOWS, RetentionDraft } from '../src/agents';
import { RetentionDraftView, RetentionDraftRequest } from '../src/retention';

const email = {
  position: 1,
  name: 'Welcome 1',
  wait_hours: 0,
  send_condition: 'Has not ordered',
  subject: 'Welcome',
  preview: 'Hello',
  body_blocks: [
    { type: 'hero', content: 'Welcome' },
    { type: 'text', content: 'Hi there' },
    { type: 'footer', content: '{% unsubscribe %}' },
  ],
  cta: { label: 'Visit', url_placeholder: '{{ shop_url }}' },
  plain_text: 'Hi',
};
const draft = {
  channel: 'email',
  flow: 'welcome_early_access',
  flow_name: 'Homefy | Welcome (EN)',
  trigger: 'Subscribed',
  markets: ['US', 'GB'],
  language: 'en',
  exclusions: [],
  emails: [email],
  offer_id: null,
  assumptions: [],
  owner_note: ['a', 'b', 'c'],
};

describe('RetentionDraft', () => {
  it('aceita um rascunho de e-mail em inglês', () => {
    expect(RetentionDraft.safeParse(draft).success).toBe(true);
  });

  it('não existe SMS: o canal só pode ser e-mail e não há campo de texto de SMS', () => {
    expect(RetentionDraft.safeParse({ ...draft, channel: 'sms' }).success).toBe(false);
    expect(RetentionDraft.safeParse({ ...draft, sms_text: 'Hi' }).success).toBe(false);
  });

  it('só inglês e só os mercados do dono', () => {
    expect(RetentionDraft.safeParse({ ...draft, language: 'pt' }).success).toBe(false);
    expect(RetentionDraft.safeParse({ ...draft, markets: ['BR'] }).success).toBe(false);
  });

  it('a nota ao dono tem exatamente três linhas', () => {
    expect(RetentionDraft.safeParse({ ...draft, owner_note: ['a', 'b'] }).success).toBe(false);
  });

  it('o A9 está no registro de saídas, sem artefato (é da loja, G-179) e sem ramificar', () => {
    expect(AGENT_OUTPUTS.A9).toMatchObject({ artifact: null, labels: [], labelField: null });
    expect(RETENTION_FLOWS).toHaveLength(5); // os quatro fluxos e a campanha (ADR-071)
  });
});

describe('a vista da tela', () => {
  it('pede um fluxo conhecido e nada mais', () => {
    expect(RetentionDraftRequest.safeParse({ flow: 'winback' }).success).toBe(true);
    expect(RetentionDraftRequest.safeParse({ flow: 'winback', x: 1 }).success).toBe(false);
  });

  it('a campanha exige o tema do dono; os fluxos o recusam (ADR-071)', () => {
    expect(RetentionDraftRequest.safeParse({ flow: 'campaign' }).success).toBe(false);
    expect(RetentionDraftRequest.safeParse({ flow: 'campaign', brief: 'Kitchen' }).success).toBe(
      true,
    );
    expect(RetentionDraftRequest.safeParse({ flow: 'campaign', brief: 'ab' }).success).toBe(false);
    expect(RetentionDraftRequest.safeParse({ flow: 'winback', brief: 'Kitchen' }).success).toBe(
      false,
    );
  });

  it('a vista carrega o e-mail inteiro e quando foi colado', () => {
    const view = {
      id: '0197a5c0-0000-7000-8000-0000000000b1',
      flow: 'winback',
      version: 2,
      createdAt: '2026-10-23T12:00:00.000Z',
      flowName: 'Homefy | Winback (EN)',
      trigger: 't',
      markets: ['US'],
      exclusions: [],
      emails: [email],
      offerId: null,
      assumptions: [],
      ownerNote: ['a', 'b', 'c'],
      pastedAt: null,
      brief: null,
      klaviyo: null,
    };
    expect(RetentionDraftView.safeParse(view).success).toBe(true);
  });
});
