import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { checkInvariants, promoteDelivered, REGISTRY_PATH } from '../lib/invariants';
import { errorsOf } from '../lib/problems';
import { invId, REPO_ROOT, tempRepo } from './helpers';

type Mechanism = { kind: string; path: string; milestone: string; status: 'present' | 'planned' };

function registry(
  invariants: { id?: string; mechanisms: Mechanism[] }[],
  extra: Record<string, unknown> = {},
): string {
  return stringify({
    version: 1,
    current_milestone: 'M1',
    last_accepted_milestone: null,
    ...extra,
    invariants: invariants.map((inv, i) => ({
      id: inv.id ?? invId(i + 1),
      title: 'Regra de teste',
      statement: 'Enunciado de teste',
      source: ['teste'],
      mechanisms: inv.mechanisms,
    })),
  });
}

const mech = (path: string, status: 'present' | 'planned', milestone = 'M0'): Mechanism => ({
  kind: 'test',
  path,
  milestone,
  status,
});

const messages = (root: string): string[] => errorsOf(checkInvariants(root)).map((p) => p.message);

/** Status do mecanismo de `path` num registro em estilo bloco (o que `yaml.stringify` gera). */
function statusOf(text: string, path: string): string | undefined {
  const at = text.indexOf(`path: ${path}`);
  return /status: (\w+)/.exec(text.slice(at))?.[1];
}

describe('registro de invariantes (ADR-025)', () => {
  it('o repositório real está consistente', () => {
    expect(messages(REPO_ROOT)).toEqual([]);
  });

  it('aceita um mecanismo presente que cita a regra', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'present')] }]),
      'a.test.ts': `// ${invId(1)}`,
    });
    expect(messages(root)).toEqual([]);
  });

  it('rejeita mecanismo presente cujo arquivo não existe', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('sumiu.test.ts', 'present')] }]),
    });
    expect(messages(root).join('\n')).toContain('o arquivo não existe');
  });

  it('rejeita mecanismo presente que não cita a regra (sem prova de que ele a impõe)', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'present')] }]),
      'a.test.ts': '// nada aqui',
    });
    expect(messages(root).join('\n')).toContain('não cita');
  });

  it('rejeita mecanismo planejado que já existe e cita a regra (registro desatualizado)', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'planned')] }]),
      'a.test.ts': `// ${invId(1)}`,
    });
    expect(messages(root).join('\n')).toContain('marque o mecanismo como present');
  });

  it('rejeita mecanismo prometido para um marco já aceito e não entregue', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'planned', 'M0')] }], {
        last_accepted_milestone: 'M0',
      }),
    });
    expect(messages(root).join('\n')).toContain('não foi entregue');
  });

  it('tolera mecanismo planejado para um marco futuro', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'planned', 'M3')] }], {
        last_accepted_milestone: 'M0',
      }),
    });
    expect(messages(root)).toEqual([]);
  });

  it('rejeita IDs duplicados e fora de sequência', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([
        { id: invId(1), mechanisms: [mech('a.test.ts', 'planned', 'M5')] },
        { id: invId(1), mechanisms: [mech('b.test.ts', 'planned', 'M5')] },
        { id: invId(7), mechanisms: [mech('c.test.ts', 'planned', 'M5')] },
      ]),
    });
    const out = messages(root).join('\n');
    expect(out).toContain('ID duplicado');
    expect(out).toContain('fora de sequência');
  });

  it('rejeita teste que cita uma regra que não existe', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'planned', 'M5')] }]),
      'pkg/x.test.ts': `// ${invId(42)}`,
    });
    expect(messages(root).join('\n')).toContain(`cita ${invId(42)}`);
  });

  it('rejeita last_accepted_milestone posterior ao marco atual', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([{ mechanisms: [mech('a.test.ts', 'planned', 'M5')] }], {
        current_milestone: 'M0',
        last_accepted_milestone: 'M2',
      }),
    });
    expect(messages(root).join('\n')).toContain('não pode ser posterior');
  });

  it('rejeita um registro fora do schema', () => {
    const root = tempRepo({ [REGISTRY_PATH]: stringify({ version: 2, invariants: [] }) });
    expect(messages(root).join('\n')).toContain('inválido');
  });

  it('--fix promove só o que existe e cita a regra, e preserva comentários', () => {
    const yamlText = registry([
      {
        mechanisms: [
          mech('entregue.test.ts', 'planned'),
          mech('sem-citacao.test.ts', 'planned'),
          mech('futuro.test.ts', 'planned', 'M5'),
        ],
      },
    ]).replace('version: 1', '# comentário que precisa sobreviver\nversion: 1');
    const root = tempRepo({
      [REGISTRY_PATH]: yamlText,
      'entregue.test.ts': invId(1),
      'sem-citacao.test.ts': '// outra coisa',
    });

    expect(promoteDelivered(root)).toEqual([`${invId(1)}: entregue.test.ts → present`]);

    const after = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(after).toContain('# comentário que precisa sobreviver');
    expect(statusOf(after, 'entregue.test.ts')).toBe('present');
    expect(statusOf(after, 'sem-citacao.test.ts')).toBe('planned');
    expect(statusOf(after, 'futuro.test.ts')).toBe('planned');
    expect(promoteDelivered(root)).toEqual([]); // idempotente
  });

  it('--fix também entende mecanismos em linha (o estilo do registro real)', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: [
        'version: 1',
        'current_milestone: M0',
        'last_accepted_milestone: null',
        'invariants:',
        `  - id: ${invId(1)}`,
        '    title: t',
        '    statement: s',
        '    source: ["x"]',
        '    mechanisms:',
        '      - { kind: test, path: a.test.ts, milestone: M0, status: planned }',
        '      - { kind: test, path: b.test.ts, milestone: M0, status: planned }',
      ].join('\n'),
      'a.test.ts': invId(1),
    });
    expect(promoteDelivered(root)).toEqual([`${invId(1)}: a.test.ts → present`]);
    const after = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(after).toMatch(/a\.test\.ts[^\n]*status: present/);
    expect(after).toMatch(/b\.test\.ts[^\n]*status: planned/);
  });

  it('o relatório separa regras impostas, parciais e só intenção', () => {
    const root = tempRepo({
      [REGISTRY_PATH]: registry([
        { mechanisms: [mech('a.test.ts', 'present'), mech('b.test.ts', 'planned', 'M5')] },
        { mechanisms: [mech('c.test.ts', 'planned', 'M5')] },
        { mechanisms: [mech('d.test.ts', 'present')] },
      ]),
      'a.test.ts': invId(1),
      'd.test.ts': invId(3),
    });
    const notes = checkInvariants(root).notes.join('\n');
    expect(notes).toContain('3 invariantes · 2 com ao menos um mecanismo presente');
    expect(notes).toMatch(new RegExp(`${invId(1)} ◐ parcial`));
    expect(notes).toMatch(new RegExp(`${invId(2)} ○ só intenção`));
    expect(notes).toMatch(new RegExp(`${invId(3)} ● imposta`));
  });
});
