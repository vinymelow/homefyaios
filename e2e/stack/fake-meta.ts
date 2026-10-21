/**
 * A Meta FALSA (ADR-047 ponto 3) vista pelo teste: semeia contas, entidades e métricas como se o dono as tivesse criado à mão, injeta
 * defeitos, muda o esquema de uma ferramenta e confere o que a plataforma VIU (a verdade independente do que o Alfred diz ter feito).
 * Fala direto com ela, sem passar pela Alfred.
 */
import { FAKE_META_URL } from './env';

export interface FakeMetaEntity {
  id: string;
  accountId: string;
  level: 'campaign' | 'adset' | 'ad';
  parentId: string | null;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  dailyBudget: string | null;
  clientRef?: string | null;
}

export interface FakeMetaState {
  accounts: { id: string; currency: string; timezone: string; status: string }[];
  entities: FakeMetaEntity[];
  calls: { tool: string; args: Record<string, unknown>; token: 'read' | 'write' }[];
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${FAKE_META_URL}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`a Meta falsa respondeu ${response.status} em ${path}`);
  return (await response.json()) as T;
}

export const metaState = (): Promise<FakeMetaState> => call('GET', '/__fake/state');

export const seedMetaEntity = (entity: Omit<FakeMetaEntity, 'clientRef'>): Promise<unknown> =>
  call('POST', '/__fake/entities', entity);

export const seedMetaMetric = (input: {
  entityId: string;
  date: string;
  spend: string;
  impressions: number;
  clicks: number;
  addToCart: number;
  checkout: number;
  purchases: number;
  purchaseValue: string;
  frequency: string;
}): Promise<unknown> => call('POST', '/__fake/metrics', input);

export const addMetaAccount = (account: {
  id: string;
  name: string;
  currency: string;
  timezone: string;
  status: 'ACTIVE' | 'DISABLED';
  spend_cap: string | null;
}): Promise<unknown> => call('POST', '/__fake/accounts', account);

export const injectMetaFault = (
  kind: 'http' | 'network' | 'bad_body' | 'tool_error',
  times = 1,
  status?: number,
  tool?: string,
): Promise<unknown> =>
  call('POST', '/__fake/faults', {
    kind,
    times,
    ...(status ? { status } : {}),
    ...(tool ? { tool } : {}),
  });

/** A Meta passa a listar outro esquema para a ferramenta (`null` = a ferramenta some): simula o contrato mudando. */
export const driftMetaTool = (
  tool: string,
  schema: Record<string, unknown> | null,
): Promise<unknown> => call('POST', '/__fake/drift', { tool, schema });

/** A Meta passa a devolver como ATIVO o que acabou de criar (o defeito que o escritor tem de recusar, INV-006). */
export const metaCreateActive = (on = true): Promise<unknown> =>
  call('POST', '/__fake/create-active', { on });

export const resetMeta = (): Promise<unknown> => call('POST', '/__fake/reset');
