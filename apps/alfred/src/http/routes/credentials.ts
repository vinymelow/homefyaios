/**
 * `GET /api/credentials`, `PUT /api/credentials/:service/:field`, `POST …/revoke` e `POST …/test` (IMPLEMENTATION.md §10.11 e
 * §11.2; ADR-045; INV-001, INV-008, INV-015). O dono conecta, gira e revoga as credenciais pelo Painel.
 *
 *  - O segredo VAI da tela para esta rota e NUNCA volta: nenhuma resposta, evento ou linha de log o repete (INV-008). O corpo da
 *    gravação não passa pela chave de idempotência (que guardaria uma impressão dele) e o erro de validação não ecoa o que veio.
 *  - Gravar e revogar exigem a passkey recente (INV-015), conferida ANTES de olhar o corpo ou o catálogo: quem não a tem não descobre
 *    quais campos existem.
 *  - A API só CIFRA (com a chave pública do processo leitor) e grava; quem decifra é o processo dono (INV-001).
 *  - Conectar uma conta não liga nada: cada integração continua atrás do seu portão, do modo dos conectores e dos tetos (ADR-045 ponto 6).
 */
import {
  CredentialRevokeResponse,
  CredentialSetRequest,
  CredentialSetResponse,
  CredentialSlotParams,
  CredentialTestResponse,
  CredentialsResponse,
  findCredentialSlot,
  validateCredentialValue,
} from '@homefy/contracts';
import { ConflictError, NotFoundError, ValidationError } from '@homefy/core';
import type { FastifyInstance } from 'fastify';
import { CredentialTestJob, credentialTestQueue } from '../../credentials/queues';
import type { JobQueue } from '../../lib/queue';
import { uuidv7 } from '@homefy/core';
import { VaultNotReadyError, type CredentialVault } from '../../credentials/vault-store';
import type { AuthHooks } from '../auth-hooks';

export interface CredentialRouteDeps {
  hooks: AuthHooks;
  vault: CredentialVault;
  /** Sem fila (ambiente de teste sem pg-boss) o "testar conexão" responde que está indisponível. */
  jobs?: JobQueue;
}

const NOT_FOUND = 'Este campo de credencial não existe.';

export function registerCredentialRoutes(api: FastifyInstance, deps: CredentialRouteDeps): void {
  const { hooks, vault, jobs } = deps;

  api.get('/credentials', async () =>
    CredentialsResponse.parse({ items: await vault.list(), vaultReady: vault.ready }),
  );

  api.put('/credentials/:service/:field', async (request) => {
    await hooks.requireStrong(request);
    const params = CredentialSlotParams.safeParse(request.params);
    const slot = params.success ? findCredentialSlot(params.data.service, params.data.field) : null;
    if (slot === null) throw new NotFoundError('credential.unknown', NOT_FOUND);

    // `safeParse` e uma frase fixa: o erro de validação do zod nunca ecoa o que o dono digitou (INV-008).
    const body = CredentialSetRequest.safeParse(request.body);
    if (!body.success) {
      throw new ValidationError(
        'credential.invalid_value',
        'Informe o valor da credencial (até 4096 caracteres) e mais nada.',
      );
    }
    // O formato do campo (ADR-053): a frase é do catálogo e nunca repete o valor (INV-008). O processo nunca recebe do cofre o que recusaria.
    const problem = validateCredentialValue(slot, body.data.value);
    if (problem !== null) throw new ValidationError('credential.invalid_value', problem);
    try {
      const result = await vault.put(slot, body.data.value);
      request.log.warn(
        {
          service: slot.service,
          field: slot.field,
          version: result.version,
          rotated: result.rotated,
        },
        'credencial gravada pelo dono',
      );
      return CredentialSetResponse.parse(result);
    } catch (error) {
      if (error instanceof VaultNotReadyError) {
        throw new ConflictError(
          'credential.vault_not_ready',
          'O cofre ainda não tem a chave pública do processo que usa esta credencial. Configure-a no ambiente da API e tente de novo.',
          { details: { missingReaders: [...error.missingReaders] } },
        );
      }
      throw error;
    }
  });

  // POST e não DELETE: o cliente do Jarvis só fala GET, POST e PUT, e as passkeys e as sessões já revogam por `POST …/revoke`.
  api.post('/credentials/:service/:field/revoke', async (request) => {
    await hooks.requireStrong(request);
    const params = CredentialSlotParams.safeParse(request.params);
    const slot = params.success ? findCredentialSlot(params.data.service, params.data.field) : null;
    if (slot === null) throw new NotFoundError('credential.unknown', NOT_FOUND);
    const result = await vault.revoke(slot);
    request.log.warn(
      { service: slot.service, field: slot.field, revokedVersion: result.revokedVersion },
      'credencial revogada pelo dono',
    );
    return CredentialRevokeResponse.parse(result);
  });
  // "Testar conexão": só LEITURA, feita pelo processo dono da credencial (T-707). Não pede a passkey (não muda nada), mas exige sessão.
  // A rota só enfileira; o resultado chega em `lastTest` e no evento `credential.tested`.
  api.post('/credentials/:service/:field/test', async (request, reply) => {
    const params = CredentialSlotParams.safeParse(request.params);
    const slot = params.success ? findCredentialSlot(params.data.service, params.data.field) : null;
    if (slot === null) throw new NotFoundError('credential.unknown', NOT_FOUND);
    if (slot.testReader === undefined) {
      throw new ConflictError(
        'credential.not_testable',
        'Este campo ainda não tem teste de conexão.',
      );
    }
    const state = (await vault.list()).find(
      (item) => item.service === slot.service && item.field === slot.field,
    );
    if (state === undefined || !state.connected) {
      throw new ConflictError('credential.not_connected', 'Conecte a credencial antes de testar.');
    }
    if (jobs === undefined) {
      throw new ConflictError(
        'credential.test_unavailable',
        'O teste de conexão não está ligado neste ambiente.',
      );
    }
    const job = CredentialTestJob.parse({
      service: slot.service,
      field: slot.field,
      requestId: uuidv7(),
    });
    const id = await jobs.send(credentialTestQueue(slot.testReader), job, {
      singletonKey: `${slot.service}.${slot.field}`,
    });
    if (id === null) {
      throw new ConflictError(
        'credential.test_pending',
        'Já há um teste deste campo na fila. Espere o resultado.',
      );
    }
    reply.code(202);
    return CredentialTestResponse.parse({
      service: slot.service,
      field: slot.field,
      reader: slot.testReader,
      requestedAt: new Date().toISOString(),
    });
  });
}
