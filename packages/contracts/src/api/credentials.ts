/**
 * As credenciais que o dono conecta pelo Painel (`/api/credentials`; ADR-045; IMPLEMENTATION.md §11.2; INV-001, INV-008, INV-015).
 * Esta é a lista FECHADA dos campos que o cofre guarda: cada um diz QUEM o lê (o processo que o decifra) e se é de ESCRITA.
 *
 * Duas regras moram aqui e têm teste:
 *  - uma credencial de escrita só tem o `alfred-executor` como leitor (INV-001): o catálogo não consegue expressar outra coisa;
 *  - o segredo VAI da tela ao servidor e NUNCA volta: nenhum esquema de resposta tem campo para o valor (INV-008). Só o estado
 *    (conectado, versão, últimos 4 caracteres, quando).
 *
 * O navegador não decifra nada. O `alfred-api` decifra UM campo só, a chave da Ultravox (a voz é criada por ele): a exceção estreita da
 * ADR-052 (M11, T-1116; G-173), com o par de chaves próprio dele e uma lista fechada (`API_READABLE_SLOTS`) que um teste confere. Os segredos
 * com que a API VERIFICA o que chega (assinatura de webhook da Shopify e da Evolution) seguem no ambiente do processo.
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';

/** Os processos que decifram: o dono da credencial e mais ninguém. A API só para os campos de `API_READABLE_SLOTS` (ADR-052). */
export const CREDENTIAL_READERS = ['executor', 'agents', 'scheduler', 'api'] as const;
export const CredentialReader = z.enum(CREDENTIAL_READERS);
export type CredentialReader = z.infer<typeof CredentialReader>;

export interface CredentialSlotDefinition {
  service: string;
  field: string;
  /** O que o dono lê na tela. */
  label: string;
  /** Onde o dono encontra este valor na conta do serviço. */
  help: string;
  /** Quem decifra. Credencial de escrita: SÓ `executor` (INV-001). */
  readers: readonly CredentialReader[];
  write: boolean;
  /** A variável de ambiente que vale enquanto não há valor no cofre (ADR-045 ponto 7: reserva e bootstrap). */
  envVar: string;
  /** O processo que faz o "testar conexão" (uma chamada SÓ de leitura com a credencial). Ausente: o campo ainda não tem teste (T-707). */
  testReader?: CredentialReader;
}

const slot = (definition: CredentialSlotDefinition): CredentialSlotDefinition => definition;

