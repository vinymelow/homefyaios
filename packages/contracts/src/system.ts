/**
 * A operação do sistema pela interface (M11; ADR-051; IMPLEMENTATION.md §17.6; ROADMAP T-1113 a T-1115): a versão no ar e a disponível, o pedido
 * "atualizar para a versão X" (`POST /api/system/updates`), a saúde da VPS (CPU, memória, disco, último backup, processos) e o convite de primeiro
 * acesso (`POST /auth/invites`).
 *
 * Quem atualiza é o `alfred-updater` (o único processo com o socket do Docker, sem credencial de loja ou de anúncio): a API grava o PEDIDO do dono
 * com passkey recente e o evento `system.update_requested`; o updater só aceita a versão que ele mesmo viu publicada e um pedido que tem esse
 * evento no Ledger. Nenhum esquema daqui tem campo para token, senha ou chave (INV-008).
 *
 * Fora do índice principal, como `studio` e `dreamina`: só a tela Ajustes importa (INV-023). Uso: `import { SystemStatus } from '@homefy/contracts/system'`.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from './primitives';

const strict = z.strictObject;

/**
 * A versão de uma publicação (T-1113): a data UTC do build e o número da execução do CI, `AAAA.MM.DD.N` (ex.: `2026.10.29.57`). É a tag das
 * imagens no GHCR (ao lado da do commit) e o que o dono vê na tela. Só esta forma pode ser pedida: nada de `latest` nem de um commit solto.
 */
export const RELEASE_VERSION_PATTERN = '^[0-9]{4}\\.[0-9]{2}\\.[0-9]{2}\\.[0-9]{1,6}$';
export const ReleaseVersion = z
  .string()
  .regex(new RegExp(RELEASE_VERSION_PATTERN), 'versão no formato AAAA.MM.DD.N');
export type ReleaseVersion = z.infer<typeof ReleaseVersion>;

/** Compara duas versões `AAAA.MM.DD.N` pelos números (negativo: `a` é mais velha). */
export function compareReleaseVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * A versão em que o sistema está: uma publicação, ou `local` (desenvolvimento e testes, imagens construídas na máquina). Texto curto e sem
 * espaço; nunca vem do navegador.
 */
export const RunningVersion = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

/**
 * O andamento de um pedido de atualização. `queued`: esperando o updater; `running`: em andamento (ver `phase`); `updated`: a versão nova está no
 * ar e saudável; `rolled_back`: algo falhou e o sistema VOLTOU sozinho para a versão anterior; `failed`: falhou e a volta também falhou (o dono
 * precisa do `infra/update.sh`); `expired`: o updater não pegou o pedido no prazo e nada aconteceu (INV-011).
 */
export const SYSTEM_UPDATE_STATUSES = [
  'queued',
  'running',
  'updated',
  'rolled_back',
  'failed',
  'expired',
] as const;
export const SystemUpdateStatus = z.enum(SYSTEM_UPDATE_STATUSES);
export type SystemUpdateStatus = z.infer<typeof SystemUpdateStatus>;
export const SYSTEM_UPDATE_FINAL: readonly SystemUpdateStatus[] = [
  'updated',
  'rolled_back',
  'failed',
  'expired',
];

/** As etapas, na ordem: cópia do banco, baixar as imagens, migrar, subir, conferir a saúde; `rollback` quando volta à anterior. */
export const SYSTEM_UPDATE_PHASES = [
  'backup',
  'pull',
  'migrate',
  'up',
  'health',
  'rollback',
] as const;
export const SystemUpdatePhase = z.enum(SYSTEM_UPDATE_PHASES);
export type SystemUpdatePhase = z.infer<typeof SystemUpdatePhase>;

/** O nome do arquivo da cópia do banco (na pasta de cópias da VPS), sem caminho. */
export const BackupRef = z.string().regex(/^[A-Za-z0-9._-]{1,120}$/);

export const SystemUpdateView = strict({
  id: Uuid,
  fromVersion: RunningVersion,
  targetVersion: ReleaseVersion,
  status: SystemUpdateStatus,
  phase: SystemUpdatePhase.nullable(),
  /** Uma frase curta escrita pelo Alfred (nunca saída do Docker, INV-004). */
  message: z.string().max(200).nullable(),
  backupRef: BackupRef.nullable(),
  requestedAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
});
export type SystemUpdateView = z.infer<typeof SystemUpdateView>;

