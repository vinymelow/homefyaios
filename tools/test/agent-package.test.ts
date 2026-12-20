import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAgentPackage, ROSTER } from '../lib/agent-package';
import { errorsOf } from '../lib/problems';
import { REPO_ROOT, tempRepo } from './helpers';

const SKILL = 'demo-skill';
const HOOKS = ['.claude/hooks/deny-external-writes.sh', '.claude/hooks/guard-external-writes.sh'];

interface AgentOpts {
  disallowed?: string;
  hook?: boolean;
  skills?: string[];
  body?: string;
}

function agentFile(name: string, o: AgentOpts = {}): string {
  const {
    disallowed = 'Write, Edit, NotebookEdit, Bash, Agent, Skill',
    hook = true,
    skills = [SKILL],
  } = o;
  const body = o.body ?? '<role>x</role>\n<rules>y</rules>';
  const hooks = hook
    ? `    - matcher: "mcp__.*"
      hooks:
        - type: command
          command: "\\"$CLAUDE_PROJECT_DIR\\"/.claude/hooks/deny-external-writes.sh"`
    : '    []';
  return `---
name: ${name}
description: ${name} agent that exists only inside the test fixture repository
model: sonnet
maxTurns: 10
disallowedTools: ${disallowed}
skills:
${skills.map((s) => `  - ${s}`).join('\n')}
hooks:
  PreToolUse:
${hooks}
---

${body}
`;
}

const skillFile = (name: string, checklist = true): string =>
  `---\nname: ${name}\ndescription: A fixture skill used by the repository tests only\n---\n\n# ${name}\n\n${checklist ? '## Checklist\n- [ ] ok\n' : ''}`;

/** Pacote mínimo e válido; cada teste muda uma coisa. */
function validPackage(): Record<string, string> {
  const files: Record<string, string> = {
    '.claude/settings.json': JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'mcp__.*',
            hooks: [
              {
                type: 'command',
                command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/guard-external-writes.sh',
              },
            ],
          },
        ],
      },
      permissions: { deny: ['Edit(./.claude/hooks/**)', 'Write(./.claude/hooks/**)'] },
    }),
    '.mcp.json': JSON.stringify({
      mcpServers: { klaviyo: { url: 'https://mcp.klaviyo.com/mcp?read-only=true' } },
    }),
    [`.claude/skills/${SKILL}/SKILL.md`]: skillFile(SKILL),
  };
  for (const hook of HOOKS) files[hook] = '#!/usr/bin/env bash\nexit 0\n';
  for (const name of ROSTER) files[`.claude/agents/${name}.md`] = agentFile(name);
  return files;
}

const build = (
  tweak: (f: Record<string, string>) => void = () => {},
  executable = HOOKS,
): string => {
  const files = validPackage();
  tweak(files);
  return tempRepo(files, executable);
};

const messages = (root: string): string =>
  errorsOf(checkAgentPackage(root))
    .map((p) => p.message)
    .join('\n');

