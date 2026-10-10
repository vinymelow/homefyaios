import { describe, expect, it } from 'vitest';
import { checkAdrs } from '../lib/adrs';
import { errorsOf } from '../lib/problems';
import { REPO_ROOT, tempRepo } from './helpers';

const adr = (n: number, status: string, title = 'Tema'): string =>
  `# ADR-${String(n).padStart(3, '0')} — ${title}\n\n- **Status:** ${status}\n\n## Decisão\n\nx\n`;

const name = (n: number): string => `docs/adr/ADR-${String(n).padStart(3, '0')}-tema.md`;
const index = (ns: number[]): string =>
  ns.map((n) => `| [${n}](ADR-${String(n).padStart(3, '0')}-tema.md) |`).join('\n');

const messages = (root: string): string[] => errorsOf(checkAdrs(root)).map((p) => p.message);

/** Constrói 22 ADRs travadas + `extra` já numeradas a partir de 23. */
function repo(
  extra: Record<number, string> = {},
  tweak: (files: Record<string, string>) => void = () => {},
): string {
  const files: Record<string, string> = {};
  const nums: number[] = [];
  for (let n = 1; n <= 22; n += 1) {
    files[name(n)] = adr(n, 'Aceita (travada)');
    nums.push(n);
  }
  for (const [n, status] of Object.entries(extra)) {
    files[name(Number(n))] = adr(Number(n), status);
    nums.push(Number(n));
  }
  files['docs/adr/README.md'] = index(nums);
  tweak(files);
  return tempRepo(files);
}

describe('ADRs', () => {
  it('o repositório real está consistente', () => {
    expect(messages(REPO_ROOT)).toEqual([]);
  });

  it('aceita ADRs travadas mais novas ADRs aceitas ou propostas', () => {
    expect(messages(repo({ 23: 'Aceita', 24: 'Proposta' }))).toEqual([]);
  });

  it('rejeita buraco na numeração', () => {
    expect(messages(repo({ 24: 'Aceita' })).join('\n')).toContain('fora de sequência');
  });

  it('rejeita status inválido', () => {
    expect(messages(repo({ 23: 'Talvez' })).join('\n')).toContain('status ausente ou inválido');
  });

  it('rejeita alterar o status de uma ADR travada sem substituí-la', () => {
    const root = repo({}, (f) => {
      f[name(5)] = adr(5, 'Proposta');
    });
    expect(messages(root).join('\n')).toContain('ADR travada');
  });

  it('aceita ADR travada substituída por uma ADR existente', () => {
    const root = repo({ 23: 'Aceita' }, (f) => {
      f[name(5)] = adr(5, 'Substituída por ADR-023');
    });
    expect(messages(root)).toEqual([]);
  });

  it('rejeita substituição por ADR que não existe', () => {
    const root = repo({}, (f) => {
      f[name(5)] = adr(5, 'Substituída por ADR-099');
    });
    expect(messages(root).join('\n')).toContain('que não existe');
  });

  it('rejeita título que não confere com o número do arquivo', () => {
    const root = repo({}, (f) => {
      f[name(3)] = adr(9, 'Aceita (travada)');
    });
    expect(messages(root).join('\n')).toContain('o título deve começar com');
  });

  it('rejeita ADR fora do índice e link do índice sem arquivo', () => {
    const root = repo({}, (f) => {
      f['docs/adr/README.md'] =
        index(Array.from({ length: 21 }, (_, i) => i + 1)) + '\n[x](ADR-099-fantasma.md)';
    });
    const out = messages(root).join('\n');
    expect(out).toContain('não indexa');
    expect(out).toContain('aponta para ADR-099-fantasma.md');
  });

  it('conta as ADRs que aguardam o dono', () => {
    expect(checkAdrs(repo({ 23: 'Proposta' })).notes.join()).toContain('1 aguardando o dono');
  });
});
