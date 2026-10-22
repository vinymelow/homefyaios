/**
 * `GET /api/credentials`, `PUT /api/credentials/:service/:field` e `POST /api/credentials/:service/:field/revoke` (IMPLEMENTATION.md §10.11 e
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
  CredentialsResponse,
  findCredentialSlot,
} from '@homefy/contracts';
import { ConflictError, NotFoundError, ValidationError } from '@homefy/core';
import type { FastifyInstance } from 'fastify';
import { VaultNotReadyError, type CredentialVault } from '../../credentials/vault-store';
import type { AuthHooks } from '../auth-hooks';

export interface CredentialRouteDeps {
  hooks: AuthHooks;
  vault: CredentialVault;
}

const NOT_FOUND = 'Este campo de credencial não existe.';

export function registerCredentialRoutes(api: FastifyInstance, deps: CredentialRouteDeps): void {
  const { hooks, vault } = deps;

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
        'Informe o valor da credencial (de 8 a 4096 caracteres) e mais nada.',
      );
    }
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
}
