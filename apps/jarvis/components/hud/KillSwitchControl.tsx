'use client';

import { KillswitchChangeResponse } from '@homefy/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Fingerprint, OctagonX } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, apiPost } from '@/lib/api';
import { LEVEL_DETAIL, LEVEL_LABEL, LEVELS, type Level } from '@/lib/killswitch';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { withStrongConfirmation } from '@/lib/webauthn';
import { Button } from '../ui/button';

/**
 * Kill switch (§12.4): sempre visível. SUBIR é um toque com confirmação; DESCER pede a passkey (biometria do aparelho,
 * no próprio botão) e um motivo. A Alfred é quem decide a direção e recusa descer sem confirmação forte; aqui só se
 * conduz a interação. Subir segue possível mesmo com os dados atrasados: parar é sempre mais seguro que continuar.
 * Descer, ao contrário, nunca parte de um nível que o dono não viu (INV-011): o pedido leva `expectedLevel` (o nível
 * na tela) e a Alfred o recusa com 409 se um gatilho mudou o nível no meio-tempo; com a conexão em tempo real caída
 * (dados possivelmente atrasados) os botões de descer ficam desativados.
 */
const DEFAULT_RAISE_REASON = 'Acionado no Jarvis';
const MIN_REASON = 3;
const LEVEL_CHANGED = 'killswitch.level_changed';

export function KillSwitchControl({ level }: { level: Level | undefined }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Cada abertura monta um painel novo (estado limpo), e a mudança de nível também: sem efeito para "resetar".
  const [opening, setOpening] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  // Aviso que sobrevive à troca do painel: quando o nível muda por baixo do dono, o painel recomeça e o motivo some.
  const [notice, setNotice] = useState<string | null>(null);
  // O nível que a paleta pediu (`null`: abriu pelo botão ou pelo "retomar"): o painel o arma, e o dono ainda confirma.
  const [requested, setRequested] = useState<Level | null>(null);
  const current: Level = level ?? 0;

  // A paleta de comandos ("parar", "sem escala"...) pede ESTA confirmação; ela nunca sobe o nível sozinha.
  useEffect(
    () =>
      useJarvisStore.subscribe((state, previous) => {
        const request = state.killswitchRequest;
        if (!request || request === previous.killswitchRequest) return;
        setRequested(request.level);
        setOpening((n) => n + 1);
        setNotice(null);
        if (!dialog.current?.hasAttribute('open')) dialog.current?.showModal();
        state.clearKillswitchRequest();
      }),
    [],
  );

  return (
    <>
      <Button
        data-testid="killswitch-trigger"
        variant={current === 0 ? 'secondary' : 'danger'}
        aria-haspopup="dialog"
        onClick={() => {
          setRequested(null);
          setOpening((n) => n + 1);
          setNotice(null);
          dialog.current?.showModal();
        }}
      >
        <OctagonX aria-hidden className="size-4" />
        <span>{current === 0 ? 'Parar' : `Kill switch · ${LEVEL_LABEL[current]}`}</span>
      </Button>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <dialog
        ref={dialog}
        data-testid="killswitch-dialog"
        aria-labelledby={titleId}
        className="m-auto w-[min(92vw,28rem)] rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
      >
        {notice ? (
          <p
            role="alert"
            data-testid="killswitch-notice"
            className="mb-3 rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
          >
            {notice}
          </p>
        ) : null}
        <KillSwitchPanel
          key={`${opening}-${current}`}
          titleId={titleId}
          current={current}
          requested={requested}
          onClose={() => dialog.current?.close()}
          onLevelChanged={setNotice}
          onChanged={(to) => {
            setAnnouncement(`Kill switch agora em ${LEVEL_LABEL[to]}.`);
            dialog.current?.close();
          }}
        />
      </dialog>
    </>
  );
}