export const CREDENTIAL_SLOTS = [
  slot({
    service: 'shopify',
    field: 'token_read',
    label: 'Shopify — token de leitura',
    help: 'Token da app personalizada da loja, só com os escopos de leitura.',
    readers: ['scheduler', 'executor'],
    write: false,
    envVar: 'SHOPIFY_TOKEN_READ',
    testReader: 'scheduler',
  }),
  slot({
    service: 'shopify',
    field: 'token_write',
    label: 'Shopify — token de escrita',
    help: 'Token da mesma app com o escopo de escrever produtos. Só o executor o usa.',
    readers: ['executor'],
    write: true,
    envVar: 'SHOPIFY_TOKEN_WRITE',
  }),
  slot({
    service: 'meta',
    field: 'token_read',
    label: 'Meta Ads — token de leitura',
    help: 'Token do usuário de sistema com permissão só de leitura na conta de anúncios.',
    readers: ['scheduler'],
    write: false,
    envVar: 'META_MCP_TOKEN_READ',
    testReader: 'scheduler',
  }),
  slot({
    service: 'meta',
    field: 'token_write',
    label: 'Meta Ads — token de escrita',
    help: 'Token separado do de leitura (ADR-047). Cria tudo PAUSADO; só o executor o usa.',
    readers: ['executor'],
    write: true,
    envVar: 'META_MCP_TOKEN_WRITE',
  }),
  slot({
    service: 'evolution',
    field: 'api_key',
    label: 'WhatsApp (Evolution) — chave de envio',
    help: 'Chave da instância da Evolution API que envia as mensagens ao dono.',
    readers: ['executor'],
    write: true,
    envVar: 'EVOLUTION_API_KEY_WRITE',
  }),
  slot({
    service: 'kling',
    field: 'api_key',
    label: 'Kling — chave de acesso',
    help: 'Access key da conta de vídeo da Kling.',
    readers: ['executor'],
    write: true,
    envVar: 'KLING_API_KEY_WRITE',
  }),
  slot({
    service: 'kling',
    field: 'api_secret',
    label: 'Kling — chave secreta',
    help: 'Secret key da conta de vídeo da Kling.',
    readers: ['executor'],
    write: true,
    envVar: 'KLING_API_SECRET_WRITE',
  }),
  slot({
    service: 'veo',
    field: 'api_key',
    label: 'Veo — chave de acesso',
    help: 'Chave da API de vídeo do Google.',
    readers: ['executor'],
    write: true,
    envVar: 'VEO_API_KEY_WRITE',
  }),
  slot({
    service: 'r2',
    field: 'access_key',
    label: 'Armazenamento (R2) — chave de acesso de escrita',
    help: 'Token do R2 com escrita no balde dos vídeos e das imagens.',
    readers: ['executor'],
    write: true,
    envVar: 'R2_ACCESS_KEY_WRITE',
  }),
  slot({
    service: 'r2',
    field: 'secret_key',
    label: 'Armazenamento (R2) — chave secreta de escrita',
    help: 'Chave secreta do mesmo token do R2.',
    readers: ['executor'],
    write: true,
    envVar: 'R2_SECRET_KEY_WRITE',
  }),
  slot({
    service: 'klaviyo',
    field: 'api_key',
    label: 'Klaviyo — chave privada',
    help: 'Chave privada da conta do Klaviyo. Só rascunhos até o portão do dono.',
    readers: ['executor'],
    write: true,
    envVar: 'KLAVIYO_API_KEY_WRITE',
  }),
  slot({
    service: 'anthropic',
    field: 'api_key',
    label: 'Claude (agentes) — chave da API',
    help: 'Chave da API que os agentes usam para pensar. Não escreve em conta nenhuma.',
    readers: ['agents'],
    write: false,
    envVar: 'ANTHROPIC_API_KEY',
  }),
  slot({
    service: 'winninghunter',
    field: 'api_key',
    label: 'WinningHunter — chave de leitura',
    help: 'Chave da conta do WinningHunter. Só pesquisa; não escreve em lugar nenhum.',
    readers: ['agents'],
    write: false,
    envVar: 'WINNINGHUNTER_API_KEY',
  }),
  // M11 (T-1116; ADR-051 ponto 2): os dois campos que faltavam para nada ficar no terminal.
  slot({
    service: 'ultravox',
    field: 'api_key',
    label: 'Ultravox (voz) — chave da API',
    help: 'Chave da conta da Ultravox (Settings → API Keys). Cria as conversas por voz; não escreve em loja nem em anúncio.',
    readers: ['api'],
    write: false,
    envVar: 'ULTRAVOX_API_KEY',
    testReader: 'api',
  }),
  slot({
    service: 'apify',
    field: 'token_read',
    label: 'Apify — token de leitura',
    help: 'Token da conta do Apify (Settings → API & Integrations). Os agentes só rodam os atores da lista permitida, com dados públicos.',
    readers: ['agents'],
    write: false,
    envVar: 'APIFY_TOKEN_READ',
    testReader: 'agents',
  }),
] as const satisfies readonly CredentialSlotDefinition[];

/**
 * Os ÚNICOS campos que o `alfred-api` decifra (ADR-052): a chave da Ultravox, que ele usa para criar a conversa por voz. Nunca credencial de
 * escrita (INV-001); o banco repete a regra (`credential_versions`, migração 0035).
 */
export const API_READABLE_SLOTS = ['ultravox.api_key'] as const;

export type CredentialSlot = (typeof CREDENTIAL_SLOTS)[number];
export type CredentialService = CredentialSlot['service'];

