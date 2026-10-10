/**
 * Matriz declarativa de privilégios (ADR-027, INV-021, IMPLEMENTATION.md §5.6).
 *
 * Princípio: privilégio mínimo e decisão EXPLÍCITA. Toda tabela, sequência e função do esquema `public` precisa
 * aparecer aqui, mesmo que a decisão seja "ninguém" (`{}`); o teste `roles.test.ts` falha se algo existir no banco
 * sem decisão, ou se a matriz citar algo que não existe. A matriz é reaplicada após cada migração (applyGrants).
 *
 * Escrita no Ledger NÃO está aqui: só a função `append_event` insere em `events` (INV-009).
 * Nenhum papel de aplicação tem DELETE em tabela de domínio (INV-006). As exceções são efêmeras (EPHEMERAL).
 */

export const ROLE_NAMES = ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

/** `SELECT`, `INSERT`, `UPDATE`, `DELETE` ou `UPDATE(coluna,coluna)` (privilégio por coluna). */
export type TablePrivilege = string;
type Grants = Partial<Record<RoleName, readonly TablePrivilege[]>>;

const ALL: readonly RoleName[] = ROLE_NAMES;
const everyoneReads: Grants = {
  api_rw: ['SELECT'],
  agents_rw: ['SELECT'],
  executor_rw: ['SELECT'],
  scheduler_rw: ['SELECT'],
};

/** Tabelas efêmeras: o único lugar onde `DELETE` é permitido (limpeza de expirados e consumo de desafios). */
export const EPHEMERAL_TABLES = [
  'sessions',
  'bootstrap_codes',
  'webauthn_challenges',
  'api_idempotency',
] as const;

export const TABLE_GRANTS: Record<string, Grants> = {
  // --- Ledger -----------------------------------------------------------------------------------
  events: everyoneReads, // inserção só por append_event()
  event_types: everyoneReads,
  event_dispatch: { api_rw: ['SELECT'], scheduler_rw: ['SELECT', 'INSERT'] }, // outbox do despachante (lacuna G-02)
  webhook_receipts: { api_rw: ['SELECT', 'INSERT'] },

  // --- Governança e execução --------------------------------------------------------------------
  // A API (motor de políticas, ADR-028) cria propostas do operador e anda com o status; o executor só muda
  // status por mark_proposal(). Agentes inserem propostas e nunca as alteram.
  proposals: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE(status,expires_at)'],
    agents_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  policy_decisions: {
    api_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  approvals: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  actions: {
    api_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT', 'UPDATE'],
    scheduler_rw: ['SELECT'],
  },
  limits: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  autonomy_levels: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE'],
    scheduler_rw: ['SELECT'],
  },
  // Todo worker lê o nível antes de cada tarefa (INV-014); só funções SECURITY DEFINER o alteram.
  killswitch: everyoneReads,

  // --- Catálogo (M1) ----------------------------------------------------------------------------
  suppliers: everyoneReads, // quem escreve entra com o M2 (envio de produto)
  // O sincronizador (ADR-032) escreve só o ESPELHO da Shopify: custo, fornecedor, categoria, mercado e ESTÁGIO não
  // estão na lista de colunas, então um erro de código não consegue sobrescrever o que é do dono e do orquestrador.
  products: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(handle,title,price_cents,shopify_status,product_type,vendor,tags,seo_title,seo_description,has_text,has_html,media_count,content_hash,shopify_created_at,shopify_updated_at,synced_at,removed_at,updated_at)',
    ],
  },
  product_variants: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT', 'UPDATE'],
  },
  // Imutável por gatilho; o executor ganha INSERT (reason = pre_write) com o M3.
  shopify_snapshots: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT'],
  },
  catalog_syncs: { api_rw: ['SELECT'], scheduler_rw: ['SELECT', 'INSERT', 'UPDATE'] },
  scheduled_runs: { scheduler_rw: ['SELECT', 'INSERT'] },

  // --- Identidade (só a API toca) ---------------------------------------------------------------
  operator: { api_rw: ['SELECT', 'INSERT', 'UPDATE'] },
  passkeys: { api_rw: ['SELECT', 'INSERT', 'UPDATE'] },
  sessions: { api_rw: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  bootstrap_codes: { api_rw: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  webauthn_challenges: { api_rw: ['SELECT', 'INSERT', 'DELETE'] },
  api_idempotency: { api_rw: ['SELECT', 'INSERT', 'DELETE'] },

  // --- Infra ------------------------------------------------------------------------------------
  schema_migrations: {}, // só o dono do esquema
};

export const SEQUENCE_GRANTS: Record<
  string,
  Partial<Record<RoleName, readonly ('USAGE' | 'SELECT')[]>>
> = {
  events_seq_seq: {}, // usada dentro de append_event (SECURITY DEFINER)
  approval_code_seq: { api_rw: ['USAGE'] }, // código curto "#214" do cartão
};

/** EXECUTE por função. Funções internas (gatilhos e auxiliares) não são chamadas por nenhum papel. */
export const FUNCTION_GRANTS: Record<string, readonly RoleName[]> = {
  append_event: ALL,
  raise_killswitch: ['api_rw', 'executor_rw', 'scheduler_rw'], // só sobe: reduz risco (C-11)
  lower_killswitch: ['api_rw'], // a rota exige passkey recente (INV-015)
  mark_proposal: ['executor_rw'],
  actor_allowed_for_role: [],
  forbid_mutation: [],
  notify_event: [],
  proposal_transition_ok: [],
  proposals_guard: [],
  proposals_insert_guard: [],
  approvals_guard: [],
  actions_guard: [],
  actions_insert_guard: [],
};

/** Esquema do pg-boss: o despachante enfileira a partir do `alfred-scheduler`. Outros papéis entram com os consumidores. */
export const PGBOSS_ROLES: readonly RoleName[] = ['scheduler_rw'];

export const parsePrivilege = (p: TablePrivilege): { kind: string; columns: string[] } => {
  const m = /^(SELECT|INSERT|UPDATE|DELETE)(?:\(([a-z0-9_,]+)\))?$/.exec(p);
  if (!m?.[1]) throw new Error(`privilégio inválido na matriz: "${p}"`);
  return { kind: m[1], columns: m[2] ? m[2].split(',') : [] };
};