/** O estado de um processo da pilha, como o Docker o vê. `missing`: o serviço não tem contêiner. */
export const PROCESS_STATES = [
  'healthy',
  'running',
  'starting',
  'unhealthy',
  'restarting',
  'exited',
  'missing',
] as const;
export const ProcessState = z.enum(PROCESS_STATES);
export type ProcessState = z.infer<typeof ProcessState>;

export const SystemProcess = strict({
  /** O serviço do Compose (`alfred-api`, `jarvis`, `postgres`…). */
  name: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  state: ProcessState,
});
export type SystemProcess = z.infer<typeof SystemProcess>;

const Bytes = z.number().int().min(0);
const Percent = z.number().min(0).max(100);

export const SystemBackup = strict({ ref: BackupRef, at: IsoDateTime, bytes: Bytes });
export type SystemBackup = z.infer<typeof SystemBackup>;

/** Uma leitura da VPS pelo updater (a cada minuto, por padrão). */
export const SystemHealth = strict({
  sampledAt: IsoDateTime,
  cpuPct: Percent,
  memUsedBytes: Bytes,
  memTotalBytes: Bytes,
  diskUsedBytes: Bytes,
  diskTotalBytes: Bytes,
  processes: z.array(SystemProcess),
  lastBackup: SystemBackup.nullable(),
});
export type SystemHealth = z.infer<typeof SystemHealth>;

/** CPU ou disco acima do limite por mais tempo que o prazo (ADR-051 ponto 3): a recomendação é subir de plano. */
export const SystemWarning = strict({
  kind: z.enum(['cpu', 'disk']),
  /** A média da janela, em %. */
  pct: Percent,
  /** Há quantos minutos está acima do limite (pelo menos o prazo). */
  minutes: z.number().int().min(0),
});
export type SystemWarning = z.infer<typeof SystemWarning>;

/**
 * O estado de cada integração em cada processo da Alfred (M11; ADR-053; T-1118). Sem a credencial ou a configuração de uma plataforma, o processo
 * SOBE e a integração fica desligada (INV-011); a tela Saúde mostra o que falta e onde conectar. Ao salvar em Conexões, o processo recarrega
 * sozinho, sem reiniciar o contêiner (`reloads`, `loadedAt`).
 */
export const ALFRED_PROCESSES = [
  'alfred-api',
  'alfred-scheduler',
  'alfred-agents',
  'alfred-executor',
] as const;
export const AlfredProcess = z.enum(ALFRED_PROCESSES);
export type AlfredProcess = z.infer<typeof AlfredProcess>;

/** O que o dono lê para cada integração (a mesma chave pode existir em dois processos: leitura no agendador, escrita no executor). */
export const INTEGRATION_LABELS = {
  shopify: 'Loja (Shopify)',
  shopify_webhooks: 'Webhooks da Shopify',
  whatsapp: 'WhatsApp (envio)',
  whatsapp_inbound: 'WhatsApp (ordens do dono)',
  voice: 'Voz (Ultravox)',
  media_read: 'Vídeos na tela (R2, leitura)',
  storage: 'Armazenamento (R2)',
  meta: 'Meta Ads',
  healthchecks: 'Alerta de VPS fora do ar',
  anthropic: 'Agentes (Claude)',
  winninghunter: 'WinningHunter',
  apify: 'Apify',
  video: 'Vídeo (Kling ou Veo)',
  dreamina: 'Dreamina',
  images: 'Imagens da página',
  klaviyo: 'Klaviyo',
  access_gate: 'Login Google (domínio do Jarvis)',
  meta_social_webhook: 'Direct automático (receber comentários)',
  meta_social: 'Direct automático (enviar o link)',
  meta_social_posts: 'Direct automático (ler os posts publicados)',
} as const;
export type IntegrationId = keyof typeof INTEGRATION_LABELS;
export const INTEGRATION_IDS = Object.keys(INTEGRATION_LABELS) as [
  IntegrationId,
  ...IntegrationId[],
];
export const IntegrationIdSchema = z.enum(INTEGRATION_IDS);

/** `serviço.campo` do catálogo do cofre (o que falta conectar). */
export const CredentialSlotId = z.string().regex(/^[a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,30}$/);

