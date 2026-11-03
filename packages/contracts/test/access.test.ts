/**
 * Os contratos do portão Google do domínio do Jarvis (M13; ADR-056): o cofre (login Google, só leitura pela API), a lista de e-mails, os
 * eventos e o limite de validade. Nada aqui aceita segredo na resposta nem e-mail em claro no Ledger (INV-008).
 */
import { describe, expect, it } from 'vitest';
import {
  ACCESS_GATE_DENIAL_REASONS,
  ACCESS_MAX_ALLOWED_EMAILS,
  AccessEmailsRequest,
  AccessState,
  EmailHash,
  InviteRequest,
  MaskedEmail,
} from '../src/access';
import {
  API_READABLE_SLOTS,
  CredentialState,
  findCredentialSlot,
  isLimitKey,
  LIMIT_DEFINITIONS,
  validateCredentialValue,
} from '../src';
import { EVENTS } from '../src/events/catalog';

describe('login Google no cofre (ADR-056)', () => {
  const id = findCredentialSlot('google_login', 'client_id');
  const secret = findCredentialSlot('google_login', 'client_secret');

  it('só a API lê, nenhum é de escrita (INV-001) e ambos têm "testar conexão"', () => {
    for (const slot of [id, secret]) {
      expect(slot).not.toBeNull();
      expect(slot?.readers).toEqual(['api']);
      expect(slot?.write).toBe(false);
      expect(slot?.testReader).toBe('api');
      expect(slot?.envVar).not.toMatch(/_WRITE$/);
    }
    expect(API_READABLE_SLOTS).toContain('google_login.client_id');
    expect(API_READABLE_SLOTS).toContain('google_login.client_secret');
  });

  it('o client id é configuração (aparece em texto); o client secret é segredo (nunca volta à tela)', () => {
    expect(id?.secret).toBe(false);
    expect(secret?.secret).toBeUndefined();
    // Nenhuma resposta do cofre tem campo para o valor.
    expect(Object.keys(CredentialState.shape)).not.toContain('value');
  });

  it('confere o formato do client id e do client secret antes de cifrar', () => {
    const goodId = '123456789012-abc123def456ghi789.apps.googleusercontent.com';
    expect(id && validateCredentialValue(id, goodId)).toBeNull();
    for (const bad of [
      '',
      'abc',
      'x.apps.googleusercontent.com',
      `${goodId} `,
      'https://evil.example/' + goodId,
    ]) {
      expect(id && validateCredentialValue(id, bad), bad).not.toBeNull();
    }
    expect(
      secret && validateCredentialValue(secret, 'GOCSPX-aBcDeFgHiJkLmNoPqRsTuVwXyZ01'),
    ).toBeNull();
    for (const bad of ['curto', 'GOCSPX com espaco no meio xxxxx', ' GOCSPX-aBcDeFgHiJkLmNoPq']) {
      expect(secret && validateCredentialValue(secret, bad), bad).not.toBeNull();
    }
  });
});

