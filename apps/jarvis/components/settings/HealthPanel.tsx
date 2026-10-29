'use client';

import {
  INTEGRATION_LABELS,
  type ProcessIntegrations,
  type ProcessState,
  type SystemStatus,
} from '@homefy/contracts/system';
import { CircleAlert, Cpu, Database, HardDrive, MemoryStick, Plug } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { serviceLabel } from '@/lib/credentials';
import { formatDateTime } from '@/lib/format';
import { formatBytes, percent } from '@/lib/system';
import { pillClass, type Tone } from '../ui/badges';

const STATE: Record<ProcessState, { label: string; tone: Tone }> = {
  healthy: { label: 'saudável', tone: 'ok' },
  running: { label: 'rodando', tone: 'ok' },
  starting: { label: 'subindo', tone: 'info' },
  unhealthy: { label: 'com problema', tone: 'danger' },
  restarting: { label: 'reiniciando', tone: 'warn' },
  exited: { label: 'parado', tone: 'danger' },
  missing: { label: 'ausente', tone: 'danger' },
};

/**
 * Saúde da VPS (ADR-051 ponto 3): CPU, memória, disco, a última cópia do banco e o estado de cada processo, lidos pelo updater a cada minuto.
 * Aviso quando CPU ou disco passam do limite por mais que o prazo (configuração do `alfred-api`): aí a recomendação é subir de plano.
 */
export function HealthPanel({ status }: { status: SystemStatus }) {
  const health = status.health;
  return (
    <section
      id="saude"
      aria-labelledby="health-title"
      data-testid="health-panel"
      className="rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <h2 id="health-title" className="mb-3 text-sm font-medium text-dim">
        Saúde
      </h2>
      {status.warnings.map((w) => (
        <p
          key={w.kind}
          role="alert"
          data-testid={`health-warning-${w.kind}`}
          className="mb-3 flex items-start gap-2 rounded-(--radius-control) bg-attention-bg p-3 text-sm text-attention"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {w.kind === 'cpu' ? 'CPU' : 'Disco'} acima de{' '}
          {w.kind === 'cpu' ? status.thresholds.cpuPct : status.thresholds.diskPct}% há {w.minutes}{' '}
          min. Recomendo subir de plano (KVM 4).
        </p>
      ))}
      {health === null ? (
        <p className="text-sm text-dim" data-testid="health-empty">
          Sem leitura ainda. O atualizador lê a máquina a cada minuto.
        </p>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <Metric
              icon={<Cpu aria-hidden className="size-4 text-dim" />}
              label="CPU"
              value={`${Math.round(health.cpuPct)}%`}
              testId="health-cpu"
            />
            <Metric
              icon={<MemoryStick aria-hidden className="size-4 text-dim" />}
              label="Memória"
              value={`${percent(health.memUsedBytes, health.memTotalBytes)}%`}
              detail={`${formatBytes(health.memUsedBytes)} de ${formatBytes(health.memTotalBytes)}`}
              testId="health-memory"
            />
            <Metric
              icon={<HardDrive aria-hidden className="size-4 text-dim" />}
              label="Disco"
              value={`${percent(health.diskUsedBytes, health.diskTotalBytes)}%`}
              detail={`${formatBytes(health.diskUsedBytes)} de ${formatBytes(health.diskTotalBytes)}`}
              testId="health-disk"
            />
          </ul>
          <p className="mt-3 flex items-center gap-2 text-sm" data-testid="health-backup">
            <Database aria-hidden className="size-4 text-dim" />
            {health.lastBackup === null
              ? 'Nenhuma cópia do banco ainda.'
              : `Última cópia do banco: ${formatDateTime(health.lastBackup.at)} (${formatBytes(health.lastBackup.bytes)})`}
          </p>
          <ul
            className="mt-3 flex flex-wrap gap-2"
            aria-label="Processos"
            data-testid="health-processes"
          >
            {health.processes.map((p) => (
              <li key={p.name} className={pillClass(STATE[p.state].tone)} data-state={p.state}>
                {p.name} · {STATE[p.state].label}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-dim">
            Lido {formatDateTime(health.sampledAt)}. Aviso: CPU ou disco acima de{' '}
            {status.thresholds.cpuPct}% por mais de {status.thresholds.minutes} min.
          </p>
        </>
      )}
      <Integrations processes={status.integrations} />
    </section>
  );
}

const PROCESS_LABEL: Record<ProcessIntegrations['process'], string> = {
  'alfred-api': 'API',
  'alfred-scheduler': 'Agendador',
  'alfred-agents': 'Agentes',
  'alfred-executor': 'Executor',
};

/**
 * O que cada processo ligou (ADR-053): sem credencial o processo sobe e a integração fica "não conectado", com o que falta e o caminho para
 * Conexões. Ao salvar lá, o processo recarrega sozinho (o contador de recargas sobe; o horário de subida não muda: não reiniciou).
 */
function Integrations({ processes }: { processes: SystemStatus['integrations'] }) {
  if (processes.length === 0) return null;
  return (
    <div className="mt-4 flex flex-col gap-3" data-testid="health-integrations">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <Plug aria-hidden className="size-4 text-dim" />
        Integrações
      </h3>
      {processes.map((p) => (
        <div
          key={p.process}
          className="rounded-(--radius-control) border border-border p-3"
          data-testid={`integrations-${p.process}`}
          data-reloads={p.reloads}
          data-started-at={p.startedAt}
        >
          <p className="text-sm font-medium">
            {PROCESS_LABEL[p.process]}{' '}
            <span className="text-xs font-normal text-dim">
              · no ar desde {formatDateTime(p.startedAt)}
              {p.reloads > 0
                ? ` · recarregou ${p.reloads} ${p.reloads === 1 ? 'vez' : 'vezes'} (última ${formatDateTime(p.loadedAt)}), sem reiniciar`
                : ''}
            </span>
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {p.integrations.map((i) => (
              <li
                key={i.integration}
                className="flex flex-wrap items-center gap-2 text-sm"
                data-testid={`integration-${p.process}-${i.integration}`}
                data-state={i.state}
              >
                <span className={pillClass(i.state === 'on' ? 'ok' : 'warn')}>
                  {INTEGRATION_LABELS[i.integration]} ·{' '}
                  {i.state === 'on'
                    ? i.simulated
                      ? 'conectado (falso)'
                      : 'conectado'
                    : 'não conectado'}
                </span>
                {i.state === 'off' ? (
                  <span className="text-xs text-dim">
                    {i.missing.length > 0 ? (
                      <>
                        Falta em{' '}
                        <Link href="/conexoes" className="underline">
                          Conexões
                        </Link>
                        :{' '}
                        {[
                          ...new Set(i.missing.map((m) => serviceLabel(m.split('.')[0] ?? m))),
                        ].join(', ')}
                        .
                      </>
                    ) : null}{' '}
                    {i.detail}
                  </span>
                ) : i.detail !== null && !i.simulated ? (
                  <span className="text-xs text-dim">{i.detail}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Metric({
  icon,
  label,
  value,
  detail,
  testId,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail?: string;
  testId: string;
}) {
  return (
    <li className="rounded-(--radius-control) border border-border p-3" data-testid={testId}>
      <p className="flex items-center gap-2 text-dim">
        {icon}
        {label}
      </p>
      <p className="num mt-1 text-lg font-semibold">{value}</p>
      {detail ? <p className="text-xs text-dim">{detail}</p> : null}
    </li>
  );
}