export const IntegrationStatus = strict({
  integration: IntegrationIdSchema,
  /** `on`: ligada; `off`: desligada (falta credencial, ou a plataforma recusou no boot). */
  state: z.enum(['on', 'off']),
  /** Ligada contra um serviço falso (desenvolvimento e testes, INV-013). */
  simulated: z.boolean(),
  /** Os campos de Conexões que faltam. */
  missing: z.array(CredentialSlotId).max(12),
  /** Uma frase curta do Alfred (nunca o que a plataforma respondeu, INV-004). */
  detail: z.string().max(200).nullable(),
});
export type IntegrationStatus = z.infer<typeof IntegrationStatus>;

export const ProcessIntegrations = strict({
  process: AlfredProcess,
  /** Quando o processo subiu (o mesmo PID: recarregar não muda). */
  startedAt: IsoDateTime,
  /** Quando carregou a configuração atual (boot ou recarga do cofre). */
  loadedAt: IsoDateTime,
  /** Quantas vezes recarregou sem reiniciar. */
  reloads: z.number().int().min(0),
  integrations: z.array(IntegrationStatus),
});
export type ProcessIntegrations = z.infer<typeof ProcessIntegrations>;

/**
 * "Verificar agora" (G-203): o pedido mais recente do dono para o updater reler o canal de versões. `doneAt` nulo = ainda conferindo;
 * `ok` falso = o updater não conseguiu ler o canal (a versão mostrada é a última conhecida).
 */
export const SystemChannelCheck = strict({
  requestedAt: IsoDateTime,
  doneAt: IsoDateTime.nullable(),
  ok: z.boolean(),
});
export type SystemChannelCheck = z.infer<typeof SystemChannelCheck>;

/** A resposta de `POST /api/system/check` (202): o pedido gravado, ou o que já estava aberto. */
export const SystemCheckAccepted = strict({ check: SystemChannelCheck });
export type SystemCheckAccepted = z.infer<typeof SystemCheckAccepted>;

export const SystemStatus = strict({
  current: RunningVersion.nullable(),
  /** A versão publicada mais nova que o updater viu; `null` sem leitura ainda. */
  available: ReleaseVersion.nullable(),
  /** `true` quando há versão nova para instalar. */
  updateAvailable: z.boolean(),
  /** O updater respondeu há pouco (`false`: o botão Atualizar fica desligado, INV-011). */
  updaterOnline: z.boolean(),
  updaterSeenAt: IsoDateTime.nullable(),
  /** O pedido mais recente (em andamento ou o último terminado). */
  update: SystemUpdateView.nullable(),
  /** A última conferência pedida pelo dono ("Verificar agora"); `null` se nunca pediu. Opcional: uma API anterior a 0042 não manda. */
  channelCheck: SystemChannelCheck.nullable().optional(),
  health: SystemHealth.nullable(),
  warnings: z.array(SystemWarning),
  /** Cada processo da Alfred e as integrações dele (ADR-053), na ordem de `ALFRED_PROCESSES`; o processo que nunca relatou não aparece. */
  integrations: z.array(ProcessIntegrations),
  /** Os limites em vigor (configuração do `alfred-api`), para a tela dizer quando avisa. */
  thresholds: strict({
    cpuPct: Percent,
    diskPct: Percent,
    minutes: z.number().int().min(1),
  }),
});
export type SystemStatus = z.infer<typeof SystemStatus>;

/** "Atualizar": a versão que a tela mostrou como disponível. A API confere de novo contra a que o updater viu. */
export const SystemUpdateRequest = strict({ targetVersion: ReleaseVersion });
export type SystemUpdateRequest = z.infer<typeof SystemUpdateRequest>;

export const SystemUpdateAccepted = strict({ update: SystemUpdateView });
export type SystemUpdateAccepted = z.infer<typeof SystemUpdateAccepted>;

/**
 * O convite de primeiro acesso (T-1115): um link de uso único que registra a passkey de um aparelho. O segredo vai no FRAGMENTO (`#…`), que o
 * navegador não manda ao servidor nem aos logs da borda. A resposta só existe para quem pediu (a sessão com passkey recente, ou o terminal da VPS).
 */
export const AccessInvite = strict({
  /** O link completo, para abrir no aparelho (celular ou notebook). */
  url: z.url(),
  expiresAt: IsoDateTime,
});
export type AccessInvite = z.infer<typeof AccessInvite>;
