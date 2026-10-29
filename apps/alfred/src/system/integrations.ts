/**
 * O estado das integrações de um processo (M11; ADR-053 ponto 3; T-1118). Sem a credencial ou a configuração de uma plataforma o processo SOBE e
 * a integração fica DESLIGADA (INV-011): o carregador de configuração anota aqui o que ligou, o que não ligou e o que falta (os campos de
 * Conexões, `serviço.campo`), e o processo grava a lista em `process_integrations` pela função que só aceita o papel dele. A tela Saúde e o
 * `/readyz` da API mostram.
 *
 * As frases são do Alfred: nunca o que a plataforma respondeu (INV-004) e nunca um valor (INV-008).
 */
import { CREDENTIAL_SLOTS } from '@homefy/contracts';
import type { IntegrationId, IntegrationStatus } from '@homefy/contracts/system';
import type { Queryable } from '@homefy/db';

export type IntegrationReport = IntegrationStatus;

const clip = (text: string): string => (text.length <= 200 ? text : `${text.slice(0, 199)}…`);

/** O campo de Conexões de uma variável de ambiente (`SHOPIFY_TOKEN_READ` → `shopify.token_read`); `null` fora do catálogo. */
export function slotOfEnv(envVar: string): string | null {
  const slot = CREDENTIAL_SLOTS.find((s) => s.envVar === envVar);
  return slot === undefined ? null : `${slot.service}.${slot.field}`;
}

/** As variáveis que faltam, como campos de Conexões (as que não são do catálogo ficam de fora). */
export function missingSlots(
  get: (name: string) => string | undefined,
  envVars: readonly string[],
): string[] {
  return envVars
    .filter((name) => get(name) === undefined)
    .map(slotOfEnv)
    .filter((slot): slot is string => slot !== null);
}

/** O coletor que o carregador de configuração preenche. A última anotação de uma integração vale. */
export class Integrations {
  readonly #items = new Map<IntegrationId, IntegrationReport>();

  on(integration: IntegrationId, options: { simulated: boolean; detail?: string }): void {
    this.#items.set(integration, {
      integration,
      state: 'on',
      simulated: options.simulated,
      missing: [],
      detail: options.detail === undefined ? null : clip(options.detail),
    });
  }

  off(integration: IntegrationId, options: { missing?: readonly string[]; detail?: string }): void {
    const missing = [...new Set(options.missing ?? [])].slice(0, 12);
    this.#items.set(integration, {
      integration,
      state: 'off',
      simulated: false,
      missing,
      detail:
        options.detail !== undefined
          ? clip(options.detail)
          : missing.length > 0
            ? 'Falta conectar em Conexões.'
            : null,
    });
  }

  get(integration: IntegrationId): IntegrationReport | undefined {
    return this.#items.get(integration);
  }

  list(): IntegrationReport[] {
    return [...this.#items.values()];
  }
}

/** A frase de log de partida: "ligada", "falsa" ou "desligada (falta …)". */
export function describeIntegrations(items: readonly IntegrationReport[]): Record<string, string> {
  return Object.fromEntries(
    items.map((item) => [
      item.integration,
      item.state === 'on'
        ? item.simulated
          ? 'falsa'
          : 'ligada'
        : `desligada${item.missing.length > 0 ? ` (falta ${item.missing.join(', ')})` : item.detail ? ` (${item.detail})` : ''}`,
    ]),
  );
}

/** Grava o estado das integrações deste processo. O banco tira o processo do papel da conexão (ninguém escreve pelo outro). */
export async function reportIntegrations(
  db: Queryable,
  input: { startedAt: Date; reloads: number; items: readonly IntegrationReport[] },
): Promise<void> {
  await db.query('SELECT report_process_integrations($1, $2, $3)', [
    input.startedAt,
    input.reloads,
    JSON.stringify(input.items),
  ]);
}

/** A frase do "testar conexão" quando a integração está desligada: o que falta, pelo nome que o dono lê em Conexões. */
export function offMessage(item: IntegrationReport | undefined): string | null {
  if (item === undefined || item.state === 'on') return null;
  if (item.missing.length > 0) {
    const labels = item.missing.map((id) => {
      const [service, field] = id.split('.');
      return CREDENTIAL_SLOTS.find((s) => s.service === service && s.field === field)?.label ?? id;
    });
    return `Falta em Conexões: ${labels.join('; ')}.`.slice(0, 200);
  }
  return item.detail ?? 'A integração está desligada.';
}
