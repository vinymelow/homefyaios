/**
 * O escritor de RASCUNHOS do Klaviyo (T-730; ADR-071; RECONCILIATION C-23, Q-37; INV-001, INV-006, INV-007): só no `alfred-executor`, o único
 * processo com a chave. Faz exatamente duas coisas: cria um template de código e cria uma campanha em rascunho com esse template. NÃO tem método
 * de agendar, enviar, cancelar, apagar nem tocar em perfil ou lista: o que não existe aqui não acontece por engano (P5 é do dono).
 *
 * A revisão da API é FIXADA (INV-007) e diferente da do "testar conexão": a forma da campanha (`definition` + `audiences` + `messages` com
 * `variations`) é a da revisão 2026-10-15, lida no esquema do conector do Klaviyo em 07/12/2026. O que o Klaviyo devolve é dado não confiável
 * (INV-004): só o `id` é lido, conferido pela forma; a frase de erro para o dono é do Alfred.
 */
import { z } from 'zod';
import { KLAVIYO_API_ORIGIN, type FetchLike } from './account';

/** A revisão fixada para ESCREVER rascunhos. Trocar é uma decisão com teste de contrato (INV-007). */
export const KLAVIYO_WRITE_REVISION = '2026-10-15' as const;
export const KLAVIYO_TEMPLATES_PATH = '/api/templates/' as const;
export const KLAVIYO_CAMPAIGNS_PATH = '/api/campaigns/' as const;

const KlaviyoId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** A resposta fixada de criar template e campanha (JSON:API): só o id interessa. Campo a mais é ignorado. */
export const KlaviyoCreatedTemplate = z.object({
  data: z.object({ type: z.literal('template'), id: KlaviyoId }),
});
export const KlaviyoCreatedCampaign = z.object({
  data: z.object({ type: z.literal('campaign'), id: KlaviyoId }),
});

export interface TemplateInput {
  name: string;
  html: string;
  text: string;
}

export interface CampaignDraftInput {
  name: string;
  templateId: string;
  subject: string;
  previewText: string;
  fromEmail: string;
  fromLabel: string;
  replyToEmail: string;
  audience: { included: readonly string[]; excluded: readonly string[] };
}

/** Por que a escrita falhou, em código estável: a frase para o dono é montada por quem chama. */
export class KlaviyoWriteError extends Error {
  constructor(
    readonly reason: 'unauthorized' | 'rejected' | 'unavailable' | 'unexpected',
    readonly status: number | null,
  ) {
    super(`klaviyo ${reason}${status === null ? '' : ` (${status})`}`);
    this.name = 'KlaviyoWriteError';
  }
}

export interface KlaviyoDraftWriter {
  readonly mode: 'real' | 'fake';
  createTemplate(input: TemplateInput): Promise<string>;
  /** Cria a campanha em RASCUNHO (o Klaviyo cria assim; nada agenda). Devolve o id da campanha. */
  createCampaignDraft(input: CampaignDraftInput): Promise<string>;
}

/** O corpo de criar template (revisão fixada): editor de CÓDIGO, HTML e texto simples. */
export function templateBody(input: TemplateInput): unknown {
  return {
    data: {
      type: 'template',
      attributes: { name: input.name, editor_type: 'CODE', html: input.html, text: input.text },
    },
  };
}

/** O corpo de criar a campanha (revisão fixada): um público, uma mensagem de e-mail com uma variação que usa o template. Sem agenda. */
export function campaignBody(input: CampaignDraftInput): unknown {
  return {
    data: {
      type: 'campaign',
      attributes: {
        definition: { name: input.name },
        audiences: [
          {
            temporary_id: 'aud_1',
            included: [...input.audience.included],
            excluded: [...input.audience.excluded],
          },
        ],
        messages: [
          {
            audience_temporary_id: 'aud_1',
            name: input.name,
            variations: [
              {
                definition: {
                  details: {
                    channel: 'email',
                    subject: input.subject,
                    preview_text: input.previewText,
                    from_email: input.fromEmail,
                    from_label: input.fromLabel,
                    reply_to_email: input.replyToEmail,
                    template_id: input.templateId,
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };
}

export function createKlaviyoDraftWriter(options: {
  key: string;
  origin?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): KlaviyoDraftWriter {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const origin = options.origin ?? KLAVIYO_API_ORIGIN;
  const post = async <T>(path: string, body: unknown, shape: z.ZodType<T>): Promise<T> => {
    let res: Response;
    try {
      res = await call(`${origin}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Klaviyo-API-Key ${options.key}`,
          revision: KLAVIYO_WRITE_REVISION,
          accept: 'application/vnd.api+json',
          'content-type': 'application/vnd.api+json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        redirect: 'error',
      });
    } catch {
      throw new KlaviyoWriteError('unavailable', null);
    }
    if (res.status === 401 || res.status === 403)
      throw new KlaviyoWriteError('unauthorized', res.status);
    if (res.status >= 500 || res.status === 429)
      throw new KlaviyoWriteError('unavailable', res.status);
    if (!res.ok) throw new KlaviyoWriteError('rejected', res.status);
    const parsed = shape.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new KlaviyoWriteError('unexpected', res.status);
    return parsed.data;
  };
  return {
    mode: 'real',
    async createTemplate(input) {
      return (await post(KLAVIYO_TEMPLATES_PATH, templateBody(input), KlaviyoCreatedTemplate)).data
        .id;
    },
    async createCampaignDraft(input) {
      return (await post(KLAVIYO_CAMPAIGNS_PATH, campaignBody(input), KlaviyoCreatedCampaign)).data
        .id;
    },
  };
}

/** O Klaviyo FALSO, dentro do processo (INV-013): ids determinísticos, sem rede. Guarda o que "criou", para os testes. */
export function createFakeKlaviyoDraftWriter(): KlaviyoDraftWriter & {
  templates: TemplateInput[];
  campaigns: CampaignDraftInput[];
} {
  const templates: TemplateInput[] = [];
  const campaigns: CampaignDraftInput[] = [];
  return {
    mode: 'fake',
    templates,
    campaigns,
    async createTemplate(input) {
      templates.push(input);
      return `FAKET${templates.length}`;
    },
    async createCampaignDraft(input) {
      campaigns.push(input);
      return `FAKEC${campaigns.length}`;
    },
  };
}
