// @vitest-environment jsdom
/** Ajustes → Atualizar e Saúde (M11, T-1114; ADR-051): versões, botão, andamento, resultado, métricas, processos e avisos. */
import type { SystemStatus } from '@homefy/contracts/system';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HealthPanel } from '@/components/settings/HealthPanel';
import { UpdatePanel } from '@/components/settings/UpdatePanel';
import { renderWithQuery } from './support';

const GB = 1024 ** 3;
const status = (over: Partial<SystemStatus> = {}): SystemStatus => ({
  current: '2026.10.28.1',
  available: '2026.10.29.2',
  updateAvailable: true,
  updaterOnline: true,
  updaterSeenAt: '2026-10-29T12:00:00Z',
  update: null,
  health: {
    sampledAt: '2026-10-29T12:00:00Z',
    cpuPct: 37.4,
    memUsedBytes: 3 * GB,
    memTotalBytes: 8 * GB,
    diskUsedBytes: 20 * GB,
    diskTotalBytes: 100 * GB,
    processes: [
      { name: 'alfred-api', state: 'healthy' },
      { name: 'alfred-agents', state: 'restarting' },
    ],
    lastBackup: {
      ref: '20261029T030000Z-diaria.dump',
      at: '2026-10-29T03:00:00Z',
      bytes: 5 * 1024 ** 2,
    },
  },
  warnings: [],
  integrations: [],
  thresholds: { cpuPct: 80, diskPct: 80, minutes: 60 },
  ...over,
});

