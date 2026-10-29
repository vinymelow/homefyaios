/**
 * O contrato da CLI `dreamina-canvas` que o Alfred usa (ADR-050; INV-007). A CLI é fixada (`DREAMINA_CLI_VERSION`) e responde, com
 * `--format json --non-interactive`, sempre o mesmo envelope: `{ schemaVersion: "1", ok: true, data }` ou `{ ok: false, error }`. As formas
 * abaixo vêm do `schema` da versão 1.2.0 e do uso de 28/10/2026 (`apps/alfred/test/fixtures/dreamina/`); só os campos que o Alfred LÊ são
 * conferidos, e o resto passa sem ser lido (`looseObject`): um campo novo da CLI não derruba nada, um campo que sumiu derruba.
 *
 * Tudo o que a CLI devolve é dado NÃO confiável (INV-004): ids, textos de erro, estados e caminhos. Nada daqui vai para o dono sem passar por
 * uma frase escrita pelo Alfred.
 */
import { z } from 'zod';

const loose = z.looseObject;

/** O erro estruturado da CLI. Decisões só por `code`, `class`, `retryable` e `requiredAction`; a mensagem nunca é lida (INV-004). */
export const CliError = loose({
  code: z.string().min(1).max(200),
  class: z.string().max(100).optional(),
  message: z.string().max(4000).optional(),
  retryable: z.boolean().optional(),
  requiredAction: z.string().max(100).optional(),
  reason: z.string().max(200).optional(),
});
export type CliError = z.infer<typeof CliError>;

export const CliEnvelope = z.union([
  loose({ schemaVersion: z.literal('1'), ok: z.literal(true), data: z.unknown() }),
  loose({ schemaVersion: z.literal('1'), ok: z.literal(false), error: CliError }),
]);
export type CliEnvelope = z.infer<typeof CliEnvelope>;

export const VersionData = loose({ version: z.string().min(1).max(40) });

// --- auth ---------------------------------------------------------------------------------------------------------

export const AuthChallenge = loose({
  /** O código de dispositivo: SEGREDO de quem espera a autorização. Só fica na memória do executor (INV-008). */
  deviceCode: z.string().min(1).max(2000),
  userCode: z.string().min(1).max(40),
  verificationUri: z.string().min(1).max(2000),
  verificationUriComplete: z.string().max(2000).optional(),
  pollSeconds: z.number().int().min(0).max(600).optional(),
  expiresAt: z.string().max(60).optional(),
});
export const AuthState = loose({
  loggedIn: z.boolean(),
  expiresAt: z.string().max(60).optional(),
  credentialStorage: z.string().max(60).optional(),
});
/** `auth login` e `auth wait`: o estado e, quando falta autorizar, o desafio do código de dispositivo. */
export const AuthLoginData = loose({
  status: z.string().min(1).max(60),
  state: AuthState.optional(),
  challenge: AuthChallenge.optional(),
});
export type AuthLoginData = z.infer<typeof AuthLoginData>;
export const AuthStatusData = AuthState;
export const AuthLogoutData = loose({ loggedOut: z.boolean() });

/** `auth account`: o nome, os créditos (a CLI os escreve como texto) e o vencimento de cada lote. */
export const AuthAccountData = loose({
  displayName: z.string().max(400).optional(),
  availableCredits: z.string().max(40).optional(),
  credits: loose({
    available: z.string().max(40),
    details: z
      .array(loose({ available: z.string().max(40), expiresAt: z.string().max(60) }))
      .optional(),
  }).optional(),
  userId: z.union([z.number(), z.string()]).optional(),
});
export type AuthAccountData = z.infer<typeof AuthAccountData>;

// --- canvas, upload, nó -------------------------------------------------------------------------------------------

export const CanvasCreateData = loose({
  project: loose({
    projectId: z.string().min(1).max(100),
    webUrl: z.string().max(2000).optional(),
  }),
});
export const ResourceUploadData = loose({
  resourceId: z.string().min(1).max(100),
  mediaType: z.string().max(40).optional(),
});
export const NodeCreateData = loose({
  node: loose({ nodeId: z.string().min(1).max(100) }).optional(),
  mutation: loose({ action: z.string().max(60), savedDraftVersion: z.number().int() }),
});

const ItemError = loose({
  serviceCode: z.number().int(),
  message: z.string().max(4000).optional(),
});

/** `node quote`: o orçamento é grátis e não autoriza nada. `totalMaxCredits` é o teto do que o servidor pode cobrar pelo rascunho salvo. */
export const NodeQuoteData = loose({
  items: z.array(
    loose({
      nodeId: z.string().min(1).max(100),
      maxCredits: z.number().int().min(0).optional(),
      error: ItemError.optional(),
    }),
  ),
  totalMaxCredits: z.number().int().min(0),
  confirmable: z.boolean().optional(),
  confirmationRequired: z.boolean().optional(),
});
export type NodeQuoteData = z.infer<typeof NodeQuoteData>;

/** `node confirm`: o token curto que autoriza ATÉ o teto. Nunca vai para log, banco ou estado (INV-008). */
export const NodeConfirmData = loose({
  creditConfirmationToken: z.string().min(1).max(4000),
  creditCeiling: z.number().int().min(0),
  expiresAt: z.string().max(60).optional(),
});

const RunResource = loose({
  resourceId: z.string().min(1).max(100),
  state: z.string().max(60).optional(),
});
export const NodeRunData = loose({
  items: z
    .array(
      loose({
        nodeId: z.string().min(1).max(100),
        submitId: z.string().min(1).max(100),
        state: z.string().min(1).max(60),
        resources: z.array(RunResource).optional(),
        error: ItemError.optional(),
      }),
    )
    .min(1),
});
export type NodeRunData = z.infer<typeof NodeRunData>;

// --- operação e download ------------------------------------------------------------------------------------------

/** `operation status|wait <submitId>`: o estado da geração e os recursos que ela produziu. */
export const OperationData = loose({
  operationRef: z.string().max(100).optional(),
  state: z.string().min(1).max(60),
  resources: z
    .array(
      loose({
        resourceId: z.string().min(1).max(100),
        state: z.string().max(60),
        width: z.number().int().optional(),
        height: z.number().int().optional(),
        format: z.string().max(40).optional(),
      }),
    )
    .default([]),
  submission: loose({
    state: z.string().max(60),
    resubmittable: z.boolean(),
    adviceCode: z.string().max(100).optional(),
  }).optional(),
});
export type OperationData = z.infer<typeof OperationData>;

export const ResourceDownloadData = loose({
  resourceId: z.string().min(1).max(100),
  path: z.string().min(1).max(4000),
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ResourceDownloadData = z.infer<typeof ResourceDownloadData>;
