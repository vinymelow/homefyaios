'use client';

import type { CredentialState } from '@homefy/contracts';
import { CheckCircle2, Fingerprint, KeyRound, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  groupByService,
  groupWithinService,
  localProblem,
  maskedTail,
  readersText,
  serviceGuide,
  serviceLabel,
  useCredentials,
  useRevokeCredential,
  useSetCredential,
  useTestCredential,
} from '@/lib/credentials';
import { formatDateTime } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { DreaminaCard } from './DreaminaCard';

/**
 * A tela Conexões (M7; ADR-045): o dono conecta, gira e revoga as credenciais das contas. É um formulário SÓ DE ESCRITA: o valor vai à
 * Alfred e nunca volta; a tela mostra o estado (conectado, versão, os 4 últimos caracteres, quando, o último teste). Conectar uma conta não
 * liga nada: cada integração continua atrás do portão dela, dos tetos e do modo dos conectores.
 */
export function ConnectionsHome() {
  const credentials = useCredentials();
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Sistema"
        title="Conexões"
        description="Cole aqui as chaves e os endereços das suas contas. Ficam cifrados, vão só para o processo que os usa e nunca voltam para esta tela."
      />
      <p className="text-sm text-dim" data-testid="connections-reload-note">
        Ao salvar, o processo que usa o campo recarrega sozinho em segundos, sem reiniciar. Veja em
        Configurações → Saúde o que já está ligado.
      </p>
      {stale ? <StaleBanner /> : null}
      <DreaminaCard />
      {credentials.isPending ? (
        <div className="flex flex-col gap-3" data-testid="connections-loading">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : credentials.isError ? (
        <ErrorState error={credentials.error} onRetry={() => void credentials.refetch()} />
      ) : (
        <>
          {credentials.data.vaultReady ? null : (
            <p
              role="status"
              data-testid="vault-off"
              className="flex items-start gap-2 rounded-(--radius-card) border border-border bg-surface p-4 text-sm"
            >
              <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-working" />
              <span>
                O cofre ainda não está ligado: a Alfred não tem a chave pública de nenhum processo.
                Configure
                <code className="mx-1">VAULT_PUBLIC_KEY_EXECUTOR</code>,{' '}
                <code className="mx-1">VAULT_PUBLIC_KEY_AGENTS</code>,{' '}
                <code className="mx-1">VAULT_PUBLIC_KEY_SCHEDULER</code> e{' '}
                <code className="mx-1">VAULT_PUBLIC_KEY_API</code> no ambiente da API para poder
                gravar (o instalador gera as quatro).
              </span>
            </p>
          )}
          {groupByService(credentials.data.items).map((group) => (
            <section
              key={group.service}
              aria-labelledby={`svc-${group.service}`}
              data-testid={`service-${group.service}`}
              className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
            >
              <h2
                id={`svc-${group.service}`}
                className="flex items-center gap-2 text-base font-medium"
              >
                <KeyRound aria-hidden className="size-4 text-dim" />
                {serviceLabel(group.service)}
              </h2>
              <ServiceGuide service={group.service} />
              {groupWithinService(group.items).map((block, index) => (
                <div
                  key={block.title ?? `bloco-${index}`}
                  className="flex flex-col gap-2"
                  data-testid={block.title === null ? undefined : `group-${group.service}-${index}`}
                >
                  {block.title === null ? null : (
                    <h3 className="border-t border-border pt-3 text-sm font-medium text-dim">
                      {block.title}
                    </h3>
                  )}
                  <div className="flex flex-col divide-y divide-border">
                    {block.items.map((item) => (
                      <FieldRow key={`${item.service}.${item.field}`} item={item} />
                    ))}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/** O guia do serviço (ADR-058): o que colar e onde achar, em frases curtas. Texto fixo do catálogo; nunca um valor guardado. */
function ServiceGuide({ service }: { service: string }) {
  const guide = serviceGuide(service);
  if (guide === null) return null;
  return (
    <div
      data-testid={`guide-${service}`}
      className="flex flex-col gap-1 rounded-(--radius-control) border border-border bg-bg p-3 text-sm"
    >
      <p className="font-medium">{guide.title}</p>
      <ul className="list-disc pl-5 text-dim">
        {guide.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function FieldRow({ item }: { item: CredentialState }) {
  const inputId = useId();
  const testId = `${item.service}.${item.field}`;
  const [value, setValue] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const set = useSetCredential();
  const revoke = useRevokeCredential();
  const test = useTestCredential();
  const problem = localProblem(item, value);

  return (
    <div data-testid={`field-${testId}`} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="text-sm font-medium">
          {item.label}
        </label>
        {item.connected ? (
          <span className={pillClass('ok')} data-testid={`status-${testId}`}>
            <CheckCircle2 aria-hidden className="size-3.5" />
            conectado · versão {item.version} ·{' '}
            <span className="num">{maskedTail(item.last4)}</span>
          </span>
        ) : (
          <span
            className={pillClass(item.revokedAt === null ? 'neutral' : 'warn')}
            data-testid={`status-${testId}`}
          >
            {item.revokedAt === null ? 'não conectado' : 'revogado'}
          </span>
        )}
        {item.write ? (
          <span
            className={pillClass('warn')}
            title="Esta chave pode alterar uma conta de verdade; só o executor a usa."
          >
            <TriangleAlert aria-hidden className="size-3.5" />
            escrita
          </span>
        ) : null}
      </div>
      <p className="text-xs text-dim">{item.help}</p>
      <p className="text-xs text-dim" data-testid={`readers-${testId}`}>
        Usado por {readersText(item.readers)}. Ao salvar, recarrega sozinho, sem reiniciar.
      </p>
      {item.connected && item.connectedAt ? (
        <p className="text-xs text-dim">Conectada em {formatDateTime(item.connectedAt)}.</p>
      ) : null}
      {item.lastTest ? (
        <p className="text-xs text-dim" data-testid={`test-${testId}`}>
          Último teste: {item.lastTest.ok ? 'deu certo' : 'falhou'} — {item.lastTest.message}
        </p>
      ) : null}

      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (value === '' || localProblem(item, value) !== null) return;
          const sent = value;
          // O campo é apagado já: se a passkey falhar, o dono cola de novo. O valor não fica em nenhum outro lugar.
          setValue('');
          set.mutate({ item, secret: { value: sent } });
        }}
      >
        {/* O campo de senha pede um "usuário" ao lado (Chromium e gerenciadores de senha): é o nome da credencial, escondido e só leitura.
            Assim o gerenciador sabe a que conta a chave pertence e não a confunde com a de outro campo. */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          value={`homefy:${testId}`}
          readOnly
          hidden
        />
        <input
          id={inputId}
          data-testid={`input-${testId}`}
          name="credential"
          type={item.kind === 'secret' ? 'password' : 'text'}
          autoComplete={item.kind === 'secret' ? 'new-password' : 'off'}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={!item.writable}
          aria-invalid={problem !== null}
          placeholder={
            item.kind === 'secret'
              ? item.connected
                ? 'Colar a chave nova para girar'
                : 'Colar a chave'
              : `Ex.: ${item.example ?? ''}`
          }
          className="num h-10 min-w-0 flex-1 basis-64 rounded-(--radius-control) border border-border bg-bg px-3 text-sm disabled:opacity-50"
        />
        <Button
          type="submit"
          variant="primary"
          data-testid={`save-${testId}`}
          disabled={!item.writable || value === '' || problem !== null || set.isPending}
        >
          <Fingerprint aria-hidden className="size-4" />
          {set.isPending
            ? 'Confirmando…'
            : item.connected
              ? item.kind === 'secret'
                ? 'Girar'
                : 'Trocar'
              : item.kind === 'secret'
                ? 'Conectar'
                : 'Salvar'}
        </Button>
        {item.connected && item.testable ? (
          <Button
            variant="secondary"
            data-testid={`test-run-${testId}`}
            disabled={test.isPending}
            onClick={() => test.mutate(item)}
          >
            {test.isPending ? 'Pedindo…' : 'Testar conexão'}
          </Button>
        ) : null}
        {item.connected ? (
          confirmRevoke ? (
            <span className="flex items-center gap-2" data-testid={`revoke-confirm-${testId}`}>
              <span className="text-sm">Revogar derruba a integração agora.</span>
              <Button
                variant="danger"
                data-testid={`revoke-yes-${testId}`}
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(item, { onSettled: () => setConfirmRevoke(false) })}
              >
                <Fingerprint aria-hidden className="size-4" />
                {revoke.isPending ? 'Confirmando…' : 'Revogar'}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmRevoke(false)}>
                Cancelar
              </Button>
            </span>
          ) : (
            <Button
              variant="secondary"
              data-testid={`revoke-${testId}`}
              onClick={() => setConfirmRevoke(true)}
            >
              Revogar
            </Button>
          )
        ) : null}
      </form>
      {!item.writable ? (
        <p className="text-xs text-working" data-testid={`unwritable-${testId}`}>
          Falta a chave pública do processo que usa esta credencial no ambiente da Alfred.
        </p>
      ) : null}
      {problem !== null ? (
        <p className="text-xs text-attention" data-testid={`invalid-${testId}`}>
          {problem}
        </p>
      ) : null}
      {set.isError ? (
        <p role="alert" data-testid={`error-${testId}`} className="text-sm text-attention">
          {errorMessage(set.error)}
        </p>
      ) : null}
      {set.isSuccess ? (
        <p role="status" data-testid={`saved-${testId}`} className="text-sm text-ok">
          {set.data.rotated ? 'Chave girada' : 'Conectado'}: versão {set.data.version}.
        </p>
      ) : null}
      {test.isSuccess ? (
        <p role="status" data-testid={`test-requested-${testId}`} className="text-sm text-dim">
          Teste pedido. O resultado aparece aqui em instantes.
        </p>
      ) : null}
      {test.isError ? (
        <p role="alert" data-testid={`test-error-${testId}`} className="text-sm text-attention">
          {errorMessage(test.error)}
        </p>
      ) : null}
      {revoke.isError ? (
        <p role="alert" className="text-sm text-attention">
          {errorMessage(revoke.error)}
        </p>
      ) : null}
    </div>
  );
}
