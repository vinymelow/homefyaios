'use client';

import { AllowedEmail } from '@homefy/contracts/access';
import { Copy, Fingerprint, Globe, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  GATE_STATE_TEXT,
  minutesText,
  originLabel,
  useAccess,
  useSetAllowedEmails,
} from '@/lib/access';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';
import { ErrorState, Skeleton } from '../ui/states';

/**
 * Ajustes → Acesso pelo domínio (M13, T-1305; ADR-056): o estado do login Google que protege o Jarvis em `jarvis.homefyshop.online`, a URI de
 * redirecionamento que o Google Cloud precisa ter, a validade e a LISTA de e-mails que podem passar. A lista nasce vazia (ninguém entra) e só muda com a
 * passkey recente. O ID e a chave do cliente Google não aparecem aqui: moram em Conexões.
 */
export function AccessPanel() {
  const access = useAccess();
  const save = useSetAllowedEmails();
  // A lista em edição. `null` = ninguém mexeu: vale a que a Alfred tem (ela muda por outra aba ou aparelho sem a tela perder o lugar).
  const [edited, setEdited] = useState<string[] | null>(null);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const emails = edited ?? access.data?.allowedEmails ?? [];
  const setEmails = (next: string[]): void => setEdited(next);

  if (access.isPending) return <Skeleton className="h-40" />;
  if (access.isError) {
    return <ErrorState error={access.error} onRetry={() => void access.refetch()} />;
  }
  const { gate, origins, maxEmails } = access.data;
  const state = GATE_STATE_TEXT[gate.state];
  const dirty = emails.join('\n') !== access.data.allowedEmails.join('\n');

  function add(): void {
    const parsed = AllowedEmail.safeParse(draft);
    if (!parsed.success) {
      setProblem('Digite um e-mail completo, como nome@gmail.com.');
      return;
    }
    if (emails.includes(parsed.data)) {
      setProblem('Este e-mail já está na lista.');
      return;
    }
    if (emails.length >= maxEmails) {
      setProblem(`No máximo ${maxEmails} e-mails.`);
      return;
    }
    setProblem(null);
    setEmails([...emails, parsed.data]);
    setDraft('');
  }

  return (
    <section
      aria-labelledby="access-title"
      data-testid="access-panel"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="access-title" className="flex items-center gap-2 text-sm font-medium text-dim">
          <Globe aria-hidden className="size-4" />
          Acesso pelo domínio
        </h2>
        <span className={pillClass(state.tone)} data-testid="access-state">
          {state.label}
        </span>
      </div>
      <p className="text-sm">{state.hint}</p>

      {gate.publicOrigin !== null ? (
        <dl className="grid gap-2 text-sm sm:grid-cols-[auto_1fr]" data-testid="access-facts">
          <dt className="text-dim">Endereço</dt>
          <dd className="num break-all">{gate.publicOrigin}</dd>
          <dt className="text-dim">URI do Google Cloud</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <code className="num break-all text-xs" data-testid="access-redirect-uri">
              {gate.redirectUri}
            </code>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(gate.redirectUri ?? '')
                  .then(() => setCopied(true))
              }
            >
              <Copy aria-hidden className="size-4" />
              {copied ? 'Copiado' : 'Copiar'}
            </Button>
          </dd>
          <dt className="text-dim">Validade do Google</dt>
          <dd data-testid="access-minutes">
            {minutesText(gate.sessionMinutes)}{' '}
            <span className="text-dim">
              (
              {gate.sessionMinutesSource === 'owner'
                ? 'definida por você'
                : 'padrão; mude em Limites'}
              )
            </span>
          </dd>
        </dl>
      ) : null}

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <h3 className="text-sm font-medium">E-mails que podem entrar</h3>
        {emails.length === 0 ? (
          <p className="text-sm text-dim" data-testid="access-empty">
            Nenhum: ninguém entra pelo domínio.
          </p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="access-emails">
            {emails.map((email) => (
              <li key={email} className="flex items-center gap-2 text-sm">
                <span className="num flex-1 break-all">{email}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Tirar ${email} da lista`}
                  data-testid={`access-remove-${email}`}
                  onClick={() => setEmails(emails.filter((e) => e !== email))}
                >
                  <X aria-hidden className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form
          noValidate
          className="flex flex-wrap items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <label className="sr-only" htmlFor="access-email-input">
            E-mail a permitir
          </label>
          <input
            id="access-email-input"
            data-testid="access-input"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={draft}
            maxLength={120}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="nome@gmail.com"
            disabled={emails.length >= maxEmails}
            aria-invalid={problem !== null}
            className="num h-10 min-w-0 flex-1 basis-56 rounded-(--radius-control) border border-border bg-bg px-3 text-sm disabled:opacity-50"
          />
          <Button
            type="submit"
            variant="secondary"
            data-testid="access-add"
            disabled={draft === '' || emails.length >= maxEmails}
          >
            <Plus aria-hidden className="size-4" />
            Pôr na lista
          </Button>
          <Button
            variant="primary"
            data-testid="access-save"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate(emails, { onSuccess: () => setEdited(null) })}
          >
            <Fingerprint aria-hidden className="size-4" />
            {save.isPending ? 'Confirmando…' : 'Salvar (passkey)'}
          </Button>
        </form>
        {problem !== null ? (
          <p role="alert" data-testid="access-problem" className="text-xs text-attention">
            {problem}
          </p>
        ) : null}
        {save.isError ? (
          <p role="alert" data-testid="access-error" className="text-sm text-attention">
            {errorMessage(save.error)}
          </p>
        ) : null}
        {save.isSuccess && !dirty ? (
          <p role="status" data-testid="access-saved" className="text-sm text-ok">
            {save.data.changed ? 'Lista salva.' : 'A lista já era esta.'}
          </p>
        ) : null}
        <p className="text-xs text-dim">
          Passar pelo Google não basta: depois vem a passkey. Tirar um e-mail derruba o acesso dele
          em segundos.
        </p>
      </div>

      <div className="flex flex-col gap-1 border-t border-border pt-3">
        <h3 className="text-sm font-medium">Onde a passkey vale</h3>
        <ul className="flex flex-col gap-1 text-sm" data-testid="access-origins">
          {origins.map((origin) => (
            <li key={origin.origin} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{originLabel(origin)}</span>
              <span className="num break-all text-dim">{origin.origin}</span>
              <span className={pillClass(origin.passkeys > 0 ? 'ok' : 'warn')}>
                {origin.passkeys === 0
                  ? 'sem passkey'
                  : `${origin.passkeys} ${origin.passkeys === 1 ? 'passkey' : 'passkeys'}`}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-dim">
          Cada endereço tem as suas passkeys: uma criada na Tailscale não vale no domínio. Para
          criar a do domínio, use &ldquo;Convidar outro aparelho&rdquo; com &ldquo;Onde usar:
          Domínio&rdquo;.
        </p>
      </div>
    </section>
  );
}
