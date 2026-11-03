/**
 * `infra/install.sh` e `infra/update.sh` (M11; ADR-051; T-1113) de ponta a ponta, SEM tocar na máquina: os programas que eles chamam (docker,
 * tailscale, apt-get, id, getent, chown…) são trocados por falsos num PATH próprio, que anotam cada chamada. O `docker` falso faz o mínimo
 * de verdade: o `cp` do pacote copia a `infra/` do repositório e o `run … init-secrets.mjs` roda o gerador real. Assim o teste prova:
 *   - o que falta nos argumentos é listado de uma vez; o token nunca vai em argumento nem aparece na saída;
 *   - `--dry-run` mostra o plano (Docker, Tailscale, imagens, segredos) e não cria nada;
 *   - a instalação cria segredos 0600/0640, `homefy.env`, os limites da máquina, a versão no ar, e imprime o convite;
 *   - rodar de novo não troca segredo nem pede o token outra vez; outra versão manda usar a tela Atualizar;
 *   - `update.sh` atualiza com cópia do banco e, se a saúde falha, volta à anterior.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './helpers';

const INSTALL = join(REPO_ROOT, 'infra', 'install.sh');
const UPDATE = join(REPO_ROOT, 'infra', 'update.sh');
/** Um token de mentira, montado na hora (nada que pareça segredo fica no arquivo, INV-008). */
const TOKEN = ['ghp', 'TESTE', 'nunca', 'aparece', String(Date.now())].join('_');
const V1 = '2026.10.28.1';
const V2 = '2026.10.29.2';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const temp = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};

/** Um PATH com programas falsos que anotam a chamada em `$FAKE_LOG` (uma linha por chamada). */
function fakeBin(options: { docker?: boolean; tailscale?: boolean } = {}): string {
  const bin = temp('homefy-bin-');
  const write = (name: string, body: string) => {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  };
  const logger = (name: string, extra = '') =>
    `#!/bin/sh\nprintf '%s %s\\n' '${name}' "$*" >> "$FAKE_LOG"\n${extra}\nexit 0\n`;
  write('id', '#!/bin/sh\n[ "$1" = "-u" ] && echo 0 && exit 0\nexec /usr/bin/id "$@"\n');
  write('getent', '#!/bin/sh\necho "docker:x:998:"\n');
  for (const name of [
    'apt-get',
    'systemctl',
    'install',
    'chown',
    'chgrp',
    'sleep',
    'dpkg',
    'curl',
  ]) {
    write(name, logger(name));
  }
  if (options.tailscale) write('tailscale', logger('tailscale'));
  // "Sem Docker": um `docker` que não tem o Compose (o instalador então mostra a instalação pelo repositório oficial).
  if (options.docker === false) write('docker', '#!/bin/sh\nexit 1\n');
  if (options.docker !== false) {
    write(
      'docker',
      `#!${process.execPath}
const { appendFileSync, cpSync, mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
let args = process.argv.slice(2);
let config = null;
if (args[0] === '--config') { config = args[1]; args = args.slice(2); }
appendFileSync(process.env.FAKE_LOG, 'docker ' + args.join(' ') + '\\n');
const has = (s) => args.includes(s);
if (args[0] === '--version') { console.log('Docker version 29.8.2, build fake'); process.exit(0); }
if (args[0] === 'compose' && args[1] === 'version') process.exit(0);
if (args[0] === 'login') {
  const token = readFileSync(0, 'utf8');
  appendFileSync(process.env.FAKE_LOG, 'login-token-length ' + token.length + '\\n');
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ auths: { 'ghcr.io': {} } }));
  process.exit(0);
}
if (args[0] === 'image' && args[1] === 'inspect') { console.log(process.env.FAKE_STABLE || '${V1}'); process.exit(0); }
if (args[0] === 'create') { console.log('cafe0001'); process.exit(0); }
if (args[0] === 'cp') { cpSync(process.env.REPO_INFRA, join(args[2], 'infra'), { recursive: true }); process.exit(0); }
if (args[0] === 'run' && has('/app/infra/scripts/init-secrets.mjs')) {
  let rest = args.slice(args.indexOf('/app/infra/scripts/init-secrets.mjs') + 1);
  const g = rest.indexOf('--group-id');
  if (g >= 0 && process.getuid() !== 0) rest = rest.filter((_, i) => i !== g && i !== g + 1);
  const r = spawnSync(process.execPath, [join(process.env.REPO_INFRA, 'scripts', 'init-secrets.mjs'), ...rest], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
if (args[0] === 'compose') {
  if (has('ps')) {
    const bad = process.env.FAKE_UNHEALTHY === '1';
    for (const s of ['postgres', 'alfred-api', 'jarvis', 'alfred-updater']) {
      console.log(JSON.stringify({ Service: s, State: 'running', Health: bad && s === 'alfred-api' ? 'unhealthy' : 'healthy' }));
    }
    process.exit(0);
  }
  if (has('exec') && has('pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc')) { process.stdout.write('PGDMP-fake'); process.exit(0); }
  if (has('exec') && has('invite')) {
    console.log('Convite de acesso (uso único):\\n    https://hq.example.ts.net/convite#AAAAA-BBBBB-CCCCC-DDDDD-EEEEE-FFFFF');
    process.exit(0);
  }
  process.exit(0);
}
process.exit(0);
`,
    );
  }
  return bin;
}

