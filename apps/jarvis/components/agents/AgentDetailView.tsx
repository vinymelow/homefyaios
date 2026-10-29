'use client';

import type { StudioAgentDetail, StudioRevision, StudioTask } from '@homefy/contracts/studio';
import {
  ArrowLeft,
  BookOpen,
  Bot,
  CircleOff,
  Coins,
  Fingerprint,
  History,
  Play,
  Power,
  ShieldCheck,
  Undo2,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime, formatMicroUsd } from '@/lib/format';
import { useUndoRevision } from '@/lib/learning';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import {
  REVISION_KIND_LABEL,
  REVISION_STATUS_LABEL,
  STATUS_LABEL,
  useAgent,
  useRequestChange,
  useRunAgent,
  useToggleAgent,
} from '@/lib/studio';
import { pillClass, type Tone } from '../ui/badges';
import { Button } from '../ui/button';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { RequestBox } from './RequestBox';
import { BuildRequestCard, PendingRevisions } from './RevisionCards';

/**
 * A ficha de um agente (M11; ADR-049 §6; T-1108, T-1109): o que faz e quem o aciona, "Pedir mudança" (texto ou voz) e as mudanças esperando você,
 * as ferramentas que ele tem (lidas do código, nunca escritas aqui) e o que não tem, o conhecimento, as lições, o histórico, as últimas entregas e o
 * custo. Num agente que você criou: "Rodar" com uma pergunta. Desativar e reativar pedem a passkey; nada se apaga.
 */
export function AgentDetailView({ id }: { id: string }) {
  const agent = useAgent(id);
  const stale = useJarvisStore(selectIsStale);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4" data-testid="agent-detail">
      <Link
        href="/agentes"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-dim hover:text-text pointer-coarse:min-h-11"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Agentes
      </Link>
      {stale ? <StaleBanner /> : null}
      {agent.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : agent.isError ? (
        <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />
      ) : (
        <Loaded agent={agent.data} stale={stale} />
      )}
    </div>
  );
}

