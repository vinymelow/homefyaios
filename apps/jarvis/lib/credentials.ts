'use client';

/**
 * As conexões do Painel (`/api/credentials`; ADR-045; M7): o dono conecta, gira e revoga as credenciais das contas. O segredo VAI da tela
 * à Alfred e NUNCA volta: nenhuma resposta tem o valor, a tela só mostra o estado (conectado, versão, os 4 últimos caracteres, quando).
 * O valor digitado vive só no estado do campo, é apagado assim que a gravação termina (certa ou errada) e nunca entra no cache de
 * consultas, no armazenamento do navegador nem em log (INV-008). Gravar e revogar mexem numa conta de verdade, então pedem a passkey recente.
 */
import {
  CREDENTIAL_SERVICE_GUIDES,
  CredentialRevokeResponse,
  CredentialSetResponse,
  CredentialTestResponse,
  CredentialsResponse,
  findCredentialSlot,
  type CredentialServiceGuide,
  type CredentialState,
} from '@homefy/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPut } from './api';
import { withStrongConfirmation } from './webauthn';

export function useCredentials() {
  return useQuery({
    queryKey: ['credentials'],
    queryFn: () => apiGet('/api/credentials', CredentialsResponse),
  });
}

const path = (item: Pick<CredentialState, 'service' | 'field'>): string =>
  `/api/credentials/${encodeURIComponent(item.service)}/${encodeURIComponent(item.field)}`;

/** O valor digitado numa caixa que quem chama esvazia: o cache de mutações do React Query guarda os argumentos, e o segredo não pode ficar lá. */
export interface SecretBox {
  value: string;
}

/**
 * Grava ou gira. O argumento da mutação leva a CAIXA do valor, não o texto: ao fim do pedido (certo, errado ou passkey recusada) a
 * caixa é esvaziada, então o que o cache guarda de `variables` já não tem o segredo (INV-008). A resposta não tem o valor.
 */
export function useSetCredential() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (input: {
      item: Pick<CredentialState, 'service' | 'field'>;
      secret: SecretBox;
    }) => {
      const value = input.secret.value;
      input.secret.value = '';
      try {
        return await withStrongConfirmation(() =>
          apiPut(path(input.item), { value }, CredentialSetResponse),
        );
      } finally {
        input.secret.value = '';
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

export function useRevokeCredential() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (item: Pick<CredentialState, 'service' | 'field'>) =>
      withStrongConfirmation(() => apiPost(`${path(item)}/revoke`, {}, CredentialRevokeResponse)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/**
 * "Testar conexão": só LEITURA, feita pelo processo dono da credencial. Não pede a passkey (não muda nada). A resposta só confirma que o
 * pedido entrou na fila; o resultado chega por `lastTest` e pelo evento `credential.tested`, que renova a lista.
 */
export function useTestCredential() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (item: Pick<CredentialState, 'service' | 'field'>) =>
      apiPost(`${path(item)}/test`, {}, CredentialTestResponse),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
    },
  });
}

/** Os campos agrupados por serviço, na ordem do catálogo. */
export function groupByService(
  items: readonly CredentialState[],
): { service: string; items: CredentialState[] }[] {
  const groups = new Map<string, CredentialState[]>();
  for (const item of items) groups.set(item.service, [...(groups.get(item.service) ?? []), item]);
  return [...groups].map(([service, fields]) => ({ service, items: fields }));
}

/**
 * Os campos de um serviço juntos pelo subtítulo do catálogo (ADR-058: "App de leitura", "App de escrita"), na ordem do catálogo. Campo sem
 * subtítulo fica num bloco sem título. O subtítulo vem do catálogo de `@homefy/contracts`, não da resposta: é texto fixo, sem valor nenhum.
 */
export function groupWithinService(
  items: readonly CredentialState[],
): { title: string | null; items: CredentialState[] }[] {
  const blocks: { title: string | null; items: CredentialState[] }[] = [];
  for (const item of items) {
    const title = findCredentialSlot(item.service, item.field)?.group ?? null;
    const last = blocks[blocks.length - 1];
    if (last !== undefined && last.title === title) last.items.push(item);
    else blocks.push({ title, items: [item] });
  }
  return blocks;
}

/** O guia curto do serviço (o que colar e onde achar), ou `null` (ADR-058). */
export const serviceGuide = (service: string): CredentialServiceGuide | null =>
  CREDENTIAL_SERVICE_GUIDES[service] ?? null;

/** O nome que o dono lê para cada serviço. */
export const SERVICE_LABEL: Record<string, string> = {
  shopify: 'Shopify',
  meta: 'Meta Ads',
  evolution: 'WhatsApp (Evolution)',
  kling: 'Kling (vídeo)',
  veo: 'Veo (vídeo)',
  r2: 'Armazenamento (R2)',
  klaviyo: 'Klaviyo',
  anthropic: 'Claude (agentes)',
  winninghunter: 'WinningHunter',
  ultravox: 'Ultravox (voz)',
  apify: 'Apify (pesquisa)',
  healthchecks: 'Alerta de VPS fora do ar (healthchecks.io)',
  // M13 (ADR-056): o login Google que protege o Jarvis no domínio.
  google_login: 'Login Google (Jarvis no domínio)',
  // M15 (ADR-073): o comentário "I want" → direct.
  meta_social: 'Direct automático (Instagram e Facebook)',
};

/** Quem usa cada campo, como o dono lê (ADR-053: o processo recarrega sozinho ao salvar, sem reiniciar). */
export const READER_LABEL: Record<string, string> = {
  api: 'a API',
  scheduler: 'o agendador',
  agents: 'os agentes',
  executor: 'o executor',
};

/** "o agendador e o executor": quem recarrega ao salvar este campo. */
export const readersText = (readers: readonly string[]): string => {
  const names = readers.map((r) => READER_LABEL[r] ?? r);
  return names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1] ?? ''}`;
};

/** A mesma conferência da API (`validateCredentialValue`), antes de pedir a passkey. `null` quando vale. */
export function localProblem(
  item: Pick<CredentialState, 'minLength' | 'pattern' | 'example'>,
  value: string,
): string | null {
  if (value === '') return null;
  if (value.trim().length < item.minLength)
    return `Precisa de pelo menos ${item.minLength} caracteres.`;
  if (value.trim() !== value) return 'Tire os espaços do começo e do fim.';
  if (item.pattern !== null && !new RegExp(item.pattern).test(value)) {
    return item.example === null
      ? 'O formato não confere.'
      : `O formato não confere (exemplo: ${item.example}).`;
  }
  return null;
}

export const serviceLabel = (service: string): string => SERVICE_LABEL[service] ?? service;

/** "••••a1b2", ou só "••••" quando o segredo é curto demais para mostrar qualquer parte. */
export const maskedTail = (last4: string | null): string => `••••${last4 ?? ''}`;
