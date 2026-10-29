/**
 * T-1118 (ADR-053 ponto 4): o processo RECARREGA sem reiniciar. O `alfred-agents` de verdade, como processo, sobe com os agentes DESLIGADOS
 * (falta a chave em Conexões; `CONNECTIONS_REQUIRED=1` faz os conectores falsos exigirem a credencial como na produção), relata isso em
 * `process_integrations`, e quando o dono conecta a chave pelo cofre ele recarrega NO MESMO PROCESSO (o mesmo PID, `started_at` igual,
 * `reloads` 1) com os agentes ligados, e roda a tarefa que esperava na fila. Revogar desliga de novo, também sem reiniciar (INV-011).
 */
import { findCredentialSlot } from '@homefy/contracts';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CredentialVault } from '../src/credentials/vault-store';
import { generateVaultKeyPair } from '../src/security/vault';
import { createRig, startRun, type Rig } from './orchestrator/rig';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.agents.ts', import.meta.url));
/** Uma chave de mentira sorteada a cada execução (nada fixo no arquivo, INV-008). */
const KEY = ['chave', 'falsa', randomBytes(16).toString('hex')].join('-');

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

interface Row {
  state: string;
  missing: string[];
  started_at: Date;
  reloads: number;
}

describe('recarga sem reiniciar (ADR-053)', () => {
  it('sem a chave: sobe desligado; a chave chega pelo cofre: liga no mesmo processo e roda o que esperava; revogada: desliga de novo', async () => {
    rig = await createRig();
    const keys = generateVaultKeyPair();
    const vault = new CredentialVault({
      pool: rig.db.pool('api_rw'),
      publicKeys: { agents: keys.publicKey },
    });
    const slot = findCredentialSlot('anthropic', 'api_key');
    if (slot === null) throw new Error('o catálogo perdeu a chave da Anthropic');
    const anthropic = async (): Promise<Row | undefined> =>
      (
        await rig?.db.pool('api_rw').query<Row>(
          `SELECT state, missing, started_at, reloads FROM process_integrations
              WHERE process = 'alfred-agents' AND integration = 'anthropic'`,
        )
      )?.rows[0];

    const r = startProcess(ENTRY, {
      DATABASE_URL: rig.db.url('agents_rw'),
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      CONNECTIONS_REQUIRED: '1',
      VAULT_PRIVATE_KEY_AGENTS: keys.privateKey,
      VAULT_WATCH_SECONDS: '2',
    });
    try {
      await waitFor('subir degradado', async () => r.stdout().includes('alfred-agents no ar'), {
        timeoutMs: 30_000,
        everyMs: 100,
      });
      expect(r.stdout()).toContain('falta a chave da Anthropic em Conexões');
      const before = await anthropic();
      expect(before).toMatchObject({ state: 'off', missing: ['anthropic.api_key'], reloads: 0 });

      // Uma tarefa entra enquanto os agentes estão desligados: ela ESPERA (nada roda sem modelo).
      const { productId } = await startRun(rig, {
        intake: { sourceUrl: 'https://supplier.example/item/rack', notes: '', unitCostCents: 610 },
      });

      // O dono conecta a chave em Conexões (a API cifra para o processo dos agentes).
      await vault.put(slot, KEY);
      const on = await waitFor(
        'recarregar com a chave',
        async () => {
          const row = await anthropic();
          return row?.state === 'on' ? row : undefined;
        },
        { timeoutMs: 30_000, everyMs: 200 },
      );
      expect(on.reloads).toBe(1);
      expect(on.started_at.toISOString()).toBe(before?.started_at.toISOString());
      expect(r.child.exitCode).toBeNull(); // o mesmo processo: não reiniciou
      expect(r.stdout()).toContain('recarregado: as credenciais novas valem (sem reiniciar)');

      // A tarefa que esperava roda agora.
      const task = await waitFor(
        'a tarefa que esperava rodar',
        async () => {
          const { rows } = (await rig?.admin.query<{ status: string }>(
            `SELECT status FROM agent_tasks WHERE product_id = $1 AND status <> 'running'`,
            [productId],
          )) ?? { rows: [] };
          return rows[0];
        },
        { timeoutMs: 40_000, everyMs: 200 },
      );
      expect(task).toEqual({ status: 'succeeded' });

      // Revogar derruba a integração de imediato, também sem reiniciar (INV-011).
      await vault.revoke(slot);
      const off = await waitFor(
        'recarregar sem a chave',
        async () => {
          const row = await anthropic();
          return row?.state === 'off' ? row : undefined;
        },
        { timeoutMs: 30_000, everyMs: 200 },
      );
      expect(off.reloads).toBe(2);
      expect(r.child.exitCode).toBeNull();
      expect(r.stdout()).not.toContain(KEY);
      expect(r.stderr()).not.toContain(KEY);
    } finally {
      r.child.kill('SIGTERM');
    }
    expect(await r.exit).toBe(0);
  });
});
