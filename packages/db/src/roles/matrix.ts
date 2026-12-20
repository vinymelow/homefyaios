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

/**
 * `updater_rw` (M11; ADR-051): o do `alfred-updater`, que tem o socket do Docker e NENHUMA credencial de plataforma. Só anda com o pedido de
 * atualização, grava a saúde da VPS e assina eventos como `system`.
 */
export const ROLE_NAMES = [
  'api_rw',
  'agents_rw',
  'executor_rw',
  'scheduler_rw',
  'updater_rw',
] as const;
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
  // O orquestrador propõe como `system` (só ele consegue declarar essa origem, ADR-033); quem avalia e anda com o status
  // é o motor de políticas no API.
  proposals: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE(status,expires_at)'],
    agents_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT'],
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
  // O executor lê o nível para reavaliar a política no instante da execução (INV-002); só a API o altera.
  autonomy_levels: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // Todo worker lê o nível antes de cada tarefa (INV-014); só funções SECURITY DEFINER o alteram.
  killswitch: everyoneReads,

  // --- Catálogo (M1) ----------------------------------------------------------------------------
  // O envio de um produto (M2) acha ou cria o fornecedor pelo nome: só o dono, pela API.
  suppliers: { ...everyoneReads, api_rw: ['SELECT', 'INSERT'] },
  // O sincronizador (ADR-032) escreve só o ESPELHO da Shopify: custo, fornecedor, categoria, mercado e ESTÁGIO não
  // estão na lista de colunas, então um erro de código não consegue sobrescrever o que é do dono e do orquestrador.
  // M2: o dono (api_rw) envia produtos (nascem em SUBMITTED, por gatilho) e preenche os campos dele; o orquestrador
  // (scheduler_rw, ADR-033) é quem muda o ESTÁGIO e grava a categoria que o A1 identificou. Ninguém mais escreve aqui.
  // ADR-059: `shopify_gid` entra na lista do scheduler_rw para LIGAR o rascunho recém-criado na loja ao produto do Alfred
  // (o orquestrador, ao ver a ação concluída, ou o sincronizador, ao ver a etiqueta da proposta). O privilégio não sabe dizer
  // "só de NULL para um GID": quem impõe isso é o gatilho `products_gid_guard` (migração 0043).
  products: {
    api_rw: [
      'SELECT',
      'INSERT(id,title,stage,category,market,source_url,supplier_id,unit_cost_cents,shipping_cost_cents,regulated,notes,created_at,updated_at)',
      'UPDATE(supplier_id,unit_cost_cents,shipping_cost_cents,category,market,source_url,regulated,notes,updated_at)',
    ],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(shopify_gid,handle,title,price_cents,shopify_status,product_type,vendor,tags,seo_title,seo_description,has_text,has_html,media_count,content_hash,shopify_created_at,shopify_updated_at,synced_at,removed_at,updated_at)',
      'UPDATE(stage,category)',
    ],
  },
  product_variants: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT', 'UPDATE'],
  },
  // Imutável por gatilho. Cada tipo tem um dono, por gatilho (0012): o executor grava só `pre_write` (o estado de antes de uma
  // escrita, base da reversão); o sincronizador grava `initial` e `nightly`.
  shopify_snapshots: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT', 'INSERT'],
  },
  catalog_syncs: { api_rw: ['SELECT'], scheduler_rw: ['SELECT', 'INSERT', 'UPDATE'] },
  scheduled_runs: { scheduler_rw: ['SELECT', 'INSERT'] },

  // --- Product Engine (M2; ADR-033, ADR-034) ----------------------------------------------------
  // O orquestrador (scheduler_rw) é dono da execução; os agentes (agents_rw) produzem artefatos, fatos, evidências e
  // custos e nunca leem nem escrevem parâmetro financeiro, execução de playbook, política ou aprovação.
  playbook_versions: { ...everyoneReads, scheduler_rw: ['SELECT', 'INSERT'] },
  workflow_runs: {
    ...everyoneReads,
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(state,current_step,context,block_reason,sla_due_at,ended_at)',
    ],
  },
  workflow_steps: {
    ...everyoneReads,
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(status,output_artifact,outcome,error,started_at,ended_at)',
    ],
  },
  agent_tasks: {
    ...everyoneReads,
    agents_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(output,status,num_turns,input_tokens,output_tokens,cost_usd_micros,duration_ms,sdk_session_id,error,finished_at)',
    ],
  },
  // O conteúdo é imutável; o orquestrador anda com o status depois do veredicto (rascunho → auditado ou rejeitado).
  artifacts: {
    ...everyoneReads,
    agents_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT', 'UPDATE(status)'],
  },
  evidence: { ...everyoneReads, agents_rw: ['SELECT', 'INSERT'] },
  // Um fato não se edita: ele é substituído. A confirmação do dono (api_rw) é uma linha nova com `verified_by`.
  product_facts: {
    ...everyoneReads,
    api_rw: ['SELECT', 'INSERT', 'UPDATE(superseded_by)'],
    agents_rw: ['SELECT', 'INSERT', 'UPDATE(superseded_by)'],
  },
  copy_claims: { ...everyoneReads, agents_rw: ['SELECT', 'INSERT'] },
  // Dinheiro (custo de IA): o processo de agentes só INSERE; não lê o que já foi gasto (ADR-028).
  // M4 (G-87): a API também INSERE (o custo estimado da chamada de voz); a tabela segue imutável por gatilho.
  // M5 (ADR-041): o executor (X5) INSERE o custo do vídeo e LÊ o gasto do dia e do produto para reavaliar os tetos no instante.
  cost_ledger: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['INSERT'],
    scheduler_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT'],
  },

  // --- Canais com o dono (M4; ADR-039, ADR-040) -------------------------------------------------
  // `messages`: só a API cria linhas (a entrada do webhook, a saída em `queued`) e trata a entrada; só o executor (X3) anda com o
  // envio, e nada mais. O scheduler e os agentes não enxergam a conversa do dono (nem o texto dos cartões): INV-025.
  messages: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE(status,handled_note,handled_at)'],
    executor_rw: ['SELECT', 'UPDATE(status,external_id,attempts,last_error,send_after,sent_at)'],
  },
  // --- Criativos UGC (M5; ADR-041, G-114) -------------------------------------------------------
  // `creatives`: três processos, cada um nas suas colunas (e, pelo gatilho, nas suas transições). O motor do scheduler planeja,
  // checa e aplica o Auditor e a amostragem; o X5 do executor gera e guarda o arquivo; a API recebe a revisão do dono. O agente
  // só lê (as ferramentas do A5). Nenhum papel apaga (INV-006).
  creatives: {
    api_rw: [
      'SELECT',
      'UPDATE(status,rejected_by,review_decision,review_reasons,review_note,reviewed_at,reviewed_via)',
    ],
    agents_rw: ['SELECT'],
    executor_rw: [
      'SELECT',
      'UPDATE(status,failure_code,failure_message,provider_state,provider_job_id,submit_started_at,submitted_at,generated_at,resumes,cost_usd_micros,media_uri,media_sha256,media_bytes,media_type,media,visual,provider_meta)',
    ],
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(status,proposal_id,failure_code,failure_message,rejected_by,checks,checks_passed,checked_at,audit_task_id,audit_verdict,audit_issues,audited_at,sampled,sample_reason,reviewed_at,reviewed_via)',
    ],
  },
  // --- Ativos da página (M5b; ADR-046, T-532) -----------------------------------------------------
  // Mesmo molde de `creatives`: o motor do scheduler planeja e decide a porta dos ativos; o X5 do executor gera e guarda o arquivo; a API e os
  // agentes só leem. O gatilho confere as arestas do estado e o arquivo/custo gravados uma vez só. Nenhum papel apaga (INV-006).
  page_assets: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: [
      'SELECT',
      'UPDATE(status,failure_code,failure_message,submit_started_at,generated_at,cost_usd_micros,media_uri,media_sha256,media_bytes,media_type,media_width,media_height,provider_meta)',
    ],
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(status,proposal_id,failure_code,failure_message,decided_at)',
    ],
  },
  // --- Anúncios em modo sombra (M6; ADR-047, T-604) ----------------------------------------------
  // A ingestão e o E1 rodam no scheduler (leitura da plataforma com token SÓ de leitura): ele espelha contas e entidades, grava as métricas
  // (só-acréscimo) e os registros de sombra. O X2 (executor) só CRIA entidade pausada e muda estado e orçamento (INV-001, INV-006). A API só
  // lê e registra a resposta do dono. Nenhum papel apaga.
  ad_accounts: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(name,currency,time_zone,state,spend_cap_cents,ingestible,last_synced_at,last_metrics_at)',
    ],
  },
  ad_entities: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT', 'UPDATE(status,daily_budget_cents)'],
    scheduler_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(name,status,daily_budget_cents,product_id,creative_id,e1_state,e1_state_at)',
    ],
  },
  metrics_daily: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT'],
  },
  ad_shadow_proposals: {
    api_rw: ['SELECT', 'UPDATE(answer,answered_at)'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT'],
  },
  // O cofre de credenciais (M7; ADR-045): a API grava versões e revogações e LÊ só as colunas que não são o texto cifrado; cada processo
  // lê o texto cifrado das linhas endereçadas a ele (segurança por linha, migração 0026) e só ele tem a chave privada para decifrar. Os
  // testes de conexão são gravados pelo processo dono da credencial (só leitura na conta). Ninguém apaga nem altera (INV-009).
  credential_versions: {
    api_rw: [
      'INSERT',
      'SELECT(id,service,field,reader,is_write,version,key_id,last4,created_at,created_by)',
    ],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // Os processos leitores precisam saber se a credencial foi revogada (a revogação não tem segredo): revogada, o cofre decide e a variável
  // de ambiente de reserva NÃO volta a valer (ADR-045 pontos 5 e 7).
  credential_revocations: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // A API grava o teste da Ultravox (ADR-052: o único campo que ela abre, por `vault_sealed_for_api()`).
  credential_tests: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT', 'INSERT'],
  },
  // Atualizar pela interface (M11; ADR-051): a API grava só o PEDIDO do dono (`id`, `from_version`, `target_version`) e o lê; o updater anda com o
  // estado. Ninguém apaga; terminado não muda (gatilho). A saúde da VPS é do updater (só-acréscimo); a API a lê para a tela Ajustes.
  system_update_requests: {
    api_rw: ['SELECT', 'INSERT(id,from_version,target_version)'],
    updater_rw: [
      'SELECT',
      'UPDATE(status,phase,backup_ref,message,started_at,finished_at,updated_at)',
    ],
  },
  system_health_samples: {
    api_rw: ['SELECT'],
    updater_rw: ['SELECT', 'INSERT'],
  },
  // "Verificar agora" (0042; G-203): a API grava só o pedido (o id); o updater marca que conferiu e a versão que viu.
  system_channel_checks: {
    api_rw: ['SELECT', 'INSERT(id)'],
    updater_rw: ['SELECT', 'UPDATE(done_at,seen_version)'],
  },
  // O estado de cada integração em cada processo (M11; ADR-053): cada processo grava só as linhas dele pela função
  // `report_process_integrations()` (o processo sai do papel da conexão); a API lê para a tela Saúde e o `/readyz`.
  process_integrations: {
    api_rw: ['SELECT'],
  },
  // A Dreamina pelo Jarvis (M11; ADR-050): a API grava só o PEDIDO do dono (`id` e `action`) e o lê; o executor, dono da sessão da CLI, anda
  // com o estado (o código de login enquanto espera, o resultado, a conta). Ninguém apaga; um pedido terminado não muda (gatilho).
  dreamina_requests: {
    api_rw: ['SELECT', 'INSERT(id,action)'],
    executor_rw: [
      'SELECT',
      'UPDATE(status,verification_uri,user_code,code_expires_at,ok,message,account_name,account_credits,credits_expire_at,account_checked_at,started_at,finished_at,updated_at)',
    ],
  },
  // Os relatórios do A8 (M7; G-176): o processo dos agentes os grava (só-acréscimo; ninguém altera nem apaga); a API os lê para o Jarvis e o
  // agendador para o briefing de segunda. O A8 não tem ferramenta de escrita em conta nenhuma (INV-001).
  insight_reports: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT'],
  },
  // Os rascunhos de e-mail do A9 (M7; G-179): o processo dos agentes os grava (só-acréscimo); a API os lê para o Jarvis. O A9 não tem ferramenta de
  // escrita em conta nenhuma (INV-001): quem põe o rascunho no Klaviyo é o dono, à mão. "Colei no Klaviyo" é registro do DONO, gravado pela API.
  // O executor X3 lê o rascunho para criá-lo no Klaviyo, em rascunho, depois da aprovação do dono (T-730; ADR-071).
  retention_drafts: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // O que o X3 criou no Klaviyo (templates e a campanha em RASCUNHO): só ele grava (só-acréscimo); a API lê para a tela E-mail.
  retention_klaviyo_drafts: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT'],
  },
  // M15 (ADR-073): comentário vira DM. A ligação post → produto: só o X6 grava (depois da aprovação do dono) e só ele a desliga (duas colunas,
  // uma vez; o gatilho impõe). Todos leem: não tem dado de cliente.
  social_post_links: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT', 'UPDATE(unlinked_at,unlink_proposal_id)'],
    scheduler_rw: ['SELECT'],
  },
  // O comentário: só a API grava (o webhook, com a assinatura conferida); só-acréscimo. Tem o HASH de quem comentou: os agentes NÃO leem (INV-004).
  social_comments: {
    api_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // A DM: só o X6 grava, `sending` antes do efeito e o fim depois. A API e o agendador (briefing) leem; os agentes, não.
  social_messages: {
    api_rw: ['SELECT'],
    executor_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(link_id,status,skip_reason,mode,dm_ref,reply_id,rollback_ref,updated_at)',
    ],
    scheduler_rw: ['SELECT'],
  },
  retention_draft_pastes: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // Sinais da loja (M12; ADR-055 §6): a API grava (o webhook da Shopify e a fonte falsa chegam por ela); todos leem; ninguém apaga (INV-006, INV-009).
  store_signals: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // O rascunho de resposta pré-venda: o agendador o escreve (fake, M12) e o A9 (processo dos agentes) o escreverá com modelo; a API e o executor leem.
  retention_reply_drafts: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT', 'INSERT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT', 'INSERT'],
  },
  // O envio (falso) da resposta: só o executor grava, na aprovação do dono; a API lê.
  retention_reply_sends: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT'],
  },
  // Aprendizado e estúdio de agentes (M11; ADR-049): tudo só-acréscimo. A queixa, a decisão sobre uma revisão, o caso de regressão e o registro de
  // agentes são atos do DONO, gravados pela API. O Instrutor (processo dos agentes) só propõe: grava revisões e pedidos de construção, nunca as
  // decisões (aplicar é do dono, ADR-049 §3). O carregador de prompts, no processo dos agentes, lê as revisões aplicadas. O executor não toca.
  owner_feedback: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // "Aprovar ou Ajustar" (M12; ADR-055 §3): cada "Ajustar" é um ato do dono, gravado pela API. O agendador (retro do A8) e o Instrutor leem.
  delivery_adjustments: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  agent_revisions: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT'],
  },
  agent_revision_decisions: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  agent_eval_cases: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
  },
  agent_registry: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  build_requests: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT', 'INSERT'],
  },
  creative_reviews: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    executor_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // --- Descoberta de produtos (M5a; ADR-044 §9, G-154) ------------------------------------------
  // O trabalho do lote (busca no WinningHunter, análise do A1, dossiê e escrita dos candidatos) roda no PROCESSO DOS AGENTES,
  // porque a credencial de leitura do WH só existe lá (G-154). Por isso `agents_rw` é quem abre e fecha o lote e grava os
  // candidatos; o scheduler (domingo) e a API (lote manual) só DISPARAM, pela fila (PGBOSS_ROLES), e leem para a tela. O
  // candidato é imutável (só-acréscimo), então `agents_rw` só o INSERE. Ninguém apaga (INV-006).
  discovery_batches: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT', 'INSERT', 'UPDATE(status,closed_at,found,recommended,short_reason)'],
    scheduler_rw: ['SELECT'],
  },
  discovery_candidates: {
    api_rw: ['SELECT'],
    agents_rw: ['SELECT', 'INSERT'],
    scheduler_rw: ['SELECT'],
  },
  // A seleção (porta 1, G-161): a escolha é do dono, então a API a grava (só-acréscimo), junto do produto e do evento. Ninguém mais escreve.
  discovery_selections: {
    api_rw: ['SELECT', 'INSERT'],
    agents_rw: ['SELECT'],
    scheduler_rw: ['SELECT'],
  },
  // A voz é da API: a chave da Ultravox só existe nela (INV-026), então só ela guarda a chamada e a confirmação.
  // `untrusted_turn_at` (0037, M12): a marca da fala com conteúdo citado, que a API liga e desliga a cada fala do dono (INV-004).
  voice_calls: {
    api_rw: [
      'SELECT',
      'INSERT',
      'UPDATE(ended_at,ended_by,seconds,cost_usd_micros,untrusted_turn_at)',
    ],
  },
  voice_confirmations: {
    api_rw: ['SELECT', 'INSERT', 'UPDATE(heard_at,consumed_at)'],
  },
  // O anexo do dono (ADR-067): só-acréscimo (um gatilho recusa UPDATE e DELETE). A API o grava porque o arquivo ainda não vai ao R2 (a API não tem a
  // credencial de escrita dele, INV-001). Os agentes só LEEM (ADR-068): as ferramentas `list_owner_attachments` e `view_owner_attachment`
  // (A1, A10, A11); nenhum outro processo enxerga a tabela.
  owner_attachments: { api_rw: ['SELECT', 'INSERT'], agents_rw: ['SELECT'] },

  // --- Identidade (só a API toca) ---------------------------------------------------------------
  operator: { api_rw: ['SELECT', 'INSERT', 'UPDATE'] },
  passkeys: { api_rw: ['SELECT', 'INSERT', 'UPDATE'] },
  // O portão Google do domínio (M13; ADR-056): só a API lê e muda a lista de e-mails permitidos (o dono, com a passkey recente).
  access_allowed_emails: { api_rw: ['SELECT', 'INSERT', 'UPDATE(added_at,removed_at)'] },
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
  // Só a resposta "o teto de IA do dia foi atingido?": o processo dos agentes continua sem ler `limits` e `cost_ledger` (G-208).
  ai_daily_cap_reached: ['agents_rw'],
  actor_allowed_for_role: [],
  forbid_mutation: [],
  notify_event: [],
  proposal_transition_ok: [],
  proposals_guard: [],
  proposals_insert_guard: [],
  approvals_guard: [],
  actions_guard: [],
  actions_insert_guard: [],
  products_insert_guard: [],
  // M15 (ADR-073): ligação só se desliga uma vez; DM só anda para a frente.
  social_post_links_guard: [],
  social_messages_guard: [],
  products_gid_guard: [],
  workflow_runs_guard: [],
  workflow_steps_guard: [],
  agent_tasks_guard: [],
  artifacts_guard: [],
  product_facts_insert_guard: [],
  product_facts_guard: [],
  copy_claims_guard: [],
  shopify_snapshots_insert_guard: [],
  message_transition_ok: [],
  messages_insert_guard: [],
  messages_guard: [],
  voice_calls_guard: [],
  owner_attachments_guard: [],
  voice_confirmations_guard: [],
  creative_transition_ok: [],
  page_asset_transition_ok: [],
  creatives_insert_guard: [],
  creatives_guard: [],
  page_assets_insert_guard: [],
  page_assets_guard: [],
  ad_accounts_guard: [],
  ad_entities_insert_guard: [],
  ad_entities_guard: [],
  metrics_daily_insert_guard: [],
  ad_shadow_insert_guard: [],
  ad_shadow_guard: [],
  discovery_batches_guard: [],
  dreamina_requests_guard: [],
  system_update_requests_guard: [],
  access_allowed_emails_cap: [], // gatilho do teto de e-mails do portão Google (0040)
  // O updater confere que a ordem do dono está no Ledger sem ler o Ledger (M11; ADR-051).
  system_update_order_recorded: ['updater_rw'],
  // A API abre só as linhas do cofre endereçadas a ela, a chave da Ultravox (ADR-052), sem privilégio no texto cifrado da tabela.
  vault_sealed_for_api: ['api_rw'],
  // Cada processo da Alfred relata as integrações dele (ADR-053); a função tira o processo do papel, ninguém escreve pelo outro.
  report_process_integrations: ['api_rw', 'scheduler_rw', 'agents_rw', 'executor_rw'],
};

/**
 * Esquema do pg-boss: quem enfileira ou consome. O scheduler despacha e supervisiona (M0/M1); a API consome
 * `policy.evaluate` e os agentes consomem `agents.run` (M2, ADR-033); o executor consome `executor.run` (M3, ADR-036).
 */
export const PGBOSS_ROLES: readonly RoleName[] = [
  'scheduler_rw',
  'api_rw',
  'agents_rw',
  'executor_rw',
];

export const parsePrivilege = (p: TablePrivilege): { kind: string; columns: string[] } => {
  const m = /^(SELECT|INSERT|UPDATE|DELETE)(?:\(([a-z0-9_,]+)\))?$/.exec(p);
  if (!m?.[1]) throw new Error(`privilégio inválido na matriz: "${p}"`);
  return { kind: m[1], columns: m[2] ? m[2].split(',') : [] };
};
