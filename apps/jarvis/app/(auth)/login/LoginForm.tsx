'use client';

import { Fingerprint, KeyRound } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { loginWithPasskey, passkeysSupported, registerFirstPasskey } from '@/lib/webauthn';

/**
 * Sem senha: entra com a passkey (biometria do aparelho). Sem nenhuma passkey ainda, o código impresso por
 * `alfred bootstrap` no servidor autoriza registrar a primeira (§11.4). Quem perdeu o aparelho gera outro código no
 * servidor e o usa no bloco "Perdeu o acesso?": é o mesmo mecanismo, e só quem tem o servidor consegue emitir o código.
 */
export function LoginForm({
  bootstrapRequired,
  passkeysElsewhere = false,
}: {
  bootstrapRequired: boolean;
  /** M13 (ADR-056): não há passkey NESTE endereço, mas há em outro (o domínio sem passkey, com a Tailscale já configurada). */
  passkeysElsewhere?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await action();
      window.location.assign('/'); // navegação completa: o servidor reconfere a sessão nova
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível concluir.');
      setPending(false);
    }
  }

  if (typeof window !== 'undefined' && !passkeysSupported()) {
    return (
      <p
        role="alert"
        className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4 text-sm"
      >
        Este navegador não suporta passkeys. Use um navegador atual no celular ou no notebook.
      </p>
    );
  }

  const failure = error ? (
    <p role="alert" data-testid="login-error" className="text-sm text-attention">
      {error}
    </p>
  ) : null;

  if (bootstrapRequired) {
    return (
      <div className="rounded-(--radius-card) border border-border bg-surface shadow-card p-5">
        {passkeysElsewhere ? (
          <p
            role="status"
            data-testid="passkeys-elsewhere"
            className="mb-4 rounded-(--radius-control) border border-border bg-bg p-3 text-sm"
          >
            Neste endereço ainda não há passkey. Pela Tailscale: Configurações → Convidar outro
            aparelho → Onde usar: Domínio. Abra o link aqui.
          </p>
        ) : null}
        <CodeForm
          title="Primeiro acesso"
          hint={
            <>
              Rode <code className="num">alfred bootstrap</code> no servidor e digite o código de
              uso único que ele imprime.
            </>
          }
          pending={pending}
          onSubmit={(code) => void run(() => registerFirstPasskey(code))}
        />
        {failure}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 rounded-(--radius-card) border border-border bg-surface shadow-card p-5">
      <h2 className="text-lg font-medium">Entrar</h2>
      <p className="text-sm text-dim">Sem senha: confirme com a biometria ou o PIN do aparelho.</p>
      <Button
        size="lg"
        variant="primary"
        disabled={pending}
        data-testid="login-passkey"
        onClick={() => void run(loginWithPasskey)}
      >
        <Fingerprint aria-hidden className="size-5" />
        {pending ? 'Aguardando o aparelho…' : 'Entrar com a passkey'}
      </Button>
      {failure}
      <details data-testid="recovery" className="border-t border-border pt-3 text-sm">
        <summary
          data-testid="recovery-toggle"
          className="inline-flex min-h-11 cursor-pointer items-center text-dim"
        >
          Perdeu o acesso?
        </summary>
        <div className="mt-3">
          <CodeForm
            title="Recuperar o acesso"
            hint={
              <>
                Rode <code className="num">alfred bootstrap</code> no servidor: com passkeys já
                registradas ele imprime um código de recuperação. Este aparelho passa a ser mais uma
                passkey.
              </>
            }
            pending={pending}
            onSubmit={(code) => void run(() => registerFirstPasskey(code))}
          />
        </div>
      </details>
    </div>
  );
}

function CodeForm({
  title,
  hint,
  pending,
  onSubmit,
}: {
  title: string;
  hint: ReactNode;
  pending: boolean;
  onSubmit: (code: string) => void;
}) {
  const [code, setCode] = useState('');
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit(code.trim());
      }}
      className="flex flex-col gap-4"
    >
      <h2 className="text-lg font-medium">{title}</h2>
      <p className="text-sm text-dim">{hint}</p>
      <label htmlFor="bootstrap-code" className="text-sm font-medium">
        Código de uso único
      </label>
      <input
        id="bootstrap-code"
        data-testid="bootstrap-code"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
        className="num h-11 rounded-(--radius-control) border border-border bg-bg px-3"
      />
      <Button
        type="submit"
        size="lg"
        variant="primary"
        disabled={pending || code.trim().length < 8}
        data-testid="register-passkey"
      >
        <KeyRound aria-hidden className="size-5" />
        {pending ? 'Aguardando o aparelho…' : 'Registrar a passkey'}
      </Button>
    </form>
  );
}