function Card({
  title,
  icon,
  children,
  testId,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <h2 id={headingId} className="flex items-center gap-2 text-base font-medium">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

const ICON = 'size-4 text-dim';

function Loaded({ agent, stale }: { agent: StudioAgentDetail; stale: boolean }) {
  const change = useRequestChange(agent.id);
  const active = agent.status === 'active';
  return (
    <>
      <header className="flex flex-wrap items-start gap-4">
        <span
          aria-hidden
          className="grid size-14 shrink-0 place-items-center rounded-full bg-accent-bg text-accent"
        >
          <Bot className="size-7" strokeWidth={1.6} />
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <p className="num text-[13px] font-semibold text-dim">
            {agent.id} · {agent.origin === 'custom' ? 'criado por você' : 'do pacote'}
          </p>
          <h1
            data-testid="agent-name"
            className="text-[28px] leading-tight font-bold tracking-[-0.02em]"
          >
            {agent.name}
          </h1>
          <p className="mt-1 max-w-[70ch] text-sm" data-testid="agent-summary">
            {agent.summary}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span
            className={pillClass(active ? 'ok' : 'neutral')}
            data-testid="agent-status"
            data-status={agent.status}
          >
            {active ? (
              <ShieldCheck aria-hidden className="size-3.5" />
            ) : (
              <CircleOff aria-hidden className="size-3.5" />
            )}
            {STATUS_LABEL[agent.status]}
            {agent.statusSince ? ` desde ${formatDateTime(agent.statusSince)}` : ''}
          </span>
          <Toggle agent={agent} disabled={stale} />
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card
            title="Pedir mudança"
            icon={<Wrench aria-hidden className={ICON} />}
            testId="agent-request"
          >
            {agent.id === 'A10' ? (
              <p className="text-sm text-dim">
                O Instrutor não muda o próprio papel pela tela: peça ao agente de código.
              </p>
            ) : (
              <RequestBox
                label="O que mudar neste agente"
                hint="O Instrutor escreve a mudança e ela volta aqui como cartão. Ferramenta, teto ou política nova precisam de código."
                placeholder="Ex.: escreva frases mais curtas no resumo para o dono"
                sendLabel="Pedir ao Instrutor"
                testId="request"
                mutation={change}
                disabled={stale}
              />
            )}
          </Card>

          <PendingRevisions revisions={agent.pending} disabled={stale} label="Esperando você" />
          {agent.buildRequests.map((b) => (
            <BuildRequestCard key={b.id} request={b} />
          ))}

          {agent.origin === 'custom' ? <RunBox agent={agent} disabled={stale} /> : null}

          <Card
            title="Últimas entregas"
            icon={<History aria-hidden className={ICON} />}
            testId="agent-tasks"
          >
            {agent.tasks.length === 0 ? (
              <p className="text-sm text-dim">Nenhuma tarefa ainda.</p>
            ) : (
              <ol className="flex flex-col divide-y divide-border">
                {agent.tasks.map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
              </ol>
            )}
          </Card>

          <Card
            title="Lições e mudanças que valem hoje"
            icon={<BookOpen aria-hidden className={ICON} />}
            testId="agent-lessons"
          >
            {agent.lessons.length === 0 ? (
              <p className="text-sm text-dim">Nenhuma. O agente roda com a ficha do repositório.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {agent.lessons.map((r) => (
                  <LessonRow key={r.id} revision={r} disabled={stale} />
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card
            title="Como trabalha"
            icon={<Bot aria-hidden className={ICON} />}
            testId="agent-profile"
          >
            <Field label="Quem aciona">
              <ul className="flex flex-col gap-1">
                {agent.triggers.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </Field>
            <Field label="Entrega">
              {agent.outputContract ?? 'Conversa com você (sem tarefa na app)'}
            </Field>
            {agent.model ? <Field label="Modelo da ficha">{agent.model}</Field> : null}
            <details className="text-sm">
              <summary className="cursor-pointer text-dim">
                Ficha original (o que o modelo lê)
              </summary>
              <p className="num mt-2 text-xs text-dim break-all">{agent.file}</p>
              <p className="mt-1 text-xs break-words whitespace-pre-wrap">{agent.description}</p>
            </details>
          </Card>

          <Card
            title="Ferramentas"
            icon={<Wrench aria-hidden className={ICON} />}
            testId="agent-tools"
          >
            <p className="text-xs text-dim">Lidas do código. Só leitura; a tela não muda isto.</p>
            {agent.tools.length === 0 ? (
              <p className="text-sm text-dim">Nenhuma ferramenta na app.</p>
            ) : (
              <ul className="flex flex-col gap-1.5 text-sm">
                {agent.tools.map((t) => (
                  <li key={t.name} className="flex flex-col">
                    <span>{t.label}</span>
                    <span className="num text-xs text-dim">{t.name}</span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-1 text-sm font-medium">O que não tem</h3>
            <ul data-testid="agent-lacks" className="flex flex-col gap-1 text-sm text-dim">
              {agent.lacks.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Card>

          <Card
            title="Conhecimento"
            icon={<BookOpen aria-hidden className={ICON} />}
            testId="agent-knowledge"
          >
            {agent.skills.length + agent.knowledge.length === 0 ? (
              <p className="text-sm text-dim">Só a própria ficha.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {agent.skills.map((s) => (
                  <li key={`s-${s}`}>
                    <span className="text-dim">Skill </span>
                    <span className="num">{s}</span>
                  </li>
                ))}
                {agent.knowledge.map((k) => (
                  <li key={`k-${k}`} className="num text-xs break-all">
                    {k}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Custo de IA"
            icon={<Coins aria-hidden className={ICON} />}
            testId="agent-cost"
          >
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-dim">30 dias</dt>
              <dd className="num">
                {formatMicroUsd(agent.cost.costUsdMicros30d)} · {agent.cost.tasks30d}{' '}
                {agent.cost.tasks30d === 1 ? 'tarefa' : 'tarefas'}
              </dd>
              <dt className="text-dim">Desde o início</dt>
              <dd className="num">{formatMicroUsd(agent.cost.costUsdMicrosTotal)}</dd>
            </dl>
          </Card>

          <Card
            title="Histórico"
            icon={<History aria-hidden className={ICON} />}
            testId="agent-history"
          >
            {agent.revisions.length === 0 ? (
              <p className="text-sm text-dim">Nenhuma mudança pedida ainda.</p>
            ) : (
              <ol className="flex flex-col gap-2 text-sm">
                {agent.revisions.map((r) => (
                  <li key={r.id} className="flex flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{REVISION_KIND_LABEL[r.kind]}</span>
                      <span className={pillClass(STATUS_TONE[r.status])}>
                        {r.reason === 'regression'
                          ? 'Segurada por um caso de teste'
                          : REVISION_STATUS_LABEL[r.status]}
                      </span>
                      <time dateTime={r.createdAt} className="num text-xs text-dim">
                        {formatDateTime(r.createdAt)}
                      </time>
                    </span>
                    <span className="text-dim break-words">{r.ownerSummary}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

const STATUS_TONE: Record<StudioRevision['status'], Tone> = {
  proposed: 'info',
  applied: 'ok',
  rejected: 'neutral',
  undone: 'neutral',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <span className="text-xs font-semibold text-dim">{label}</span>
      <div>{children}</div>
    </div>
  );
}

/** Desativar (recusado quando um playbook depende do agente, e a tela diz qual) e reativar. Passkey; nada se apaga. */
function Toggle({ agent, disabled }: { agent: StudioAgentDetail; disabled: boolean }) {
  const toggle = useToggleAgent(agent.id);
  const [confirming, setConfirming] = useState(false);
  const active = agent.status === 'active';
  if (active && !agent.disable.allowed) {
    return (
      <p data-testid="disable-refused" className="max-w-xs text-right text-xs text-dim">
        {agent.disable.reason}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      {active && confirming ? (
        <span className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-xs">Para de receber tarefa. Nada se apaga.</span>
          <Button
            size="sm"
            variant="danger"
            data-testid="disable-confirm"
            disabled={disabled || toggle.isPending}
            onClick={() => toggle.mutate('disable', { onSettled: () => setConfirming(false) })}
          >
            <Fingerprint aria-hidden className="size-4" />
            Desativar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            Cancelar
          </Button>
        </span>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          data-testid={active ? 'disable' : 'enable'}
          disabled={disabled || toggle.isPending}
          onClick={() => (active ? setConfirming(true) : toggle.mutate('enable'))}
        >
          {active ? (
            <Power aria-hidden className="size-4" />
          ) : (
            <Fingerprint aria-hidden className="size-4" />
          )}
          {active ? 'Desativar' : 'Reativar'}
        </Button>
      )}
      {toggle.isSuccess ? (
        <p role="status" className="text-xs text-dim" data-testid="toggle-result">
          {toggle.data.detail}
        </p>
      ) : null}
      {toggle.isError ? (
        <p role="alert" className="max-w-xs text-right text-xs text-attention">
          {errorMessage(toggle.error)}
        </p>
      ) : null}
    </div>
  );
}

/** "Rodar" um agente criado por você: a pergunta vai a ele; a resposta aparece em "Últimas entregas". */
function RunBox({ agent, disabled }: { agent: StudioAgentDetail; disabled: boolean }) {
  const run = useRunAgent(agent.id);
  const fieldId = useId();
  const [question, setQuestion] = useState('');
  const trimmed = question.trim();
  const blocked = disabled || !agent.runnable;
  return (
    <Card title="Rodar" icon={<Play aria-hidden className={ICON} />} testId="agent-run">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed.length < 3 || run.isPending || blocked) return;
          run.mutate(trimmed, { onSuccess: () => setQuestion('') });
        }}
      >
        <label htmlFor={fieldId} className="text-sm">
          Sua pergunta
        </label>
        <textarea
          id={fieldId}
          data-testid="run-question"
          value={question}
          maxLength={2_000}
          rows={2}
          onChange={(event) => setQuestion(event.target.value)}
          className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="w-fit"
          data-testid="run-send"
          disabled={blocked || run.isPending || trimmed.length < 3}
        >
          <Play aria-hidden className="size-4" />
          {run.isPending ? 'Enviando…' : 'Rodar'}
        </Button>
        {!agent.runnable ? (
          <p className="text-xs text-dim">Desativado: reative para rodar.</p>
        ) : null}
        {run.isSuccess ? (
          <p role="status" data-testid="run-result" className="text-sm text-dim">
            {run.data.detail}
          </p>
        ) : null}
        {run.isError ? (
          <p role="alert" className="text-sm text-attention">
            {errorMessage(run.error)}
          </p>
        ) : null}
      </form>
    </Card>
  );
}

const TASK_STATUS: Record<StudioTask['status'], { label: string; tone: Tone }> = {
  running: { label: 'Rodando', tone: 'warn' },
  succeeded: { label: 'Pronta', tone: 'ok' },
  invalid_output: { label: 'Saída inválida', tone: 'danger' },
  budget_exceeded: { label: 'Passou do teto', tone: 'danger' },
  error: { label: 'Erro', tone: 'danger' },
};

function TaskRow({ task }: { task: StudioTask }) {
  const status = TASK_STATUS[task.status];
  return (
    <li
      data-testid="agent-task"
      data-status={task.status}
      className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0"
    >
      <span className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{task.label}</span>
        <span className={pillClass(status.tone)}>{status.label}</span>
        <time dateTime={task.createdAt} className="num text-xs text-dim">
          {formatDateTime(task.createdAt)}
        </time>
        {task.costUsdMicros !== null ? (
          <span className="num text-xs text-dim">{formatMicroUsd(task.costUsdMicros)}</span>
        ) : null}
      </span>
      {task.product ? (
        <Link
          href={`/pipeline/${task.product.id}`}
          className="w-fit text-xs text-dim underline-offset-2 hover:underline"
        >
          {task.product.title}
        </Link>
      ) : null}
      {task.question ? (
        <p className="text-xs text-dim break-words">Pergunta: {task.question}</p>
      ) : null}
      {task.note ? (
        <div
          data-testid="agent-task-note"
          className="flex flex-col gap-1 rounded-(--radius-control) bg-surface-2 p-3 text-sm"
        >
          <p className="font-semibold break-words">{task.note.title}</p>
          <ul className="flex flex-col gap-0.5">
            {task.note.owner_note.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
          {task.note.recommendation ? (
            <p className="text-dim break-words">Recomendação: {task.note.recommendation}</p>
          ) : null}
        </div>
      ) : null}
      {task.proposal ? (
        <div
          data-testid="agent-task-proposal"
          className="flex flex-col gap-1 rounded-(--radius-control) bg-surface-2 p-3 text-sm"
        >
          <p className="font-semibold break-words">{task.proposal.title}</p>
          <p className="break-words">{task.proposal.proposal}</p>
          {task.cardCode ? (
            <Link
              href={`/decisions/${task.cardCode}`}
              className="w-fit text-xs underline-offset-2 hover:underline"
            >
              Decidir no cartão #{task.cardCode}
            </Link>
          ) : null}
        </div>
      ) : null}
      {task.error ? <p className="text-xs text-attention break-words">{task.error}</p> : null}
    </li>
  );
}

/** Uma lição ou mudança que vale hoje, com "Desfazer" (passkey; grava a inversa, nada se apaga). */
function LessonRow({ revision, disabled }: { revision: StudioRevision; disabled: boolean }) {
  const undo = useUndoRevision();
  return (
    <li data-testid="agent-lesson" className="flex flex-col gap-1 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{REVISION_KIND_LABEL[revision.kind]}</span>
        {revision.decidedAt ? (
          <time dateTime={revision.decidedAt} className="num text-xs text-dim">
            desde {formatDateTime(revision.decidedAt)}
          </time>
        ) : null}
      </span>
      {revision.rule ? <p className="font-semibold break-words">{revision.rule}</p> : null}
      <p className="text-dim break-words">{revision.ownerSummary}</p>
      <Button
        size="sm"
        variant="ghost"
        className="w-fit"
        disabled={disabled || undo.isPending}
        onClick={() => undo.mutate(revision.id)}
      >
        <Undo2 aria-hidden className="size-4" />
        Desfazer
      </Button>
      {undo.isError ? (
        <p role="alert" className="text-xs text-attention">
          {errorMessage(undo.error)}
        </p>
      ) : null}
    </li>
  );
}