interface Run {
  status: number | null;
  out: string;
  log: string;
}

function sh(
  script: string,
  args: string[],
  options: { bin: string; input?: string; env?: Record<string, string> },
): Run {
  const log = join(temp('homefy-log-'), 'calls.log');
  writeFileSync(log, '');
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    input: options.input ?? '',
    env: {
      PATH: `${options.bin}:/usr/bin:/bin`,
      HOME: tmpdir(),
      FAKE_LOG: log,
      REPO_INFRA: join(REPO_ROOT, 'infra'),
      HOMEFY_HEALTH_TIMEOUT: '3',
      ...options.env,
    },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, log: readFileSync(log, 'utf8') };
}

const base = (dir: string, version = V1): string[] => [
  '--domain',
  'alfred.homefyshop.online',
  '--email',
  'dono@exemplo.com',
  '--ghcr-user',
  'vinymelow',
  '--version',
  version,
  '--dir',
  dir,
  '--hq-host',
  'homefy.tail1234.ts.net',
  '--skip-checks',
  '--token-stdin',
];

const hashDir = (dir: string): string =>
  createHash('sha256')
    .update(
      readdirSync(dir)
        .sort()
        .map((f) => `${f}:${readFileSync(join(dir, f), 'utf8')}`)
        .join('\n'),
    )
    .digest('hex');

