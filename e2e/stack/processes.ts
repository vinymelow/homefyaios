/** Sobe e derruba processos filhos da pilha (API, agendador, Jarvis), com o log de cada um num arquivo. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const REPO = join(import.meta.dirname, '..', '..');
export const RUN_DIR = join(import.meta.dirname, '..', '.run');

export interface Proc {
  name: string;
  child: ChildProcess;
  exited: Promise<number | null>;
}

export function start(
  name: string,
  command: string,
  args: string[],
  env: Record<string, string>,
  cwd = REPO,
): Proc {
  mkdirSync(RUN_DIR, { recursive: true });
  const log = createWriteStream(join(RUN_DIR, `${name}.log`));
  const child = spawn(command, args, {
    cwd,
    // Ambiente mínimo e explícito: nada do processo de teste vaza para a pilha.
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // stdout E stderr vão para o MESMO arquivo, mas nenhum dos dois o encerra: se stdout terminasse o stream, um último
  // pedaço vindo do stderr (ou o contrário) estouraria com "write after end" e derrubaria o runner. O stream é fechado
  // uma vez, quando o processo sai. Um erro de escrita no log não pode matar a pilha.
  log.on('error', () => undefined);
  child.stdout?.pipe(log, { end: false });
  child.stderr?.pipe(log, { end: false });
  // Fecha o log só quando os dois fluxos já fecharam (`close`), não no `exit`, para não escrever depois do fim.
  child.once('close', () => log.end());
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => resolve(code)),
  );
  return { name, child, exited };
}

export async function stop(proc: Proc, graceMs = 8_000): Promise<void> {
  if (proc.child.exitCode !== null) return;
  proc.child.kill('SIGTERM');
  const killer = setTimeout(() => proc.child.kill('SIGKILL'), graceMs);
  await proc.exited;
  clearTimeout(killer);
}

/** Espera uma URL responder 200, ou falha com o nome do serviço (o log do processo está em e2e/.run). */
export async function waitForUrl(
  name: string,
  url: string,
  proc: Proc,
  timeoutMs = 90_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (proc.child.exitCode !== null)
      throw new Error(
        `${name} encerrou (código ${proc.child.exitCode}); veja e2e/.run/${name}.log`,
      );
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* ainda subindo */
    }
    if (Date.now() > deadline)
      throw new Error(`${name} não respondeu em ${url} dentro do prazo; veja e2e/.run/${name}.log`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Espera uma condição ficar verdadeira (erros contam como "ainda não"), ou falha com o nome. */
export async function waitUntil(
  name: string,
  check: () => Promise<boolean>,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      /* ainda não */
    }
    if (Date.now() > deadline) throw new Error(`${name} não ficou pronto em ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
