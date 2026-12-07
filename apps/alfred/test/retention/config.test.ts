/**
 * Os parâmetros do A9 (M7; G-179): `knowledge/ops/retention.yaml` é lido e validado; arquivo inválido impede o boot (INV-011).
 */
import { readFileSync } from 'node:fs';
import { RETENTION_FLOWS } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import { shippingRatesDefinedIn } from '../../src/retention/draft-check';
import {
  loadRetentionConfig,
  parseRetentionConfig,
  RetentionConfigError,
} from '../../src/retention/config';

const TEXT = readFileSync(
  new URL('../../../../knowledge/ops/retention.yaml', import.meta.url),
  'utf8',
);

describe('retention.yaml', () => {
  it('o arquivo do dono é válido: só e-mail, em inglês, nos cinco mercados e nos quatro fluxos', () => {
    const c = loadRetentionConfig();
    expect(c.channel).toBe('email');
    expect(c.language).toBe('en');
    expect(c.markets).toEqual(['US', 'CA', 'GB', 'NZ', 'AU']);
    expect(Object.keys(c.flows).sort()).toEqual([...RETENTION_FLOWS].sort());
    for (const flow of RETENTION_FLOWS) {
      expect(c.flows[flow].wait_hours).toHaveLength(c.flows[flow].emails);
    }
  });

  it('um valor de espera por e-mail: contagem diferente é recusada', () => {
    expect(() =>
      parseRetentionConfig(TEXT.replace('wait_hours: [0, 48, 96]', 'wait_hours: [0, 48]')),
    ).toThrow(RetentionConfigError);
  });

  it('canal diferente de e-mail (SMS) é recusado: está fora de escopo', () => {
    expect(() => parseRetentionConfig(TEXT.replace('channel: email', 'channel: sms'))).toThrow(
      /channel/,
    );
  });

  it('campo desconhecido é recusado (arquivo estrito)', () => {
    expect(() => parseRetentionConfig(`${TEXT}\nextra: 1\n`)).toThrow(RetentionConfigError);
  });
});

describe('shippingRatesDefinedIn (G-237): a linha de frete do dono', () => {
  it('TODO ou vazia não vale; o texto publicado vale; o arquivo do repositório já tem a linha', () => {
    expect(shippingRatesDefinedIn('- Shipping rates: TODO (free over $X?)')).toBe(false);
    expect(shippingRatesDefinedIn('- Shipping rates:   ')).toBe(false);
    expect(shippingRatesDefinedIn('- Shipping rates: Free Shipping on orders of $9 or more')).toBe(
      true,
    );
    expect(
      shippingRatesDefinedIn(
        readFileSync(
          new URL('../../../../knowledge/ops/shipping_policy.md', import.meta.url),
          'utf8',
        ),
      ),
    ).toBe(true);
  });
});