export const CREDENTIAL_SERVICES = [...new Set(CREDENTIAL_SLOTS.map((s) => s.service))] as [
  CredentialService,
  ...CredentialService[],
];

/** O campo de um serviço, ou `null` se não está no catálogo (a rota responde 404 sem dizer o que existe a quem não tem a passkey). */
export function findCredentialSlot(
  service: string,
  field: string,
): CredentialSlotDefinition | null {
  return CREDENTIAL_SLOTS.find((s) => s.service === service && s.field === field) ?? null;
}

/** Os identificadores válidos de serviço e campo (minúsculas, dígitos e `_`). */
export const CredentialSlotParams = z.strictObject({
  service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
});

/** O estado de um campo na tela. NUNCA o valor (INV-008). */
export const CredentialState = z.strictObject({
  service: z.string(),
  field: z.string(),
  label: z.string(),
  help: z.string(),
  /** Credencial de escrita: a tela avisa que ela mexe numa conta de verdade. */
  write: z.boolean(),
  readers: z.array(CredentialReader).min(1),
  connected: z.boolean(),
  /** `true` quando o campo tem "testar conexão" (só leitura, feito pelo processo dono). */
  testable: z.boolean(),
  /** `false` sem a chave pública de algum leitor no ambiente da API: a tela mostra o motivo e não deixa gravar (INV-011). */
  writable: z.boolean(),
  /** A versão vigente; `null` sem credencial (nunca conectada ou revogada). */
  version: z.number().int().min(1).nullable(),
  /** Os 4 últimos caracteres, para o dono reconhecer qual chave é; `null` sem credencial. */
  last4: z.string().max(4).nullable(),
  connectedAt: IsoDateTime.nullable(),
  /** Quando foi revogada, se a última ação foi uma revogação. */
  revokedAt: IsoDateTime.nullable(),
  /** O resultado do último teste de conexão (só leitura, feito pelo processo dono), sem o segredo. */
  lastTest: z
    .strictObject({ at: IsoDateTime, ok: z.boolean(), message: z.string().max(200) })
    .nullable(),
});
export type CredentialState = z.infer<typeof CredentialState>;

export const CredentialsResponse = z.strictObject({
  items: z.array(CredentialState),
  /** `false` quando a API não tem chave pública de leitor nenhum: o cofre inteiro está desligado e a tela diz o que falta. */
  vaultReady: z.boolean(),
});
export type CredentialsResponse = z.infer<typeof CredentialsResponse>;

/** O segredo entra aqui e em nenhum outro lugar. Mínimo de 8 caracteres só para recusar o óbvio (um espaço, um "x"). */
export const CredentialSetRequest = z.strictObject({
  value: z.string().min(8).max(4096),
});
export type CredentialSetRequest = z.infer<typeof CredentialSetRequest>;

export const CredentialSetResponse = z.strictObject({
  service: z.string(),
  field: z.string(),
  version: z.number().int().min(1),
  last4: z.string().max(4),
  connectedAt: IsoDateTime,
  /** `true` quando já havia uma credencial vigente e esta a substituiu. */
  rotated: z.boolean(),
});
export type CredentialSetResponse = z.infer<typeof CredentialSetResponse>;

/** O pedido de teste entrou na fila do processo dono; o resultado chega em `lastTest` (e no evento `credential.tested`). */
export const CredentialTestResponse = z.strictObject({
  service: z.string(),
  field: z.string(),
  reader: CredentialReader,
  requestedAt: IsoDateTime,
});
export type CredentialTestResponse = z.infer<typeof CredentialTestResponse>;

export const CredentialRevokeResponse = z.strictObject({
  service: z.string(),
  field: z.string(),
  /** A versão que deixou de valer; `null` se não havia nenhuma. */
  revokedVersion: z.number().int().min(1).nullable(),
  revokedAt: IsoDateTime,
});
export type CredentialRevokeResponse = z.infer<typeof CredentialRevokeResponse>;