describe('infra/install.sh', () => {
  it('é bash válido, executável, e o update.sh também', () => {
    for (const file of [INSTALL, UPDATE]) {
      expect(spawnSync('bash', ['-n', file]).status, file).toBe(0);
      expect(statSync(file).mode & 0o111, file).not.toBe(0);
    }
  });

  it('lista tudo o que falta de uma vez e sai com 2; não aceita o token em argumento', () => {
    const missing = sh(INSTALL, ['--dry-run'], { bin: fakeBin() });
    expect(missing.status).toBe(2);
    expect(missing.out).toContain('--domain');
    // ADR-053: só o que sobe a interface. Loja, WhatsApp e o alerta de VPS são na tela Conexões; o e-mail é opcional.
    for (const flag of ['--email', '--whatsapp', '--shop', '--healthchecks-url']) {
      expect(missing.out).not.toContain(flag);
    }
    for (const flag of ['--whatsapp', '--shop', '--healthchecks-url']) {
      const refused = sh(INSTALL, ['--domain', 'alfred.homefyshop.online', flag, 'x'], {
        bin: fakeBin(),
      });
      expect(refused.status, flag).not.toBe(0);
      expect(refused.out, flag).toContain('Conexões');
    }
    const token = sh(INSTALL, ['--token', TOKEN], { bin: fakeBin() });
    expect(token.status).not.toBe(0);
    expect(token.out).toContain('opção desconhecida');
  });

  it('--dry-run numa máquina sem Docker nem Tailscale: mostra o plano e não cria nada', () => {
    const dir = join(temp('homefy-dry-'), 'opt-homefy');
    const r = sh(
      INSTALL,
      [
        ...base(dir).filter((a) => a !== '--hq-host' && a !== 'homefy.tail1234.ts.net'),
        '--dry-run',
      ],
      { bin: fakeBin({ docker: false }), input: TOKEN },
    );
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('Modo --dry-run');
    expect(r.out).toContain('docker-ce docker-ce-cli containerd.io');
    expect(r.out).toContain('tailscale.com/install.sh');
    expect(r.out).toContain(`ghcr.io/vinymelow/alfred-updater:${V1}`);
    expect(r.out).toContain('init-secrets.mjs --profile vps');
    expect(r.out).toContain('mem_limit');
    expect(r.out).not.toContain(TOKEN);
    // nenhum programa que muda a máquina foi chamado (só a leitura da arquitetura)
    expect(r.log.split('\n').filter(Boolean)).toEqual(['dpkg --print-architecture']);
    expect(existsSync(dir)).toBe(false);
  });

  it('instala: segredos fechados, limites da máquina, versão no ar, pilha de pé e o link do convite; o token não aparece', () => {
    const dir = join(temp('homefy-install-'), 'homefy');
    const bin = fakeBin();
    const r = sh(INSTALL, base(dir), { bin, input: TOKEN });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('/convite#');
    expect(r.out).toContain('Homefy AI OS 2026.10.28.1 no ar');
    expect(`${r.out}${r.log}`).not.toContain(TOKEN);
    expect(r.log).toContain(`login-token-length ${TOKEN.length}`);
    // as quatro imagens da versão, do GHCR
    for (const name of ['alfred', 'alfred-executor', 'alfred-updater', 'jarvis']) {
      expect(r.log).toContain(`docker pull --quiet ghcr.io/vinymelow/${name}:${V1}`);
    }
    // segredos gerados na máquina, sem rede, e nenhum arquivo legível por outros
    expect(r.log).toMatch(
      /docker run --rm --network none --user 0:0 .*init-secrets\.mjs --profile vps/,
    );
    const secrets = join(dir, 'secrets');
    for (const file of readdirSync(secrets)) {
      expect(statSync(join(secrets, file)).mode & 0o007, file).toBe(0);
    }
    const api = readFileSync(join(secrets, 'api.env'), 'utf8');
    expect(api).toContain('ALFRED_ENV=production');
    expect(api).toContain('JARVIS_ORIGIN=https://homefy.tail1234.ts.net');
    expect(api).toContain('ALFRED_PUBLIC_URL=https://alfred.homefyshop.online');
    expect(readFileSync(join(secrets, 'updater.env'), 'utf8')).toContain(
      'UPDATER_IMAGE_REPO=ghcr.io/vinymelow',
    );
    expect(readFileSync(join(dir, 'homefy.env'), 'utf8')).toContain(`SECRETS_DIR=${dir}/secrets`);
    expect(readFileSync(join(dir, 'state', 'current'), 'utf8').trim()).toBe(V1);
    expect(readFileSync(join(dir, 'releases', V1, 'release.env'), 'utf8')).toContain(
      `ALFRED_UPDATER_IMAGE=ghcr.io/vinymelow/alfred-updater:${V1}`,
    );
    expect(existsSync(join(dir, 'releases', V1, 'infra', 'compose.prod.yml'))).toBe(true);
    // limites da máquina: cada processo tem teto de memória e de CPU; a pilha cabe com folga na RAM
    const resources = readFileSync(join(dir, 'compose.resources.yml'), 'utf8');
    const limits = [...resources.matchAll(/mem_limit: (\d+)m/g)].map((m) => Number(m[1]));
    expect(limits).toHaveLength(8);
    const memMb =
      Number(/MemTotal:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1]) / 1024;
    expect(limits.reduce((a, b) => a + b, 0)).toBeLessThan(memMb * 0.75);
    expect(resources).toMatch(/alfred-updater:\n {4}mem_limit: \d+m\n {4}cpus: /);
    // subiu com as camadas de produção e os limites, e o convite só se ainda não há passkey
    expect(r.log).toMatch(
      /compose .*-f .*compose\.prod\.yml -f .*compose\.resources\.yml up -d --remove-orphans/,
    );
    expect(r.log).toContain('exec -T alfred-api node dist/cli.js invite --if-none');

    // De novo: idempotente. Os segredos não mudam e o token não é pedido de novo.
    const before = hashDir(secrets);
    const again = sh(INSTALL, base(dir), { bin, input: '' });
    expect(again.status, again.out).toBe(0);
    expect(again.out).toContain('já logado');
    expect(again.log).not.toContain('login-token-length');
    expect(hashDir(secrets)).toBe(before);

    // Outra versão por aqui, não: atualizar é pela tela (ou update.sh).
    const other = sh(INSTALL, base(dir, V2), { bin, input: '' });
    expect(other.status).toBe(1);
    expect(other.out).toContain('Configurações → Atualizar');
  });

  it('reaproveita o docker login do comando do runbook: não pede o token de novo', () => {
    const dir = join(temp('homefy-reuse-'), 'homefy');
    const home = temp('homefy-home-');
    mkdirSync(join(home, '.docker'), { recursive: true });
    writeFileSync(
      join(home, '.docker', 'config.json'),
      JSON.stringify({ auths: { 'ghcr.io': {} } }),
    );
    const r = sh(
      INSTALL,
      base(dir).filter((a) => a !== '--token-stdin'),
      { bin: fakeBin(), env: { HOME: home } },
    );
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('o mesmo login do comando de instalação');
    expect(r.log).not.toContain('docker login');
    expect(existsSync(join(dir, 'docker', 'config.json'))).toBe(true);
  });
});

