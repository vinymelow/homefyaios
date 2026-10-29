/**
 * O updater de verdade contra um `docker` FALSO (um script que anota os argumentos): o que ele manda ao Docker e o que grava na pasta da
 * instalação. Nada de daemon aqui (ADR-051; T-1114).
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noopLogger } from '../../src/lib/logger';
import { DockerComposeOps, parseDockerPs } from '../../src/system/docker-ops';

function fakeDocker(): { dir: string; bin: string; calls: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'homefy-'));
  const log = join(dir, 'docker.log');
  const bin = join(dir, 'docker');
  writeFileSync(
    bin,
    [
      '#!/bin/sh',
      `printf '%s\\n' "$*" >> '${log}'`,
      'case "$1 $2" in',
      '  "create "*) echo cafe0001 ;;',
      '  "image inspect") echo 2026.10.29.7 ;;',
      'esac',
      'case "$*" in',
      '  *"pg_dump"*) printf "PGDMP-fake" ;;',
      '  *"config --services"*) printf "postgres\\nalfred-api\\njarvis\\nalfred-updater\\n" ;;',
      'esac',
      'exit 0',
      '',
    ].join('\n'),
  );
  chmodSync(bin, 0o755);
  return {
    dir,
    bin,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
  };
}

const opsFor = (f: ReturnType<typeof fakeDocker>) =>
  new DockerComposeOps({
    dir: f.dir,
    repo: 'ghcr.io/vinymelow',
    channel: 'stable',
    project: 'homefy',
    logger: noopLogger,
    docker: f.bin,
    now: () => new Date('2026-10-29T12:00:00Z'),
  });

describe('DockerComposeOps', () => {
  it('as camadas do Compose da VPS, com os arquivos da máquina e da versão', () => {
    const f = fakeDocker();
    const args = opsFor(f).composeArgs('2026.10.29.7');
    expect(args.slice(0, 3)).toEqual(['compose', '--project-name', 'homefy']);
    expect(args).toContain(join(f.dir, 'releases', '2026.10.29.7', 'release.env'));
    expect(args.filter((a) => a === '-f')).toHaveLength(3);
    expect(args.at(-1)).toBe(join(f.dir, 'compose.resources.yml'));
  });

  it('a versão publicada vem do rótulo da imagem do canal', async () => {
    const f = fakeDocker();
    expect(await opsFor(f).checkAvailable()).toBe('2026.10.29.7');
    expect(f.calls()[0]).toBe('pull --quiet ghcr.io/vinymelow/alfred:stable');
  });

  it('preparar: baixa as 4 imagens, tira o pacote da imagem e completa os segredos sem rede', async () => {
    const f = fakeDocker();
    await opsFor(f).prepare('2026.10.29.7');
    const calls = f.calls();
    for (const name of ['alfred', 'alfred-executor', 'alfred-updater', 'jarvis']) {
      expect(calls).toContain(`pull --quiet ghcr.io/vinymelow/${name}:2026.10.29.7`);
    }
    expect(calls).toContain(`cp cafe0001:/app/infra ${join(f.dir, 'releases', '2026.10.29.7')}`);
    expect(calls).toContain('rm -f cafe0001');
    const secrets = calls.find((c) => c.includes('init-secrets.mjs'));
    expect(secrets).toContain('--network none');
    expect(secrets).toContain('--profile vps');
    const release = readFileSync(join(f.dir, 'releases', '2026.10.29.7', 'release.env'), 'utf8');
    expect(release).toContain('ALFRED_IMAGE=ghcr.io/vinymelow/alfred:2026.10.29.7');
    expect(release).toContain('HOMEFY_VERSION=2026.10.29.7');
  });

  it('recusa preparar o que não é uma publicação', async () => {
    const f = fakeDocker();
    await expect(opsFor(f).prepare('latest')).rejects.toThrow();
    expect(f.calls()).toEqual([]);
  });

  it('a cópia do banco vai para a pasta de cópias, 0600, e vira a última', async () => {
    const f = fakeDocker();
    const ops = opsFor(f);
    const made = await ops.backup('antes-de-2026.10.29.7');
    expect(made.ref).toBe('20261029T120000Z-antes-de-2026.10.29.7.dump');
    const file = join(f.dir, 'backups', made.ref);
    expect(readFileSync(file, 'utf8')).toBe('PGDMP-fake');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await ops.lastBackup())?.ref).toBe(made.ref);
  });

  it('subir não recria o próprio updater; a troca dele é por um auxiliar sem rede', async () => {
    const f = fakeDocker();
    const ops = opsFor(f);
    await ops.up('2026.10.29.7');
    const up = f.calls().find((c) => c.includes(' up -d'));
    expect(up).toMatch(/up -d --remove-orphans postgres alfred-api jarvis$/);
    await ops.handOff('2026.10.29.7');
    const hand = f.calls().at(-1) as string;
    expect(hand).toContain('--network none');
    expect(hand).toContain('ghcr.io/vinymelow/alfred-updater:2026.10.29.7');
    expect(hand).toMatch(/up -d --no-deps alfred-updater$/);
  });

  it('gravar a versão no ar guarda a anterior para a volta', async () => {
    const f = fakeDocker();
    const ops = opsFor(f);
    expect(await ops.currentVersion()).toBe('local');
    await ops.commit('2026.10.29.7', '2026.10.28.1');
    expect(await ops.currentVersion()).toBe('2026.10.29.7');
    expect(readFileSync(join(f.dir, 'state', 'previous'), 'utf8').trim()).toBe('2026.10.28.1');
  });
});

describe('docker ps → processos', () => {
  it('lê o estado e a saúde de cada serviço; ignora o migrate e os avulsos', () => {
    const line = (service: string, state: string, status: string, extra = '') =>
      JSON.stringify({
        Labels: `com.docker.compose.project=homefy,com.docker.compose.service=${service}${extra}`,
        State: state,
        Status: status,
      });
    const out = [
      line('alfred-api', 'running', 'Up 3 minutes (healthy)'),
      line('jarvis', 'running', 'Up 3 minutes (unhealthy)'),
      line('alfred-agents', 'restarting', 'Restarting (1) 5 seconds ago'),
      line('alfred-scheduler', 'running', 'Up 10 seconds'),
      line('postgres', 'running', 'Up 2 seconds (health: starting)'),
      line('migrate', 'exited', 'Exited (0) 3 minutes ago'),
      line('alfred-api', 'exited', 'Exited (0)', ',com.docker.compose.oneoff=True'),
      'não é json',
    ].join('\n');
    expect(parseDockerPs(out)).toEqual([
      { name: 'alfred-agents', state: 'restarting' },
      { name: 'alfred-api', state: 'healthy' },
      { name: 'alfred-scheduler', state: 'running' },
      { name: 'jarvis', state: 'unhealthy' },
      { name: 'postgres', state: 'starting' },
    ]);
  });
});
