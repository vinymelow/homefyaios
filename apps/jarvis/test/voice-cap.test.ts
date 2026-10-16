/**
 * Teto diário de minutos de voz, no campo do Jarvis (ADR-040; G-94; INV-011, INV-026): o campo recusa o que o servidor recusaria,
 * antes de ir à rede. A decisão final de faixa é do servidor (`PUT /api/limits/:key`); aqui só se poupa a ida e volta.
 */
import { LIMIT_DEFINITIONS } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { parseCapMinutes, VOICE_CAP_KEY, VOICE_CAP_MAX_MINUTES } from '@/lib/voice/cap';

describe('parseCapMinutes', () => {
  it.each([
    ['30', 30],
    ['  45  ', 45],
    ['0', 0],
    ['007', 7],
    ['600', 600],
  ])('"%s" vira %i', (raw, minutes) => {
    expect(parseCapMinutes(raw)).toBe(minutes);
  });

  it.each([
    [''],
    ['   '],
    ['601'],
    ['1000'],
    ['-5'],
    ['2.5'],
    ['2,5'],
    ['30 min'],
    ['abc'],
    ['１２'], // dígitos de largura total não são dígitos aqui
    ['1e2'],
    ['+10'],
  ])('"%s" é recusado', (raw) => {
    expect(parseCapMinutes(raw)).toBeNull();
  });

  it('a chave e a faixa são as do contrato (o campo não inventa um limite próprio)', () => {
    const definition = LIMIT_DEFINITIONS[VOICE_CAP_KEY];
    expect(definition.integer).toBe(true);
    expect(definition.min).toBe(0);
    expect(definition.max).toBe(VOICE_CAP_MAX_MINUTES);
  });
});