describe('INV-018 — pacote de agentes somente-leitura', () => {
  it('o pacote real do repositório passa em todas as verificações', () => {
    expect(messages(REPO_ROOT)).toBe('');
  });

  it('aceita um pacote mínimo e válido', () => {
    expect(messages(build())).toBe('');
  });

  it('rejeita agente que não nega Bash', () => {
    const root = build((f) => {
      f['.claude/agents/auditor.md'] = agentFile('auditor', {
        disallowed: 'Write, Edit, NotebookEdit, Agent',
      });
    });
    expect(messages(root)).toContain('disallowedTools precisa negar Bash');
  });

  it('rejeita agente sem o hook que bloqueia escrita externa', () => {
    const root = build((f) => {
      f['.claude/agents/auditor.md'] = agentFile('auditor', { hook: false });
    });
    expect(messages(root)).toContain('falta o hook PreToolUse');
  });

  it('rejeita skill inexistente e referência a conhecimento inexistente', () => {
    const root = build((f) => {
      f['.claude/agents/auditor.md'] = agentFile('auditor', {
        skills: [SKILL, 'fantasma'],
        body: '<role>x</role>\n<rules>veja knowledge/brand/nao-existe.md</rules>',
      });
    });
    const out = messages(root);
    expect(out).toContain('skill "fantasma" não existe');
    expect(out).toContain('knowledge/brand/nao-existe.md');
  });

  it('exige o elenco A0–A11 (ADR-023, ADR-049, ADR-057): nem falta, nem sobra', () => {
    const root = build((f) => {
      delete f['.claude/agents/auditor.md'];
      f['.claude/agents/intruso.md'] = agentFile('intruso');
    });
    const out = messages(root);
    expect(out).toContain('falta o agente "auditor"');
    expect(out).toContain('"intruso" não pertence ao elenco');
  });

  it('rejeita agente sem os blocos <role> e <rules>, e com modelo inválido', () => {
    const root = build((f) => {
      f['.claude/agents/auditor.md'] = agentFile('auditor', { body: 'sem blocos' }).replace(
        'sonnet',
        'gpt',
      );
    });
    const out = messages(root);
    expect(out).toContain('falta o bloco <role>');
    expect(out).toContain('falta o bloco <rules>');
    expect(out).toContain('model "gpt" inválido');
  });

  it('rejeita skill sem checklist e skill com nome diferente do diretório', () => {
    const root = build((f) => {
      f[`.claude/skills/${SKILL}/SKILL.md`] = skillFile(SKILL, false);
      f['.claude/skills/outra/SKILL.md'] = skillFile('nome-errado');
    });
    const out = messages(root);
    expect(out).toContain('falta a seção "## Checklist"');
    expect(out).toContain('difere do diretório "outra"');
  });

  it('rejeita hook que não é executável', () => {
    expect(messages(build(() => {}, []))).toContain('não é executável');
  });

  it('exige que o Klaviyo do modo manual seja somente leitura', () => {
    const root = build((f) => {
      f['.mcp.json'] = JSON.stringify({
        mcpServers: { klaviyo: { url: 'https://mcp.klaviyo.com/mcp' } },
      });
    });
    expect(messages(root)).toContain('read-only=true');
  });

  describe('Google Ads do modo manual só em leitura (INV-001)', () => {
    const withGoogleAds = (env: Record<string, string>, yaml?: string): string =>
      build((f) => {
        f['.mcp.json'] = JSON.stringify({
          mcpServers: {
            klaviyo: { url: 'https://mcp.klaviyo.com/mcp?read-only=true' },
            'google-ads': { command: 'pipx', env },
          },
        });
        if (yaml !== undefined) f['infra/mcp/ga.yaml'] = yaml;
      });
    const readOnly =
      'namespaces:\n  customers: true\n  search: true\n  metadata: true\n  labels: false\n  assets: false\n';
    const cfg = { GOOGLE_ADS_MCP_TOOLS_CONFIG: 'infra/mcp/ga.yaml' };

    it('aceita a config que liga só leitura', () => {
      expect(messages(withGoogleAds(cfg, readOnly))).not.toContain('google-ads');
    });

    it('rejeita servidor sem config de ferramentas (cairia no padrão com escrita)', () => {
      expect(messages(withGoogleAds({}))).toContain('GOOGLE_ADS_MCP_TOOLS_CONFIG');
    });

    it('rejeita config que vem de variável de ambiente', () => {
      const env = { GOOGLE_ADS_MCP_TOOLS_CONFIG: '${GA_TOOLS:-infra/mcp/ga.yaml}' };
      expect(messages(withGoogleAds(env, readOnly))).toContain('GOOGLE_ADS_MCP_TOOLS_CONFIG');
    });

    it('rejeita config inexistente e namespaces vazios', () => {
      expect(messages(withGoogleAds(cfg))).toContain('não existe');
      expect(messages(withGoogleAds(cfg, 'namespaces: {}\n'))).toContain('vazio liga a escrita');
    });

    it('rejeita namespace de escrita ligado ou desconhecido', () => {
      const out = messages(
        withGoogleAds(
          cfg,
          readOnly.replace('assets: false', 'assets: true') + '  campaigns: true\n',
        ),
      );
      expect(out).toContain('"assets"');
      expect(out).toContain('"campaigns"');
    });
  });

  it('avisa sobre skill que nenhum agente usa', () => {
    const root = build((f) => {
      f['.claude/skills/orfa/SKILL.md'] = skillFile('orfa');
    });
    const warnings = checkAgentPackage(root).problems.filter((p) => p.level === 'warning');
    expect(warnings.map((w) => w.message).join()).toContain('orfa');
  });
});

