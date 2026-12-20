import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { read } from './fs';
import { error, warning, type CheckResult } from './problems';

/** ADR-023: o elenco é A0 a A9, na ordem do Manual dos Agentes; o M11 acrescenta o Instrutor (A10; ADR-049) e o M14, o Research (A11; ADR-057). */
export const ROSTER = [
  'alfred',
  'product-analyst',
  'market-researcher',
  'strategist-copywriter',
  'page-builder',
  'auditor',
  'creative-director',
  'ads-strategist',
  'insights-analyst',
  'retention-writer',
  'instructor',
  'research',
] as const;

const AGENTS_DIR = '.claude/agents';
const SKILLS_DIR = '.claude/skills';
const MODELS = new Set(['opus', 'sonnet', 'haiku']);
/** INV-018: agentes só leem e propõem. */
const MUST_DENY = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'Agent'];
const DENY_HOOK = 'deny-external-writes.sh';
const GUARD_HOOK = 'guard-external-writes.sh';

const AgentFront = z.object({
  name: z.string().min(1),
  description: z.string().min(20),
  model: z.string(),
  maxTurns: z.number().int().positive(),
  disallowedTools: z.string(),
  skills: z.array(z.string().min(1)).min(1),
  hooks: z.object({
    PreToolUse: z.array(
      z.object({
        matcher: z.string(),
        hooks: z.array(z.object({ type: z.string(), command: z.string() })),
      }),
    ),
  }),
});

const SkillFront = z.object({ name: z.string().min(1), description: z.string().min(20) });

/** Separa o frontmatter YAML do corpo de um arquivo Markdown. */
export function splitFrontmatter(text: string): { data: unknown; body: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  try {
    return { data: parse(m[1] ?? '') as unknown, body: m[2] ?? '' };
  } catch {
    return null;
  }
}

function isExecutable(path: string): boolean {
  return (statSync(path).mode & 0o111) !== 0;
}

/** Namespaces de leitura do google-ads-mcp 0.0.6; tudo o que não estiver aqui tem de estar desligado (INV-001). */
const GOOGLE_ADS_READ_NAMESPACES = new Set(['customers', 'search', 'metadata']);

/**
 * INV-001 no modo manual: o servidor `google-ads` do `.mcp.json` só pode expor ferramentas de leitura.
 * O pacote traz ferramentas de escrita ligadas por padrão, então a config de ferramentas tem de ser
 * explícita (sem ela o servidor cairia no padrão com escrita) e só pode ligar namespaces de leitura.
 */
function checkGoogleAdsReadOnly(
  root: string,
  env: Record<string, string>,
): CheckResult['problems'] {
  const prefix = '.mcp.json: o servidor google-ads (INV-001, só leitura)';
  const path = env.GOOGLE_ADS_MCP_TOOLS_CONFIG ?? '';
  if (!path || path.includes('$') || path.startsWith('/')) {
    return [
      error(`${prefix} precisa de GOOGLE_ADS_MCP_TOOLS_CONFIG fixo, relativo ao repositório`),
    ];
  }
  if (!existsSync(join(root, path))) {
    return [error(`${prefix}: a config de ferramentas ${path} não existe`)];
  }
  let namespaces: unknown;
  try {
    namespaces = (parse(read(root, path)) as { namespaces?: unknown } | null)?.namespaces;
  } catch {
    return [error(`${prefix}: ${path} não é um YAML válido`)];
  }
  if (!namespaces || typeof namespaces !== 'object' || Object.keys(namespaces).length === 0) {
    // sem namespaces o servidor liga todas as categorias, inclusive as de escrita
    return [error(`${prefix}: ${path} precisa listar os namespaces (vazio liga a escrita)`)];
  }
  return Object.entries(namespaces as Record<string, unknown>)
    .filter(([name, value]) => !GOOGLE_ADS_READ_NAMESPACES.has(name) && value !== false)
    .map(([name]) => error(`${prefix}: o namespace "${name}" tem de estar false em ${path}`));
}