describe('a lista de e-mails permitidos', () => {
  it('normaliza para minúsculas e tira espaços', () => {
    const parsed = AccessEmailsRequest.parse({ emails: ['  Vinycius.M.Melo@Gmail.com '] });
    expect(parsed.emails).toEqual(['vinycius.m.melo@gmail.com']);
  });

  it('recusa repetido, mais de cinco, formato ruim e campo extra', () => {
    expect(() => AccessEmailsRequest.parse({ emails: ['a@gmail.com', 'A@gmail.com'] })).toThrow();
    const six = Array.from({ length: ACCESS_MAX_ALLOWED_EMAILS + 1 }, (_, i) => `u${i}@gmail.com`);
    expect(() => AccessEmailsRequest.parse({ emails: six })).toThrow();
    expect(() => AccessEmailsRequest.parse({ emails: ['sem-arroba'] })).toThrow();
    expect(() => AccessEmailsRequest.parse({ emails: ['a@b'] })).toThrow();
    expect(() => AccessEmailsRequest.parse({ emails: [], extra: 1 })).toThrow();
  });

  it('a lista vazia é válida (é o padrão: ninguém entra)', () => {
    expect(AccessEmailsRequest.parse({ emails: [] }).emails).toEqual([]);
  });

  it('o estado da tela diz por que o portão está aberto ou fechado', () => {
    const base = {
      gate: {
        state: 'no_credentials',
        publicOrigin: 'https://jarvis.homefyshop.online',
        redirectUri: 'https://jarvis.homefyshop.online/auth/google/callback',
        sessionMinutes: 480,
        sessionMinutesSource: 'default',
      },
      allowedEmails: [],
      maxEmails: 5,
      origins: [
        {
          origin: 'https://homefy.tailc1f529.ts.net',
          rpId: 'homefy.tailc1f529.ts.net',
          kind: 'primary',
          passkeys: 1,
        },
      ],
      updatedAt: null,
    };
    expect(AccessState.parse(base).gate.state).toBe('no_credentials');
    expect(() => AccessState.parse({ ...base, gate: { ...base.gate, state: 'talvez' } })).toThrow();
  });

  it('o convite aceita só uma origem (URL) ou nada', () => {
    expect(InviteRequest.parse({}).origin).toBeUndefined();
    expect(
      InviteRequest.parse({ origin: 'https://jarvis.homefyshop.online' }).origin,
    ).toBeDefined();
    expect(() => InviteRequest.parse({ origin: 'jarvis' })).toThrow();
    expect(() => InviteRequest.parse({ origin: 'https://a.com', x: 1 })).toThrow();
  });
});

describe('eventos do portão (INV-008, INV-009)', () => {
  it('o e-mail só entra mascarado e o hash é curto', () => {
    expect(MaskedEmail.safeParse('v***@gmail.com').success).toBe(true);
    for (const bad of ['vinycius.m.melo@gmail.com', 'v***@', '***@gmail.com', 'v**@gmail.com']) {
      expect(MaskedEmail.safeParse(bad).success, bad).toBe(false);
    }
    expect(EmailHash.safeParse('0123456789abcdef').success).toBe(true);
    expect(EmailHash.safeParse('0123456789ABCDEF').success).toBe(false);
    expect(EmailHash.safeParse('0123').success).toBe(false);
  });

  it('o payload de uma negativa só aceita um motivo da lista fechada; campo extra é erro', () => {
    const payload = EVENTS['access.gate.denied'].payload;
    for (const reason of ACCESS_GATE_DENIAL_REASONS) {
      expect(
        payload.safeParse({ reason, emailMasked: null, emailHash: null }).success,
        reason,
      ).toBe(true);
    }
    expect(
      payload.safeParse({ reason: 'porque sim', emailMasked: null, emailHash: null }).success,
    ).toBe(false);
    expect(
      payload.safeParse({ reason: 'token_invalid', emailMasked: null, emailHash: null, token: 'x' })
        .success,
    ).toBe(false);
  });

  it('quem emite: o portão aprovado é do dono; a negativa é do sistema', () => {
    expect(EVENTS['access.gate.allowed'].actors).toEqual(['operator']);
    expect(EVENTS['access.gate.denied'].actors).toEqual(['system']);
    expect(EVENTS['access.allowlist_changed'].actors).toEqual(['operator']);
    for (const type of [
      'access.gate.allowed',
      'access.gate.denied',
      'access.allowlist_changed',
    ] as const) {
      expect(EVENTS[type].subjects).toEqual(['access_gate']);
    }
  });
});

describe('validade do login Google', () => {
  it('é um limite do dono, em minutos, com teto curto', () => {
    expect(isLimitKey('access.gate_session_minutes')).toBe(true);
    const def = LIMIT_DEFINITIONS['access.gate_session_minutes'];
    expect(def.unit).toBe('minutos');
    expect(def.min).toBeGreaterThanOrEqual(15);
    expect(def.max).toBeLessThanOrEqual(1440);
    expect(def.integer).toBe(true);
  });
});