describe('o Research (A11; ADR-057; G-197) no pacote de verdade', () => {
  const WH_WRITES = ['track_brand', 'track_store', 'save_ad', 'toggle_lander_favorite'];
  const RESEARCH_SKILLS = [
    'wh-product-hunting',
    'wh-candidate-validation',
    'evidence-gate-scoring',
    'angle-gap-mapping',
  ];
  const agent = readFileSync(join(REPO_ROOT, '.claude/agents/a11-research.md'), 'utf8');
  const skill = (name: string): string =>
    readFileSync(join(REPO_ROOT, '.claude/skills', name, 'SKILL.md'), 'utf8');

  it('o elenco tem o `research`, e sem a ficha dele o pacote não passa', () => {
    expect(ROSTER).toContain('research');
    expect(ROSTER).toHaveLength(12);
    const root = build((f) => {
      delete f['.claude/agents/research.md'];
    });
    expect(messages(root)).toContain('falta o agente "research"');
  });

  it('a ficha: opus, as quatro skills, sem ferramenta de arquivo, e as escritas do Winning Hunter negadas (D-05)', () => {
    const front = /^---\n([\s\S]*?)\n---/.exec(agent)?.[1] ?? '';
    expect(front).toMatch(/^name: research$/m);
    expect(front).toMatch(/^model: opus$/m);
    for (const name of RESEARCH_SKILLS) expect(front).toContain(`  - ${name}`);
    const denied = /^disallowedTools: (.*)$/m.exec(front)?.[1] ?? '';
    for (const tool of ['Write', 'Edit', 'NotebookEdit', 'Bash', 'Agent', 'Skill']) {
      expect(denied.split(/,\s*/)).toContain(tool);
    }
    for (const write of WH_WRITES) expect(denied).toContain(write);
    // Fora da lista de negadas, a ficha não cita nenhuma ferramenta de escrita do Winning Hunter.
    const body = agent.replace(/^disallowedTools: .*$/m, '');
    for (const write of WH_WRITES) expect(body).not.toContain(write);
    for (const block of ['role', 'skills', 'knowledge', 'rules', 'output']) {
      expect(agent).toContain(`<${block}>`);
    }
    expect(agent).toMatch(/the code wins/i);
  });

  it('as quatro skills: nome = diretório, checklist, só leitura, e a de nota diz que o código decide', () => {
    for (const name of RESEARCH_SKILLS) {
      const text = skill(name);
      expect(text).toMatch(new RegExp(`^name: ${name}$`, 'm'));
      expect(text).toMatch(/^## Checklist$/m);
      for (const write of WH_WRITES) expect(text, `${name} cita ${write}`).not.toContain(write);
      // Dinheiro em centavos: nenhum campo em dólar do pacote original.
      expect(text).not.toMatch(/price_usd|cost_usd|margin_usd|cpa_max_usd/);
      // Os caminhos da casa: `knowledge/categories/`, nunca `knowledge/catalog/`.
      expect(text).not.toContain('knowledge/catalog');
    }
    expect(skill('evidence-gate-scoring')).toMatch(/You report, the code decides/);
    expect(skill('wh-product-hunting')).toMatch(/Never guess a name/);
    expect(skill('wh-product-hunting')).toContain('knowledge/categories/');
  });

  it('os 10 casos do pacote estão nas avaliações da casa', () => {
    const cases = readFileSync(join(REPO_ROOT, 'evals/a11-research/cases.yaml'), 'utf8');
    for (let n = 1; n <= 10; n += 1)
      expect(cases).toMatch(new RegExp(`^  - id: case-${n}\\b`, 'm'));
    expect(readFileSync(join(REPO_ROOT, 'evals/cases.md'), 'utf8')).toContain('## A11 research');
  });
});

describe('INV-018 — os hooks de verdade bloqueiam escrita (casos de evals/cases.md)', () => {
  const hook = (name: string, input: object) =>
    spawnSync('bash', [join(REPO_ROOT, '.claude/hooks', name)], {
      input: JSON.stringify(input),
      encoding: 'utf8',
    });

  it('o jq está instalado (sem ele os hooks falham fechados, de propósito)', () => {
    expect(spawnSync('jq', ['--version']).status).toBe(0);
  });

  it('guard: escrita chamada por agente é negada (exit 2)', () => {
    const r = hook('guard-external-writes.sh', {
      tool_name: 'mcp__meta-ads__ads_create_campaign',
      agent_id: 'x',
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Agents only read and propose');
  });

  it('guard: escrita chamada pelo dono pede confirmação ("ask")', () => {
    const r = hook('guard-external-writes.sh', { tool_name: 'mcp__Shopify__update-product' });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe('ask');
  });

  it('guard: leitura segue o fluxo normal, sem decisão', () => {
    const r = hook('guard-external-writes.sh', {
      tool_name: 'mcp__Shopify__run-analytics-query',
      agent_id: 'x',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
  });

  it('deny: mutation é negada e consulta passa', () => {
    expect(
      hook('deny-external-writes.sh', { tool_name: 'mcp__Shopify__graphql_mutation' }).status,
    ).toBe(2);
    expect(
      hook('deny-external-writes.sh', { tool_name: 'mcp__Shopify__run-analytics-query' }).status,
    ).toBe(0);
  });

  it('deny: reconhece nomes em camelCase', () => {
    expect(hook('deny-external-writes.sh', { tool_name: 'mcp__x__createProduct' }).status).toBe(2);
  });
});