describe('o Jarvis no domínio na instalação e na atualização (M13; ADR-056)', () => {
  const envOf = (dir: string, file: string): Map<string, string> =>
    new Map(
      readFileSync(join(dir, 'secrets', file), 'utf8')
        .split('\n')
        .filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)] as [string, string]),
    );

  it('o padrão é jarvis.<domínio-pai>: o host vai ao caddy.env e a origem ao api.env; o resumo lembra do DNS', () => {
    const dir = join(temp('homefy-jarvis-'), 'homefy');
    const r = sh(INSTALL, base(dir), { bin: fakeBin(), input: TOKEN });
    expect(r.status, r.out).toBe(0);
    expect(envOf(dir, 'caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('jarvis.homefyshop.online');
    expect(envOf(dir, 'api.env').get('JARVIS_PUBLIC_ORIGIN')).toBe(
      'https://jarvis.homefyshop.online',
    );
    // A origem primária (a Tailscale) continua sendo a do RP ID da passkey que já existe.
    expect(envOf(dir, 'api.env').get('WEBAUTHN_RP_ID')).toBe('homefy.tail1234.ts.net');
    expect(r.out).toContain('https://jarvis.homefyshop.online');
    expect(r.out).toContain('jarvis-dominio.md');
  });

  it('--jarvis-host troca o endereço; "off" desliga (nome inerte no Caddy e nenhuma origem na API); inválido sai com 2', () => {
    const dir = join(temp('homefy-jarvis-host-'), 'homefy');
    const own = sh(INSTALL, [...base(dir), '--jarvis-host', 'painel.exemplo.com'], {
      bin: fakeBin(),
      input: TOKEN,
    });
    expect(own.status, own.out).toBe(0);
    expect(envOf(dir, 'caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('painel.exemplo.com');
    expect(envOf(dir, 'api.env').get('JARVIS_PUBLIC_ORIGIN')).toBe('https://painel.exemplo.com');

    const offDir = join(temp('homefy-jarvis-off-'), 'homefy');
    const off = sh(INSTALL, [...base(offDir), '--jarvis-host', 'off'], {
      bin: fakeBin(),
      input: TOKEN,
    });
    expect(off.status, off.out).toBe(0);
    expect(envOf(offDir, 'caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('jarvis.localhost');
    expect(envOf(offDir, 'api.env').has('JARVIS_PUBLIC_ORIGIN')).toBe(false);
    expect(off.out).not.toContain('atrás do login Google');

    for (const bad of ['http://x.com', 'sem ponto', 'ABC.com']) {
      const refused = sh(INSTALL, [...base(dir), '--jarvis-host', bad, '--dry-run'], {
        bin: fakeBin(),
      });
      expect(refused.status, bad).toBe(2);
      expect(refused.out, bad).toContain('--jarvis-host');
    }
  });

  /**
   * O caminho que o dono vai usar: uma VPS JÁ INSTALADA (sem as variáveis novas) é atualizada pelo Jarvis (o `alfred-updater`) ou pelo `update.sh`, SEM
   * reinstalar. Ambos rodam o gerador de segredos da versão nova com `--profile vps --dir <segredos>` e sem os endereços: o host novo tem de nascer
   * dos valores que já existem, e nada mais pode mudar.
   */
  describe('atualizar uma instalação antiga (sem JARVIS_PUBLIC_HOST) acrescenta o host sem reinstalar', () => {
    /** Uma instalação que nasceu ANTES da M13: instala e tira as duas variáveis novas, como estava a VPS na versão 2026.11.03.130. */
    function legacy(): { dir: string; bin: string; before: Map<string, Map<string, string>> } {
      const dir = join(temp('homefy-legacy-'), 'homefy');
      const bin = fakeBin();
      const r = sh(INSTALL, base(dir), { bin, input: TOKEN });
      expect(r.status, r.out).toBe(0);
      const strip = (file: string, key: string) => {
        const path = join(dir, 'secrets', file);
        writeFileSync(
          path,
          readFileSync(path, 'utf8')
            .split('\n')
            .filter((l) => !l.startsWith(`${key}=`))
            .join('\n'),
        );
      };
      strip('caddy.env', 'JARVIS_PUBLIC_HOST');
      strip('api.env', 'JARVIS_PUBLIC_ORIGIN');
      // Algo que o dono (ou o agente de código) acrescentou à mão na VPS.
      writeFileSync(
        join(dir, 'secrets', 'api.env'),
        `${readFileSync(join(dir, 'secrets', 'api.env'), 'utf8')}NOTA_DO_DONO=fica\n`,
      );
      mkdirSync(join(dir, 'backups'), { recursive: true });
      const before = new Map(
        readdirSync(join(dir, 'secrets'))
          .filter((f) => f.endsWith('.env'))
          .map((f) => [f, envOf(dir, f)] as const),
      );
      expect(before.get('caddy.env')?.has('JARVIS_PUBLIC_HOST')).toBe(false);
      return { dir, bin, before };
    }

    it('update.sh: o host novo aparece, TUDO mais fica igual (senhas, sessão, chaves do cofre, e-mail do certificado, linha do dono)', () => {
      const { dir, bin, before } = legacy();
      const r = sh(UPDATE, ['--version', V2, '--dir', dir], { bin });
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain('Jarvis no domínio: https://jarvis.homefyshop.online');
      const after = (file: string) => envOf(dir, file);
      expect(after('caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('jarvis.homefyshop.online');
      expect(after('api.env').get('JARVIS_PUBLIC_ORIGIN')).toBe('https://jarvis.homefyshop.online');
      // Só estas duas chaves nasceram; nenhuma outra de nenhum arquivo mudou de valor.
      for (const [file, was] of before) {
        const now = after(file);
        for (const [key, value] of was) expect(now.get(key), `${file} ${key}`).toBe(value);
        const added = [...now.keys()].filter((k) => !was.has(k));
        expect(added, file).toEqual(
          file === 'caddy.env'
            ? ['JARVIS_PUBLIC_HOST']
            : file === 'api.env'
              ? ['JARVIS_PUBLIC_ORIGIN']
              : [],
        );
      }
      expect(after('caddy.env').get('ACME_EMAIL')).toBe('dono@exemplo.com');
      expect(after('api.env').get('NOTA_DO_DONO')).toBe('fica');
      // O Caddy e a API sobem com o que mudou: o Compose da versão nova recria os dois (a mudança de ambiente muda a configuração deles).
      expect(r.log).toContain('run --rm migrate');
    });

    it('o gerador rodado como o alfred-updater (só --profile vps --dir, SEM --group-id) faz o mesmo e é idempotente', () => {
      const { dir, before } = legacy();
      const generator = join(REPO_ROOT, 'infra', 'scripts', 'init-secrets.mjs');
      const secrets = join(dir, 'secrets');
      const run = () =>
        spawnSync(process.execPath, [generator, '--profile', 'vps', '--dir', secrets], {
          encoding: 'utf8',
        });
      const first = run();
      expect(first.status, first.stderr).toBe(0);
      expect(envOf(dir, 'caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('jarvis.homefyshop.online');
      expect(envOf(dir, 'api.env').get('JARVIS_PUBLIC_ORIGIN')).toBe(
        'https://jarvis.homefyshop.online',
      );
      for (const [file, was] of before) {
        for (const [key, value] of was)
          expect(envOf(dir, file).get(key), `${file} ${key}`).toBe(value);
      }
      const settled = hashDir(secrets);
      expect(run().status).toBe(0);
      expect(hashDir(secrets)).toBe(settled);
      // Os valores gerados não vão ao terminal.
      expect(first.stdout).not.toMatch(/postgres:\/\/|SESSION_SECRET|VAULT_/);
    });

    it('o domínio escolhido na instalação não é trocado por uma atualização (o que já existe fica)', () => {
      const dir = join(temp('homefy-kept-'), 'homefy');
      const bin = fakeBin();
      expect(
        sh(INSTALL, [...base(dir), '--jarvis-host', 'painel.exemplo.com'], { bin, input: TOKEN })
          .status,
      ).toBe(0);
      mkdirSync(join(dir, 'backups'), { recursive: true });
      expect(sh(UPDATE, ['--version', V2, '--dir', dir], { bin }).status).toBe(0);
      expect(envOf(dir, 'caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('painel.exemplo.com');
      expect(envOf(dir, 'api.env').get('JARVIS_PUBLIC_ORIGIN')).toBe('https://painel.exemplo.com');
    });

    it('o domínio desligado ("off") continua desligado depois de atualizar', () => {
      const dir = join(temp('homefy-stays-off-'), 'homefy');
      const bin = fakeBin();
      expect(
        sh(INSTALL, [...base(dir), '--jarvis-host', 'off'], { bin, input: TOKEN }).status,
      ).toBe(0);
      mkdirSync(join(dir, 'backups'), { recursive: true });
      const r = sh(UPDATE, ['--version', V2, '--dir', dir], { bin });
      expect(r.status, r.out).toBe(0);
      expect(envOf(dir, 'caddy.env').get('JARVIS_PUBLIC_HOST')).toBe('jarvis.localhost');
      expect(envOf(dir, 'api.env').has('JARVIS_PUBLIC_ORIGIN')).toBe(false);
      expect(r.out).not.toContain('Jarvis no domínio');
    });

    // Só com root dá para dar à pasta de segredos um grupo que não é o do processo (é o que o instalador faz com o grupo do Docker).
    it.skipIf(process.getuid?.() !== 0)(
      'sem --group-id o gerador PRESERVA o grupo da pasta de segredos (0640): o updater lê os arquivos na atualização seguinte (achado da G-194)',
      () => {
        const { dir } = legacy();
        const secrets = join(dir, 'secrets');
        const GROUP = 4321;
        spawnSync('chgrp', [String(GROUP), secrets]);
        for (const file of readdirSync(secrets)) {
          spawnSync('chgrp', [String(GROUP), join(secrets, file)]);
          chmodSync(join(secrets, file), 0o640);
        }
        const run = spawnSync(
          process.execPath,
          [
            join(REPO_ROOT, 'infra', 'scripts', 'init-secrets.mjs'),
            '--profile',
            'vps',
            '--dir',
            secrets,
          ],
          { encoding: 'utf8' },
        );
        expect(run.status, run.stderr).toBe(0);
        for (const file of readdirSync(secrets).filter((f) => f.endsWith('.env'))) {
          const st = statSync(join(secrets, file));
          expect(st.gid, file).toBe(GROUP);
          expect(st.mode & 0o777, file).toBe(0o640);
        }
      },
    );
  });
});

describe('infra/update.sh', () => {
  const installed = (): { dir: string; bin: string } => {
    const dir = join(temp('homefy-update-'), 'homefy');
    const bin = fakeBin();
    const r = sh(INSTALL, base(dir), { bin, input: TOKEN });
    expect(r.status, r.out).toBe(0);
    mkdirSync(join(dir, 'backups'), { recursive: true });
    return { dir, bin };
  };

  it('--dry-run mostra o plano e não muda a versão', () => {
    const { dir, bin } = installed();
    const r = sh(UPDATE, ['--version', V2, '--dir', dir, '--dry-run'], { bin });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`De ${V1} para ${V2}`);
    expect(r.out).toContain('pg_dump');
    expect(readFileSync(join(dir, 'state', 'current'), 'utf8').trim()).toBe(V1);
  });

  it('atualiza com cópia do banco antes, e guarda a anterior para a volta', () => {
    const { dir, bin } = installed();
    const r = sh(UPDATE, ['--version', V2, '--dir', dir], { bin });
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(join(dir, 'state', 'current'), 'utf8').trim()).toBe(V2);
    expect(readFileSync(join(dir, 'state', 'previous'), 'utf8').trim()).toBe(V1);
    const dumps = readdirSync(join(dir, 'backups')).filter((f) => f.endsWith('.dump'));
    expect(dumps).toHaveLength(1);
    expect(dumps[0]).toMatch(new RegExp(`antes-de-${V2.replace(/\./g, '\\.')}\\.dump$`));
    expect(r.log.indexOf('pg_dump')).toBeLessThan(
      r.log.indexOf(`pull --quiet ghcr.io/vinymelow/alfred:${V2}`),
    );
    expect(r.log).toContain('run --rm migrate');
  });

  it('saúde que falha: volta para a anterior e não troca a versão gravada', () => {
    const { dir, bin } = installed();
    const r = sh(UPDATE, ['--version', V2, '--dir', dir], { bin, env: { FAKE_UNHEALTHY: '1' } });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`voltando para a ${V1}`);
    expect(readFileSync(join(dir, 'state', 'current'), 'utf8').trim()).toBe(V1);
  });

  it('recusa versão fora do formato e a que já está no ar', () => {
    const { dir, bin } = installed();
    expect(sh(UPDATE, ['--version', 'latest', '--dir', dir], { bin }).status).toBe(1);
    expect(sh(UPDATE, ['--version', V1, '--dir', dir], { bin }).out).toContain('já está na versão');
  });
});
