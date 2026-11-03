'use client';

import { Copy, Send } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { originLabel, useAccess } from '@/lib/access';
import { formatDateTime } from '@/lib/format';
import { useInviteDevice } from '@/lib/system';
import { Button } from '../ui/button';

/**
 * "Convidar outro aparelho" (M11, T-1115): um link de uso único para criar a passkey do notebook (ou de um celular novo). Pede a passkey recente,
 * como "Adicionar este aparelho": uma sessão roubada não consegue convidar o aparelho do atacante. O link aparece só aqui, uma vez.
 */
export function InviteDevice() {
  const invite = useInviteDevice();
  const access = useAccess();
  const [copied, setCopied] = useState(false);
  // M13 (ADR-056): com mais de um endereço, "Onde usar" diz em qual a passkey nasce (cada endereço tem as suas).
  const origins = access.data?.origins ?? [];
  const [where, setWhere] = useState<string | undefined>(undefined);
  return (
    <div className="mt-3 border-t border-border pt-3">
      {origins.length > 1 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="invite-origin" className="text-dim">
            Onde usar
          </label>
          <select
            id="invite-origin"
            data-testid="invite-origin"
            value={where ?? ''}
            onChange={(event) =>
              setWhere(event.target.value === '' ? undefined : event.target.value)
            }
            className="h-9 rounded-(--radius-control) border border-border bg-bg px-2 text-sm"
          >
            <option value="">Este endereço</option>
            {origins.map((origin) => (
              <option key={origin.origin} value={origin.origin}>
                {originLabel(origin)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <Button
        size="sm"
        data-testid="invite-device"
        disabled={invite.isPending}
        onClick={() => {
          setCopied(false);
          invite.mutate(where);
        }}
      >
        <Send aria-hidden className="size-4" />
        {invite.isPending ? 'Confirmando…' : 'Convidar outro aparelho'}
      </Button>
      {invite.isSuccess ? (
        <div className="mt-3 flex flex-col gap-2 text-sm" data-testid="invite-link">
          <p>
            Abra este link no outro aparelho (vale uma vez, até{' '}
            {formatDateTime(invite.data.expiresAt)}):
          </p>
          <code className="num block overflow-x-auto rounded-(--radius-control) bg-bg p-2 text-xs break-all">
            {invite.data.url}
          </code>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void navigator.clipboard?.writeText(invite.data.url).then(() => setCopied(true))
            }
          >
            <Copy aria-hidden className="size-4" />
            {copied ? 'Copiado' : 'Copiar link'}
          </Button>
        </div>
      ) : null}
      {invite.isError ? (
        <p role="alert" className="mt-2 text-sm text-attention">
          {errorMessage(invite.error)}
        </p>
      ) : null}
    </div>
  );
}