function KillSwitchPanel({
  titleId,
  current,
  requested,
  onClose,
  onChanged,
  onLevelChanged,
}: {
  titleId: string;
  current: Level;
  /** O nível que a paleta pediu. Só vira "armado" se for MAIS ALTO que o atual; o dono confirma de qualquer jeito. */
  requested: Level | null;
  onClose: () => void;
  onChanged: (to: Level) => void;
  onLevelChanged: (message: string) => void;
}) {
  const reasonId = useId();
  const queryClient = useQueryClient();
  const stale = useJarvisStore(selectIsStale);
  const [reason, setReason] = useState(DEFAULT_RAISE_REASON);
  const [armed, setArmed] = useState<Level | null>(
    requested !== null && requested > current ? requested : null,
  );

  const change = useMutation({
    mutationFn: async (target: Level) => {
      const body = { level: target, reason: reason.trim(), expectedLevel: current };
      const idempotencyKey = crypto.randomUUID(); // uma por ação: repetir depois da passkey reusa a mesma
      const send = () =>
        apiPost('/api/killswitch', body, KillswitchChangeResponse, { idempotencyKey });
      return target < current ? withStrongConfirmation(send) : send();
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
      onChanged(result.to);
    },
    onError: (error) => {
      if (!(error instanceof ApiError) || error.code !== LEVEL_CHANGED) return;
      // O nível mudou por baixo da tela: relê e avisa. Nada foi alterado; o dono decide de novo vendo o nível certo.
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      onLevelChanged(error.message);
    },
  });

  const reasonOk = reason.trim().length >= MIN_REASON;
  const raise = LEVELS.filter((l) => l > current);
  const lower = LEVELS.filter((l) => l < current);
  const error = change.error?.message ?? null;

  return (
    <>
      <h2 id={titleId} className="text-lg font-semibold">
        Kill switch
      </h2>
      <p className="mt-1 text-sm text-dim" data-testid="killswitch-current">
        Agora: <strong className="text-text">{LEVEL_LABEL[current]}</strong>.{' '}
        {LEVEL_DETAIL[current]}
      </p>

      {requested !== null && requested <= current ? (
        <p data-testid="killswitch-requested-note" className="mt-2 text-sm">
          Você pediu &quot;{LEVEL_LABEL[requested]}&quot;, mas o kill switch já está em &quot;
          {LEVEL_LABEL[current]}&quot;: não há o que subir.
        </p>
      ) : null}

      <label htmlFor={reasonId} className="mt-4 block text-sm font-medium">
        Motivo <span className="font-normal text-dim">(fica registrado no Ledger)</span>
      </label>
      <input
        id={reasonId}
        data-testid="killswitch-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={500}
        className="mt-1 h-10 w-full rounded-(--radius-control) border border-border bg-bg px-3 text-sm"
      />

      {raise.length > 0 ? (
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Subir o nível (imediato)</legend>
          <div className="mt-2 grid gap-2">
            {raise.map((target) => (
              <div key={target} className="flex gap-2">
                <Button
                  variant={armed === target ? 'danger' : 'secondary'}
                  className="flex-1 justify-start"
                  data-testid={`killswitch-raise-${target}`}
                  aria-pressed={armed === target}
                  disabled={change.isPending}
                  onClick={() => setArmed(armed === target ? null : target)}
                >
                  {target} · {LEVEL_LABEL[target]}
                </Button>
                {armed === target ? (
                  <Button
                    variant="danger"
                    data-testid="killswitch-confirm"
                    disabled={!reasonOk || change.isPending}
                    onClick={() => change.mutate(target)}
                  >
                    Confirmar
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
          {armed !== null ? <p className="mt-2 text-xs text-dim">{LEVEL_DETAIL[armed]}</p> : null}
        </fieldset>
      ) : null}

      {lower.length > 0 ? (
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Baixar o nível (pede a sua passkey)</legend>
          <p className="mt-1 text-xs text-dim">
            Troque o motivo acima por por que é seguro voltar. A biometria do aparelho confirma.
          </p>
          {stale ? (
            <p data-testid="killswitch-stale-note" className="mt-1 text-xs text-attention">
              Sem a conexão em tempo real o nível pode estar desatualizado: esperar a conexão voltar
              é mais seguro do que baixar às cegas.
            </p>
          ) : null}
          <div className="mt-2 grid gap-2">
            {lower.map((target) => (
              <Button
                key={target}
                variant="secondary"
                className="justify-start"
                data-testid={`killswitch-lower-${target}`}
                disabled={
                  !reasonOk || change.isPending || stale || reason.trim() === DEFAULT_RAISE_REASON
                }
                onClick={() => change.mutate(target)}
              >
                <Fingerprint aria-hidden className="size-4" />
                {target === 0
                  ? 'Voltar ao normal'
                  : `Baixar para ${target} · ${LEVEL_LABEL[target]}`}
              </Button>
            ))}
          </div>
        </fieldset>
      ) : null}

      {error ? (
        <p role="alert" data-testid="killswitch-error" className="mt-3 text-sm text-attention">
          {error}
        </p>
      ) : null}

      <div className="mt-5 flex justify-end">
        <Button variant="ghost" data-testid="killswitch-close" onClick={onClose}>
          Fechar
        </Button>
      </div>
    </>
  );
}
