'use client';

import { CheckCircle2, KeyRound } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { passkeysSupported, registerFirstPasskey } from '@/lib/webauthn';

const card = 'rounded-(--radius-card) border border-border bg-surface shadow-card p-5';

/** O segredo do fragmento (`#…`), só no navegador: no servidor ele não existe (o navegador não o manda). */
const subscribeHash = (onChange: () => void): (() => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const readToken = (): string => decodeURIComponent(window.location.hash.replace(/^#/, '')).trim();

/**
 * Curto e direto (dono com TDAH): um botão, o que acontece, o próximo passo. O convite é de uso único: depois de criada a passkey, o link não
 * serve para mais nada.
 */
export function InviteForm({ signedIn }: { signedIn: boolean }) {
  const token = useSyncExternalStore(subscribeHash, readToken, () => null);
  const [state, setState] = useState<'idle' | 'pending' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  if (signedIn && state !== 'done') {
    return (
      <div className={card} data-testid="invite-signed-in">
        <p className="text-sm">Este aparelho já entra no Jarvis.</p>
        <p className="mt-2 text-sm text-dim">
          Para outro aparelho: Configurações → Convidar outro aparelho.
        </p>
        <Button className="mt-4" onClick={() => window.location.assign('/settings')}>
          Abrir Configurações
        </Button>
      </div>
    );
  }

  if (typeof window !== 'undefined' && !passkeysSupported()) {
    return (
      <p role="alert" className={`${card} text-sm`}>
        Este navegador não cria passkey. Abra o link no Safari ou no Chrome atualizado.
      </p>
    );
  }

  if (state === 'done') {
    return (
      <div className={card} data-testid="invite-done">
        <p className="flex items-center gap-2 font-medium">
          <CheckCircle2 aria-hidden className="size-5 text-ok" />
          Pronto. Este aparelho entra com a biometria.
        </p>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-dim">
          <li>Aqui no celular: Configurações → Convidar outro aparelho.</li>
          <li>Abra o link novo no notebook e crie a passkey dele.</li>
        </ol>
        <Button className="mt-4" variant="primary" onClick={() => window.location.assign('/')}>
          Abrir o Jarvis
        </Button>
      </div>
    );
  }

  if (token === '') {
    return (
      <p role="alert" data-testid="invite-missing" className={`${card} text-sm`}>
        Link incompleto. Copie o link inteiro do convite (com a parte depois do #).
      </p>
    );
  }

  return (
    <div className={`${card} flex flex-col gap-4`}>
      <h2 className="text-lg font-medium">Criar a passkey deste aparelho</h2>
      <ul className="list-disc space-y-1 pl-5 text-sm text-dim">
        <li>Sem senha: você entra com a biometria ou o PIN.</li>
        <li>O link vale uma vez só.</li>
      </ul>
      <Button
        size="lg"
        variant="primary"
        data-testid="invite-register"
        disabled={state === 'pending' || token === null}
        onClick={() => {
          if (token === null) return;
          setState('pending');
          setError(null);
          registerFirstPasskey(token).then(
            () => {
              // Usado: o link não serve mais; sai da barra de endereço e do histórico.
              window.history.replaceState(null, '', window.location.pathname);
              setState('done');
            },
            (e: unknown) => {
              setError(
                e instanceof Error && /inválido|vencido|usado/i.test(e.message)
                  ? 'Convite inválido, vencido ou já usado. Peça um novo (Configurações ou alfred invite).'
                  : e instanceof Error
                    ? e.message
                    : 'Não deu certo. Tente de novo.',
              );
              setState('idle');
            },
          );
        }}
      >
        <KeyRound aria-hidden className="size-5" />
        {state === 'pending' ? 'Aguardando o aparelho…' : 'Criar passkey'}
      </Button>
      {error ? (
        <p role="alert" data-testid="invite-error" className="text-sm text-attention">
          {error}
        </p>
      ) : null}
    </div>
  );
}
