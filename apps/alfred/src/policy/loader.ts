/**
 * Carrega as políticas de `knowledge/policies/*.yaml` e as compila (`@homefy/policy`). Qualquer problema derruba o boot com
 * a lista completa: o processo não sobe com política pela metade (T-212, §9.2). A versão da configuração é o SHA-256 do
 * conteúdo dos arquivos, gravada em cada `policy_decisions.policy_version` para saber, meses depois, QUAIS regras decidiram.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { compilePolicy, type PolicyConfig } from '@homefy/policy';
import { parse } from 'yaml';
import { knowledgePath } from '../lib/resources';

export class PolicyLoadError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`política inválida:\n  - ${problems.join('\n  - ')}`);
    this.name = 'PolicyLoadError';
    this.problems = problems;
  }
}

export function loadPolicyConfig(dir: string = knowledgePath('policies')): PolicyConfig {
  const files = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort();
  if (files.length === 0) throw new PolicyLoadError([`nenhum arquivo de política em ${dir}`]);

  const hash = createHash('sha256');
  const documents: unknown[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const text = readFileSync(`${dir}/${file}`, 'utf8');
    hash.update(`${file}\0${text}\0`);
    try {
      documents.push(parse(text));
    } catch (error) {
      problems.push(
        `${file}: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
      );
    }
  }
  if (problems.length > 0) throw new PolicyLoadError(problems);

  const { config, problems: found } = compilePolicy(documents, hash.digest('hex'));
  if (!config) throw new PolicyLoadError(found);
  return config;
}