export function checkAgentPackage(root: string): CheckResult {
  const result: CheckResult = { name: 'Pacote de agentes (INV-018)', problems: [], notes: [] };
  const add = result.problems;
  const agentsDir = join(root, AGENTS_DIR);
  const skillsDir = join(root, SKILLS_DIR);

  if (!existsSync(agentsDir)) {
    add.push(error(`${AGENTS_DIR} não existe`));
    return result;
  }

  // ---- skills -------------------------------------------------------------------------------
  // Skills do AGENTE DE CÓDIGO (instaladas de fora com `npx skills add`, registradas em `skills-lock.json` com origem e hash; ADR-049):
  // ajudam a construir a app, não fazem parte do pacote de agentes da loja. Ficam fora das regras de skill de agente e nenhum agente pode usá-las.
  const builderSkills = new Set<string>(
    existsSync(join(root, 'skills-lock.json'))
      ? Object.keys(
          (JSON.parse(read(root, 'skills-lock.json')) as { skills?: Record<string, unknown> })
            .skills ?? {},
        )
      : [],
  );
  const skills = existsSync(skillsDir)
    ? readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !builderSkills.has(e.name))
        .map((e) => e.name)
    : [];
  if (builderSkills.size > 0)
    result.notes.push(
      `${builderSkills.size} skill(s) do agente de código fora do pacote: ${[...builderSkills].join(', ')}`,
    );
  for (const skill of skills) {
    const rel = `${SKILLS_DIR}/${skill}/SKILL.md`;
    if (!existsSync(join(root, rel))) {
      add.push(error(`${rel} não existe`));
      continue;
    }
    const text = read(root, rel);
    const fm = splitFrontmatter(text);
    const parsed = fm ? SkillFront.safeParse(fm.data) : null;
    if (!parsed?.success) {
      add.push(error(`${rel}: frontmatter ausente ou inválido (precisa de name e description)`));
    } else if (parsed.data.name !== skill) {
      add.push(error(`${rel}: name "${parsed.data.name}" difere do diretório "${skill}"`));
    }
    // Manual §1.1: "toda skill termina num checklist verificável"
    if (!/^##\s+Checklist\b/im.test(text)) add.push(error(`${rel}: falta a seção "## Checklist"`));
  }

  // ---- agentes ------------------------------------------------------------------------------
  const files = readdirSync(agentsDir)
    .filter((f) => f.endsWith('.md'))
    .sort();
  const seen = new Set<string>();
  const referencedSkills = new Set<string>();
  const knowledgeRefs = new Set<string>();

  for (const file of files) {
    const rel = `${AGENTS_DIR}/${file}`;
    const text = read(root, rel);
    const fm = splitFrontmatter(text);
    if (!fm) {
      add.push(error(`${rel}: sem frontmatter`));
      continue;
    }
    const parsed = AgentFront.safeParse(fm.data);
    if (!parsed.success) {
      const why = parsed.error.issues
        .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
        .join('; ');
      add.push(error(`${rel}: frontmatter inválido — ${why}`));
      continue;
    }
    const a = parsed.data;
    seen.add(a.name);

    if (!(ROSTER as readonly string[]).includes(a.name)) {
      add.push(
        error(
          `${rel}: agente "${a.name}" não pertence ao elenco A0–A11 (ADR-023, ADR-049, ADR-057)`,
        ),
      );
    }
    if (!MODELS.has(a.model))
      add.push(error(`${rel}: model "${a.model}" inválido (use opus, sonnet ou haiku)`));

    const denied = new Set(a.disallowedTools.split(/[,\s]+/).filter(Boolean));
    for (const tool of MUST_DENY) {
      if (!denied.has(tool))
        add.push(error(`${rel}: INV-018 — disallowedTools precisa negar ${tool}`));
    }

    const hasDenyHook = a.hooks.PreToolUse.some(
      (h) => h.matcher === 'mcp__.*' && h.hooks.some((x) => x.command.includes(DENY_HOOK)),
    );
    if (!hasDenyHook)
      add.push(error(`${rel}: INV-018 — falta o hook PreToolUse "${DENY_HOOK}" para mcp__.*`));

    for (const s of a.skills) {
      referencedSkills.add(s);
      if (!existsSync(join(root, SKILLS_DIR, s, 'SKILL.md')))
        add.push(error(`${rel}: skill "${s}" não existe`));
    }

    if (!/<role>[\s\S]*<\/role>/.test(fm.body)) add.push(error(`${rel}: falta o bloco <role>`));
    if (!/<rules>[\s\S]*<\/rules>/.test(fm.body)) add.push(error(`${rel}: falta o bloco <rules>`));

    for (const ref of fm.body.matchAll(/knowledge\/[A-Za-z0-9_./-]+\.(?:md|yaml)/g)) {
      knowledgeRefs.add(ref[0]);
      if (!existsSync(join(root, ref[0])))
        add.push(error(`${rel}: cita ${ref[0]}, que não existe`));
    }
  }

  for (const name of ROSTER) {
    if (!seen.has(name))
      add.push(
        error(
          `${AGENTS_DIR}: falta o agente "${name}" do elenco A0–A11 (ADR-023, ADR-049, ADR-057)`,
        ),
      );
  }
  for (const s of builderSkills) {
    if (referencedSkills.has(s))
      add.push(
        error(
          `${SKILLS_DIR}/${s}: é skill do agente de código (skills-lock.json); nenhum agente da loja pode usá-la`,
        ),
      );
  }
  for (const s of skills) {
    if (!referencedSkills.has(s))
      add.push(warning(`${SKILLS_DIR}/${s}: nenhum agente usa esta skill`));
  }

  // ---- hooks e configuração -----------------------------------------------------------------
  for (const hook of [DENY_HOOK, GUARD_HOOK]) {
    const rel = `.claude/hooks/${hook}`;
    if (!existsSync(join(root, rel))) add.push(error(`${rel} não existe`));
    else if (!isExecutable(join(root, rel))) add.push(error(`${rel} não é executável (chmod +x)`));
  }

  if (existsSync(join(root, '.claude/settings.json'))) {
    try {
      const settings = JSON.parse(read(root, '.claude/settings.json')) as {
        hooks?: { PreToolUse?: { matcher?: string; hooks?: { command?: string }[] }[] };
        permissions?: { deny?: string[] };
      };
      const guarded = settings.hooks?.PreToolUse?.some(
        (h) => h.matcher === 'mcp__.*' && h.hooks?.some((x) => x.command?.includes(GUARD_HOOK)),
      );
      if (!guarded)
        add.push(error(`.claude/settings.json: falta o hook ${GUARD_HOOK} para mcp__.*`));
      if (!settings.permissions?.deny?.some((d) => d.includes('.claude/hooks'))) {
        add.push(
          error(
            '.claude/settings.json: os hooks precisam estar protegidos contra edição (permissions.deny)',
          ),
        );
      }
    } catch {
      add.push(error('.claude/settings.json não é um JSON válido'));
    }
  } else {
    add.push(error('.claude/settings.json não existe'));
  }

  if (existsSync(join(root, '.mcp.json'))) {
    try {
      const mcp = JSON.parse(read(root, '.mcp.json')) as {
        mcpServers?: Record<string, { url?: string; env?: Record<string, string> }>;
      };
      const klaviyo = mcp.mcpServers?.klaviyo?.url ?? '';
      if (klaviyo && !klaviyo.includes('read-only=true')) {
        add.push(
          error('.mcp.json: o servidor do Klaviyo no modo manual precisa de ?read-only=true'),
        );
      }
      const googleAds = mcp.mcpServers?.['google-ads'];
      if (googleAds) add.push(...checkGoogleAdsReadOnly(root, googleAds.env ?? {}));
    } catch {
      add.push(error('.mcp.json não é um JSON válido'));
    }
  }

  result.notes.push(
    `${seen.size} agentes · ${skills.length} skills · ${knowledgeRefs.size} arquivos de conhecimento citados`,
  );
  return result;
}
