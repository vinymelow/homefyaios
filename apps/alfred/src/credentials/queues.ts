/**
 * A fila do "testar conexão" do cofre (M7, T-707; ADR-045 ponto 8). Quem enfileira: o `alfred-api`; quem consome: o processo dono da
 * credencial (o único que a decifra, INV-001), uma fila por processo. SEM TENTATIVA AUTOMÁTICA: o dono pede outra vez se quiser, e um teste
 * que falha não vira laço contra a conta (INV-011). Política `short`: no máximo um pedido esperando por campo.
 */
import type { CredentialReader } from '@homefy/contracts';
import { CREDENTIAL_READERS } from '@homefy/contracts';
import { z } from 'zod';
import type { QueueSpec } from '@homefy/db';

export const credentialTestQueue = (reader: CredentialReader): string =>
  `credential.test.${reader}`;

export const CREDENTIAL_QUEUE_SPECS: readonly QueueSpec[] = CREDENTIAL_READERS.map((reader) => ({
  name: credentialTestQueue(reader),
  policy: 'short',
  retryLimit: 0,
  expireInSeconds: 120,
}));

export const CredentialTestJob = z.strictObject({
  service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  requestId: z.uuid(),
});
export type CredentialTestJob = z.infer<typeof CredentialTestJob>;
