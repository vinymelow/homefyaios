/** A operação pela interface (M11; ADR-051; T-1113 a T-1115): versões, pedido de atualização, saúde e convite. */
import { describe, expect, it } from 'vitest';
import { EVENTS } from '../src';
import {
  AccessInvite,
  compareReleaseVersions,
  ReleaseVersion,
  SYSTEM_UPDATE_FINAL,
  SYSTEM_UPDATE_STATUSES,
  SystemStatus,
  SystemUpdateRequest,
  SystemUpdateView,
} from '../src/system';

describe('versão de publicação (AAAA.MM.DD.N)', () => {
  it('aceita só a forma do CI, nada de latest, commit ou caminho', () => {
    expect(ReleaseVersion.safeParse('2026.10.29.57').success).toBe(true);
    for (const bad of [
      'latest',
      'stable',
      '0123456789abcdef0123456789abcdef01234567',
      '2026.10.29',
      '2026.10.29.57;rm',
      '../2026.10.29.1',
      ' 2026.10.29.1',
    ]) {
      expect(ReleaseVersion.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('compara pelos números, não pelo texto', () => {
    expect(compareReleaseVersions('2026.10.29.9', '2026.10.29.10')).toBeLessThan(0);
    expect(compareReleaseVersions('2026.11.01.1', '2026.10.31.99')).toBeGreaterThan(0);
    expect(compareReleaseVersions('2026.10.29.57', '2026.10.29.57')).toBe(0);
  });
});

describe('pedido de atualização', () => {
  it('só leva a versão; campo a mais é erro', () => {
    expect(SystemUpdateRequest.safeParse({ targetVersion: '2026.10.29.57' }).success).toBe(true);
    expect(
      SystemUpdateRequest.safeParse({ targetVersion: '2026.10.29.57', image: 'x' }).success,
    ).toBe(false);
  });

  it('os estados finais são os que não andam mais', () => {
    expect(SYSTEM_UPDATE_FINAL).toEqual(['updated', 'rolled_back', 'failed', 'expired']);
    for (const s of SYSTEM_UPDATE_FINAL) expect(SYSTEM_UPDATE_STATUSES).toContain(s);
  });

  it('a vista do pedido aceita a versão local de partida', () => {
    const view = SystemUpdateView.parse({
      id: '0197a5c0-0000-7000-8000-0000000000d1',
      fromVersion: 'local',
      targetVersion: '2026.10.29.57',
      status: 'running',
      phase: 'pull',
      message: null,
      backupRef: '20261029T120000Z-local.dump',
      requestedAt: '2026-10-29T12:00:00Z',
      startedAt: '2026-10-29T12:00:02Z',
      finishedAt: null,
    });
    expect(view.phase).toBe('pull');
  });
});

describe('INV-008: nada de segredo na tela Ajustes nem nos eventos de sistema', () => {
  const forbidden = ['token', 'password', 'secret', 'apiKey', 'value', 'code'];
  it('o estado do sistema não tem campo para segredo', () => {
    for (const key of Object.keys(SystemStatus.shape)) expect(forbidden).not.toContain(key);
  });

  it('os eventos de sistema e de acesso não levam o segredo do convite', () => {
    for (const type of [
      'system.update_requested',
      'system.updated',
      'system.update_rolled_back',
      'auth.invite_issued',
      'auth.passkey_registered',
    ] as const) {
      const shape = (EVENTS[type].payload as unknown as { shape: Record<string, unknown> }).shape;
      for (const key of Object.keys(shape)) expect(forbidden, `${type}.${key}`).not.toContain(key);
    }
  });

  it('o convite é um link (o segredo vai no fragmento) com prazo', () => {
    expect(
      AccessInvite.safeParse({
        url: 'https://hq.example.ts.net/convite#ABCDE-FGHJK-MNPQR-STVWX-YZ012-34567',
        expiresAt: '2026-10-30T12:00:00Z',
      }).success,
    ).toBe(true);
  });
});
