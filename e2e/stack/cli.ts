/** O CLI `alfred bootstrap`, como um operador o rodaria no servidor: o código sai na saída padrão. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { bootstrapInContainer, inviteInContainer } from './compose';
import { apiEnv, COMPOSE, ROLE_DB_URL } from './env';
import { REPO } from './processes';

const CODE = /([0-9A-Z]{5}(?:-[0-9A-Z]{5}){3})/;

export async function bootstrapCode(): Promise<string> {
  if (COMPOSE) {
    const found = CODE.exec(await bootstrapInContainer())?.[1];
    if (!found) throw new Error('alfred bootstrap (no contêiner) não imprimiu um código');
    return found;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', join(REPO, 'apps', 'alfred', 'src', 'cli.ts'), 'bootstrap'],
      {
        cwd: REPO,
        env: {
          PATH: process.env.PATH ?? '',
          HOME: process.env.HOME ?? '',
          ...apiEnv(ROLE_DB_URL('api_rw')),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.once('exit', (code) => {
      const found = CODE.exec(out)?.[1];
      if (code === 0 && found) resolve(found);
      else reject(new Error(`alfred bootstrap falhou (código ${code}): ${err || out}`));
    });
  });
}

const LINK = /(https?:\/\/\S+\/convite#[0-9A-Z-]+)/;

/** `alfred invite` (M11, T-1115), como o install.sh o roda no servidor: devolve o link de uso único que ele imprime. */
export async function inviteLink(): Promise<string> {
  const out = COMPOSE
    ? await inviteInContainer()
    : await new Promise<string>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ['--import', 'tsx', join(REPO, 'apps', 'alfred', 'src', 'cli.ts'), 'invite'],
          {
            cwd: REPO,
            env: {
              PATH: process.env.PATH ?? '',
              HOME: process.env.HOME ?? '',
              ...apiEnv(ROLE_DB_URL('api_rw')),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
        let text = '';
        let err = '';
        child.stdout.on('data', (c: Buffer) => (text += c.toString()));
        child.stderr.on('data', (c: Buffer) => (err += c.toString()));
        child.once('exit', (code) =>
          code === 0 ? resolve(text) : reject(new Error(`alfred invite falhou (${code}): ${err}`)),
        );
      });
  const found = LINK.exec(out)?.[1];
  if (!found) throw new Error(`alfred invite não imprimiu um link:\n${out}`);
  return found;
}
