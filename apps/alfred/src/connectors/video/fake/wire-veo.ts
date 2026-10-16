/**
 * O protocolo do Veo (Gemini API) na falsa (M5; ADR-041, ponto 11): o que o Google responde ao que o adaptador (`veo/writer.ts`) manda.
 * Escrito de forma INDEPENDENTE do adaptador, a partir da documentação pública e de fontes secundárias, para que um erro de formato
 * apareça aqui e não só na primeira chamada de verdade (P3):
 *  - as APIs do Google recusam campo desconhecido (400 `INVALID_ARGUMENT`): os schemas de entrada são estritos;
 *  - `durationSeconds` é um NÚMERO e só vale 4, 6 ou 8; a proporção é `16:9` ou `9:16`;
 *  - o pedido longo devolve `{ name }`; a consulta `GET /v1beta/<name>` devolve `done` e, no fim, a amostra com o `uri`;
 *  - o arquivo baixa-se do `uri` com a MESMA chave (`x-goog-api-key`); sem chave, 403.
 */
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { FAKE_VEO_API_KEY } from './keys';
import type { FakeVideoServer } from './server';
import type { WireOutcome, WireRequest, WireResponse } from './wire';

const PREDICT_PATH = /^\/v1beta\/models\/([a-z0-9][a-z0-9.-]*):predictLongRunning$/;
const OPERATION_PATH = /^\/v1beta\/(models\/([a-z0-9][a-z0-9.-]*)\/operations\/(vo-[0-9a-f]{32}))$/;
const DOWNLOAD_PATH = /^\/v1beta\/files\/(f[0-9a-f]{32}):download$/;

const json = (status: number, body: unknown): WireResponse => ({ kind: 'json', status, body });

/** O formato de erro do Google: `{ error: { code, message, status } }`. */
const googleError = (code: number, status: string, message: string): WireResponse =>
  json(code, { error: { code, message, status } });

function keyValid(given: string | undefined): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(FAKE_VEO_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

const PredictBody = z.strictObject({
  instances: z.array(z.strictObject({ prompt: z.string().min(1).max(4_000) })).length(1),
  parameters: z.strictObject({
    aspectRatio: z.enum(['16:9', '9:16']),
    /** Número, não texto; e só 4, 6 ou 8. */
    durationSeconds: z.union([z.literal(4), z.literal(6), z.literal(8)]),
    resolution: z.enum(['720p', '1080p']),
    negativePrompt: z.string().max(2_000).optional(),
  }),
});

function create(server: FakeVideoServer, req: WireRequest, model: string): WireResponse {
  const refused = server.takeSubmitFailure();
  if (refused) {
    const status = refused.status;
    return googleError(
      status,
      status === 429 ? 'RESOURCE_EXHAUSTED' : status >= 500 ? 'UNAVAILABLE' : 'INVALID_ARGUMENT',
      'recusado pela falsa (falha programada)',
    );
  }
  if (!req.bodyIsJson) return googleError(400, 'INVALID_ARGUMENT', 'o corpo não é JSON');
  const parsed = PredictBody.safeParse(req.body);
  if (!parsed.success)
    return googleError(400, 'INVALID_ARGUMENT', 'campo desconhecido ou valor inválido no pedido');
  const { instances, parameters } = parsed.data;
  const job = server.create({
    protocol: 'veo',
    kind: 'veo',
    clientRef: null,
    prompt: (instances[0] as { prompt: string }).prompt,
    negativePrompt: parameters.negativePrompt ?? null,
    seconds: parameters.durationSeconds,
    aspect: parameters.aspectRatio,
    images: [],
  });
  if (server.takeLostResponse()) return { kind: 'drop' };
  return json(200, { name: `models/${model}/operations/${job.id}` });
}

/** Rotas do Veo. `null`: o caminho não é do Veo. */
export function handleVeo(server: FakeVideoServer, req: WireRequest): WireOutcome | null {
  const predict = PREDICT_PATH.exec(req.path);
  const operation = OPERATION_PATH.exec(req.path);
  const download = DOWNLOAD_PATH.exec(req.path);
  if (!predict && !operation && !download) return null;

  const authorized = keyValid(req.headers['x-goog-api-key']);
  const protocol = download ? 'files' : 'veo';
  const outcome = (response: WireResponse, logBody = false): WireOutcome => ({
    protocol,
    authorized,
    logBody,
    response,
  });
  if (!authorized) {
    return outcome(googleError(403, 'PERMISSION_DENIED', 'a chave de API não vale'));
  }

  if (predict && req.method === 'POST')
    return outcome(create(server, req, predict[1] as string), true);

  if (operation && req.method === 'GET') {
    const job = server.job(operation[3] as string);
    if (!job || job.protocol !== 'veo')
      return outcome(googleError(404, 'NOT_FOUND', 'operação inexistente'));
    const name = operation[1] as string;
    const state = server.advance(job);
    if (state === 'submitted' || state === 'processing')
      return outcome(json(200, { name, done: false }));
    if (state === 'failed') {
      return outcome(
        json(200, {
          name,
          done: true,
          error: {
            code: 13,
            message: 'a geração falhou (falha programada da falsa)',
            status: 'INTERNAL',
          },
        }),
      );
    }
    return outcome(
      json(200, {
        name,
        done: true,
        response: {
          '@type':
            'type.googleapis.com/google.ai.generativelanguage.v1beta.PredictLongRunningResponse',
          generateVideoResponse: {
            generatedSamples: [
              { video: { uri: `${req.origin}/v1beta/files/${job.fileId}:download?alt=media` } },
            ],
          },
        },
      }),
    );
  }

  if (download && req.method === 'GET') {
    const job = server.jobByFile(download[1] as string);
    if (!job || job.protocol !== 'veo' || !server.isReady(job)) {
      return outcome(googleError(404, 'NOT_FOUND', 'arquivo inexistente ou ainda não pronto'));
    }
    return outcome({
      kind: 'file',
      status: 200,
      bytes: server.media(job),
      contentType: 'video/mp4',
    });
  }
  return outcome(googleError(405, 'INVALID_ARGUMENT', 'método não permitido'));
}