describe('UpdatePanel', () => {
  // "Verificar agora" (G-203).
  it('oferece "Verificar agora" e diz a cadência quando o dono nunca pediu', () => {
    renderWithQuery(<UpdatePanel status={status({ updateAvailable: false })} />);
    expect(screen.getByTestId('update-check')).toHaveTextContent('Verificar agora');
    expect(screen.getByTestId('update-check-note')).toHaveTextContent('a cada 30 min');
  });

  it('sem leitura do canal não afirma "versão mais nova"', () => {
    renderWithQuery(<UpdatePanel status={status({ available: null, updateAvailable: false })} />);
    expect(screen.getByTestId('update-none')).toHaveTextContent('Ainda não conferi');
  });

  it('conferindo: o botão trava; conferência que falhou diz que não conseguiu', () => {
    const now = new Date().toISOString();
    const { unmount } = renderWithQuery(
      <UpdatePanel
        status={status({
          updateAvailable: false,
          channelCheck: { requestedAt: now, doneAt: null, ok: false },
        })}
      />,
    );
    expect(screen.getByTestId('update-check')).toBeDisabled();
    expect(screen.getByTestId('update-check')).toHaveTextContent('Conferindo');
    unmount();
    renderWithQuery(
      <UpdatePanel
        status={status({
          updateAvailable: false,
          channelCheck: { requestedAt: now, doneAt: now, ok: false },
        })}
      />,
    );
    expect(screen.getByTestId('update-check-note')).toHaveTextContent('Não consegui conferir');
  });

  it('mostra no ar e disponível, e o botão com a versão', () => {
    renderWithQuery(<UpdatePanel status={status()} />);
    expect(screen.getByTestId('version-current')).toHaveTextContent('2026.10.28.1');
    expect(screen.getByTestId('version-available')).toHaveTextContent('2026.10.29.2');
    expect(screen.getByTestId('update-start')).toHaveTextContent('Atualizar para 2026.10.29.2');
  });

  it('na versão mais nova: sem botão', () => {
    renderWithQuery(
      <UpdatePanel status={status({ updateAvailable: false, available: '2026.10.28.1' })} />,
    );
    expect(screen.queryByTestId('update-start')).toBeNull();
    expect(screen.getByTestId('update-none')).toHaveTextContent('versão mais nova');
  });

  it('atualizador fora do ar: sem botão, com o motivo (INV-011)', () => {
    renderWithQuery(<UpdatePanel status={status({ updaterOnline: false })} />);
    expect(screen.queryByTestId('update-start')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('não responde');
  });

  it('em andamento: as etapas, sem botão', () => {
    renderWithQuery(
      <UpdatePanel
        status={status({
          update: {
            id: '0197a5c0-0000-7000-8000-0000000000d1',
            fromVersion: '2026.10.28.1',
            targetVersion: '2026.10.29.2',
            status: 'running',
            phase: 'migrate',
            message: null,
            backupRef: null,
            requestedAt: '2026-10-29T12:00:00Z',
            startedAt: '2026-10-29T12:00:01Z',
            finishedAt: null,
          },
        })}
      />,
    );
    expect(screen.queryByTestId('update-start')).toBeNull();
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Migrar');
  });

  it('voltou para a anterior: o selo e a frase do Alfred', () => {
    renderWithQuery(
      <UpdatePanel
        status={status({
          updateAvailable: true,
          update: {
            id: '0197a5c0-0000-7000-8000-0000000000d1',
            fromVersion: '2026.10.28.1',
            targetVersion: '2026.10.29.2',
            status: 'rolled_back',
            phase: 'rollback',
            message:
              'A versão nova não ficou saudável em 3 min. O sistema segue na versão 2026.10.28.1.',
            backupRef: '20261029T120000Z-antes-de-2026.10.29.2.dump',
            requestedAt: '2026-10-29T12:00:00Z',
            startedAt: '2026-10-29T12:00:01Z',
            finishedAt: '2026-10-29T12:04:00Z',
          },
        })}
      />,
    );
    expect(screen.getByTestId('update-result')).toHaveTextContent('Voltou para a anterior');
    expect(screen.getByTestId('update-message')).toHaveTextContent('segue na versão 2026.10.28.1');
  });
});

describe('HealthPanel', () => {
  it('CPU, memória, disco, último backup e processos com ícone e texto', () => {
    renderWithQuery(<HealthPanel status={status()} />);
    expect(screen.getByTestId('health-cpu')).toHaveTextContent('37%');
    expect(screen.getByTestId('health-memory')).toHaveTextContent('38%');
    expect(screen.getByTestId('health-disk')).toHaveTextContent('20%');
    expect(screen.getByTestId('health-backup')).toHaveTextContent('Última cópia do banco');
    expect(screen.getByTestId('health-processes')).toHaveTextContent('alfred-agents · reiniciando');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('aviso sustentado: CPU acima do limite há mais de 1 h recomenda subir de plano', () => {
    renderWithQuery(
      <HealthPanel status={status({ warnings: [{ kind: 'cpu', pct: 91, minutes: 75 }] })} />,
    );
    expect(screen.getByTestId('health-warning-cpu')).toHaveTextContent(
      'CPU acima de 80% há 75 min',
    );
  });

  it('sem leitura ainda', () => {
    renderWithQuery(<HealthPanel status={status({ health: null })} />);
    expect(screen.getByTestId('health-empty')).toBeInTheDocument();
  });

  it('ADR-053: cada processo diz o que ligou e o que falta, com o caminho para Conexões, mesmo sem leitura da máquina', () => {
    renderWithQuery(
      <HealthPanel
        status={status({
          health: null,
          integrations: [
            {
              process: 'alfred-executor',
              startedAt: '2026-10-29T10:00:00Z',
              loadedAt: '2026-10-29T10:05:00Z',
              reloads: 1,
              integrations: [
                {
                  integration: 'shopify',
                  state: 'off',
                  simulated: false,
                  missing: ['shopify.token_write', 'shopify.shop_domain'],
                  detail: 'Falta conectar em Conexões.',
                },
                {
                  integration: 'whatsapp',
                  state: 'on',
                  simulated: false,
                  missing: [],
                  detail: null,
                },
              ],
            },
          ],
        })}
      />,
    );
    const executor = screen.getByTestId('integrations-alfred-executor');
    expect(executor).toHaveTextContent('Executor');
    expect(executor).toHaveTextContent('recarregou 1 vez');
    expect(executor).toHaveTextContent('sem reiniciar');
    expect(screen.getByTestId('integration-alfred-executor-shopify')).toHaveTextContent(
      'Loja (Shopify) · não conectado',
    );
    expect(screen.getByTestId('integration-alfred-executor-shopify')).toHaveTextContent(
      'Falta em Conexões: Shopify.',
    );
    expect(screen.getByRole('link', { name: 'Conexões' })).toHaveAttribute('href', '/conexoes');
    expect(screen.getByTestId('integration-alfred-executor-whatsapp')).toHaveTextContent(
      'WhatsApp (envio) · conectado',
    );
  });
});
