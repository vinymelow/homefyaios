'use client';

/**
 * Os rascunhos de e-mail do A9 (`/api/retention/*`; M7; G-179; T-730). O dono pede um rascunho de UM fluxo ou de uma campanha (com o tema), lê a
 * versão mais recente e pede o cartão "Criar rascunho no Klaviyo": aprovado, o executor cria o template (e a campanha) em RASCUNHO. Nada é enviado
 * daqui (INV-001). O SSE invalida a chave `['retention']` quando um rascunho nasce, é marcado ou é criado no Klaviyo (`lib/invalidate.ts`).
 */
import {
  RetentionDraftAccepted,
  RetentionDraftsResponse,
  RetentionKlaviyoRequested,
  RetentionPastedResponse,
  type RetentionDraftView,
  type RetentionFlow,
} from '@homefy/contracts/retention';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './api';

export const useRetentionDrafts = () =>
  useQuery({
    queryKey: ['retention', 'drafts'],
    queryFn: () => apiGet('/api/retention/drafts', RetentionDraftsResponse),
  });

/** Pede o rascunho (`202`): quem escreve é o A9, e a tela se atualiza quando o evento chega. */
export function useRequestDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ flow, brief }: { flow: RetentionFlow; brief?: string }) =>
      apiPost(
        '/api/retention/drafts',
        brief === undefined ? { flow } : { flow, brief },
        RetentionDraftAccepted,
      ),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['ledger'] }),
  });
}

/** "Colei no Klaviyo": o registro do que o dono fez. */
export function useMarkPasted() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draftId: string) =>
      apiPost(`/api/retention/drafts/${draftId}/pasted`, {}, RetentionPastedResponse),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['retention'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/** Abre (ou devolve) o cartão que cria o rascunho no Klaviyo. Quem cria é o executor, depois da aprovação. */
export function useRequestKlaviyo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draftId: string) =>
      apiPost(`/api/retention/drafts/${draftId}/klaviyo`, {}, RetentionKlaviyoRequested),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['retention'] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
    },
  });
}

/** A campanha e os quatro fluxos, na ordem em que o dono os usa, com o nome e a frase que diz quando disparam. */
export const FLOWS: readonly { flow: RetentionFlow; label: string; when: string }[] = [
  {
    flow: 'campaign',
    label: 'Campanha (newsletter)',
    when: 'Você dá o tema; envia no Klaviyo quando quiser',
  },
  {
    flow: 'welcome_early_access',
    label: 'Boas-vindas + acesso antecipado',
    when: 'Quando a pessoa entra na lista',
  },
  {
    flow: 'abandoned_checkout',
    label: 'Checkout e carrinho abandonado',
    when: 'Depois de iniciar o checkout e não comprar',
  },
  {
    flow: 'post_purchase_review',
    label: 'Pós-compra + pedido de avaliação',
    when: 'Depois de um pedido',
  },
  { flow: 'winback', label: 'Reconquista', when: 'Sem comprar há 90 dias' },
];

/** `48` → `48 h depois do anterior`; `0` no primeiro e-mail → `na hora`. */
export function waitLabel(hours: number, first: boolean): string {
  if (hours === 0) return first ? 'na hora do gatilho' : 'logo depois do anterior';
  const base = hours % 24 === 0 && hours >= 48 ? `${hours / 24} dias` : `${hours} h`;
  return `${base} ${first ? 'depois do gatilho' : 'depois do anterior'}`;
}

/** O texto do corpo para colar no editor do Klaviyo: os blocos de conteúdo em ordem, sem o rodapé (o Klaviyo põe o dele). */
export const bodyText = (email: RetentionDraftView['emails'][number]): string =>
  email.body_blocks
    .filter((b) => b.type !== 'footer')
    .map((b) => b.content)
    .join('\n\n');
