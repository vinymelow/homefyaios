'use client';

import type { StudioAgentItem } from '@homefy/contracts/studio';
import { Bot, ChevronRight, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { formatMicroUsd } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { STATUS_LABEL, useAgents, useCreateAgent } from '@/lib/studio';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { RequestBox } from './RequestBox';
import { BuildRequestCard, PendingRevisions } from './RevisionCards';

/**
 * A tela Agentes (M11; ADR-049 §6 e §7; T-1108, T-1109): um cartão por agente (os do pacote, A0 a A10, e os que você criou). Cada cartão abre a
 * ficha. "Criar agente" vai ao Instrutor, que escreve o agente; ele volta aqui como cartão "Criar este agente?". Nada muda sem você aprovar.
 */
export function AgentsHome() {
  const agents = useAgents();
  const stale = useJarvisStore(selectIsStale);
  const create = useCreateAgent();
  const [creating, setCreating] = useState(false);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Sistema"
        title="Agentes"
        description="Quem faz o quê, com quais ferramentas. Peça mudança por texto ou voz: você aprova cada uma."
        actions={
          <Button
            variant={creating ? 'secondary' : 'primary'}
            data-testid="create-open"
            aria-expanded={creating}
            onClick={() => setCreating((open) => !open)}
          >
            {creating ? (
              <X aria-hidden className="size-4" />
            ) : (
              <Plus aria-hidden className="size-4" />
            )}
            {creating ? 'Fechar' : 'Criar agente'}
          </Button>
        }
      />
      {stale ? <StaleBanner /> : null}

      {creating ? (
        <section
          aria-label="Criar agente"
          className="rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
        >
          <RequestBox
            label="O que o agente novo faz"
            hint="Ele só lê (calendário, ofertas, devolução, catálogo) e responde quando você pede. Escrever, publicar ou rodar sozinho precisa de código."
            placeholder="Ex.: um agente que resume as ofertas ativas e a fase do calendário"
            sendLabel="Pedir ao Instrutor"
            testId="create"
            mutation={create}
            disabled={stale}
          />
        </section>
      ) : null}

      {agents.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="agents-loading">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-36 w-full" />
          ))}
        </div>
      ) : agents.isError ? (
        <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
      ) : (
        <>
          <PendingRevisions
            revisions={agents.data.pendingCreates}
            disabled={stale}
            label="Agentes novos esperando você"
          />
          {agents.data.buildRequests.length > 0 ? (
            <section aria-labelledby="construcao" className="flex flex-col gap-3">
              <h2 id="construcao" className="text-base font-medium">
                Pedidos que precisam de código
              </h2>
              {agents.data.buildRequests.map((b) => (
                <BuildRequestCard key={b.id} request={b} />
              ))}
            </section>
          ) : null}
          <ul data-testid="agents-grid" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {agents.data.items.map((agent) => (
              <li key={agent.id}>
                <AgentCard agent={agent} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function AgentCard({ agent }: { agent: StudioAgentItem }) {
  const active = agent.status === 'active';
  return (
    <Link
      href={`/agentes/${agent.id}`}
      data-testid={`agent-card-${agent.id}`}
      className="group flex h-full flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card transition-colors duration-(--motion-ui) hover:border-accent-border"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-bg text-accent"
        >
          <Bot className="size-5" strokeWidth={1.7} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="num text-xs font-semibold text-dim">{agent.id}</p>
          <p className="truncate font-semibold">{agent.name}</p>
        </div>
        <span
          className={pillClass(active ? 'ok' : 'neutral')}
          data-testid={`agent-status-${agent.id}`}
        >
          {STATUS_LABEL[agent.status]}
        </span>
      </div>
      <p className="line-clamp-3 text-sm text-dim">{agent.summary}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dim">
        {agent.pending > 0 ? (
          <span className={pillClass('info')}>
            {agent.pending === 1 ? '1 esperando você' : `${agent.pending} esperando você`}
          </span>
        ) : null}
        <span>{agent.lessons === 1 ? '1 lição' : `${agent.lessons} lições`}</span>
        <span className="num">{formatMicroUsd(agent.cost.costUsdMicros30d)} em 30 dias</span>
        {agent.origin === 'custom' ? <span>criado por você</span> : null}
        <ChevronRight
          aria-hidden
          className="ml-auto size-4 transition-transform duration-(--motion-ui) group-hover:translate-x-0.5"
        />
      </div>
    </Link>
  );
}
