/**
 * O protocolo da Kling na falsa (M5; ADR-041, ponto 11): o que a API da Kling responde ao que o adaptador (`kling/writer.ts`) manda. Escrito
 * de forma INDEPENDENTE do adaptador, a partir da documentação pública e de fontes secundárias (não dos schemas dele), para que um erro
 * de formato do adaptador apareça aqui e não só na primeira chamada de verdade, que é um portão do dono (P3):
 *  - o token é um JWT HS256 assinado com a chave secreta, com `iss` = chave de acesso, `exp` e `nbf`; a falsa refaz a assinatura;
 *  - `duration` é TEXTO e só `"5"` ou `"10"`; `external_task_id` precisa ser único na conta;
 *  - `GET /v1/videos/<tipo>/<id>` aceita o `task_id` ou o `external_task_id` no caminho; o envelope tem `code` 0 em sucesso.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { FAKE_KLING_ACCESS_KEY, FAKE_KLING_SECRET_KEY } from './keys';
import type { FakeJob, FakeJobKind, FakeVideoServer } from './server';
import type { WireOutcome, WireRequest, WireResponse } from './wire';

const KLING_PATH = /^\/v1\/videos\/(text2video|image2video)(?:\/([^/]+))?$/;
const FILE_PATH = /^\/files\/(f[0-9a-f]{32})\.mp4$/;

const json = (status: number, body: unknown): WireResponse => ({ kind: 'json', status, body });

const envelope = (code: number, message: string, data?: unknown): Record<string, unknown> => ({
  code,
  message,
  request_id: `fake-req-${Math.random().toString(16).slice(2, 10)}`,
  ...(data === undefined ? {} : { data }),
});

/** O JWT confere? Mesma regra da Kling: HS256, assinatura com a chave secreta, `iss` da conta, dentro de `nbf` e `exp`. */
export function klingTokenValid(authorization: string | undefined, nowMs: number): boolean {
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(
    authorization ?? '',
  );
  if (!m) return false;
  const [, header, payload, signature] = m as unknown as [string, string, string, string];
  let head: unknown;
  let claims: unknown;
  try {
    head = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return false;
  }
  if (typeof head !== 'object' || head === null || (head as { alg?: unknown }).alg !== 'HS256')
    return false;
  const expected = createHmac('sha256', FAKE_KLING_SECRET_KEY)
    .update(`${header}.${payload}`)
    .digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  if (typeof claims !== 'object' || claims === null) return false;
  const c = claims as { iss?: unknown; exp?: unknown; nbf?: unknown };
  const now = Math.floor(nowMs / 1000);
  return (
    c.iss === FAKE_KLING_ACCESS_KEY &&
    typeof c.exp === 'number' &&
    c.exp > now &&
    (c.nbf === undefined || (typeof c.nbf === 'number' && c.nbf <= now))
  );
}

const Common = {
  model_name: z.string().min(1).max(60).optional(),
  negative_prompt: z.string().max(2_500).optional(),
  mode: z.enum(['std', 'pro']).optional(),
  /** A Kling pede a duração como TEXTO e só aceita 5 ou 10 segundos. */
  duration: z.enum(['5', '10']),
  external_task_id: z.string().min(1).max(200).optional(),
};

const Text2Video = z.looseObject({
  ...Common,
  prompt: z.string().min(1).max(2_500),
  aspect_ratio: z.enum(['16:9', '9:16', '1:1']).optional(),
});

const Image2Video = z.looseObject({
  ...Common,
  prompt: z.string().max(2_500).optional(),
  image: z.string().min(1).max(2_000),
});

function create(
  server: FakeVideoServer,
  req: WireRequest,
  kind: 'text2video' | 'image2video',
): WireResponse {
  const refused = server.takeSubmitFailure();
  if (refused) {
    const status = refused.status;
    return json(
      status,
      envelope(
        refused.code ?? (status === 429 ? 1102 : status >= 500 ? 5000 : 1201),
        'recusado pela falsa (falha programada)',
      ),
    );
  }
  if (!req.bodyIsJson) return json(400, envelope(1201, 'o corpo não é JSON'));
  const parsed = (kind === 'text2video' ? Text2Video : Image2Video).safeParse(req.body);
  if (!parsed.success) return json(400, envelope(1201, 'parâmetros inválidos'));
  const body = parsed.data;
  const ref = body.external_task_id ?? null;
  if (ref !== null && server.hasClientRef(ref))
    return json(400, envelope(1201, 'external_task_id já usado nesta conta'));

  const text2video = kind === 'text2video';
  const job = server.create({
    protocol: 'kling',
    kind: text2video ? 't2v' : 'i2v',
    clientRef: ref,
    prompt: body.prompt ?? '',
    negativePrompt: body.negative_prompt ?? null,
    seconds: Number(body.duration),
    // Texto para vídeo sem proporção sai 16:9, como na Kling; imagem para vídeo a falsa supõe uma foto em pé.
    aspect: text2video ? ((body as z.infer<typeof Text2Video>).aspect_ratio ?? '16:9') : '9:16',
    images: text2video ? [] : [(body as z.infer<typeof Image2Video>).image],
  });
  if (server.takeLostResponse()) return { kind: 'drop' };
  return json(
    200,
    envelope(0, 'SUCCEED', {
      task_id: job.id,
      task_status: 'submitted',
      ...(ref === null ? {} : { task_info: { external_task_id: ref } }),
      created_at: job.createdAtMs,
      updated_at: job.createdAtMs,
    }),
  );
}

function view(
  server: FakeVideoServer,
  job: FakeJob,
  origin: string,
  state: ReturnType<FakeVideoServer['stateOf']>,
): WireResponse {
  const data: Record<string, unknown> = {
    task_id: job.id,
    task_status: state,
    ...(job.clientRef === null ? {} : { task_info: { external_task_id: job.clientRef } }),
    created_at: job.createdAtMs,
    updated_at: server.now(),
  };
  if (state === 'failed') data.task_status_msg = 'a geração falhou (falha programada da falsa)';
  if (state === 'succeed') {
    data.task_result = {
      videos: [
        {
          id: `v-${job.fileId}`,
          url: `${origin}/files/${job.fileId}.mp4`,
          duration: String(job.seconds),
        },
      ],
    };
  }
  return json(200, envelope(0, state === 'succeed' ? 'SUCCEED' : state.toUpperCase(), data));
}

const KIND_OF: Record<string, FakeJobKind> = { text2video: 't2v', image2video: 'i2v' };

/** Rotas da Kling e do arquivo público (a Kling entrega o vídeo por um endereço de CDN, sem a chave). `null`: o caminho não é da Kling. */
export function handleKling(server: FakeVideoServer, req: WireRequest): WireOutcome | null {
  const file = FILE_PATH.exec(req.path);
  if (file && req.method === 'GET') {
    const job = server.jobByFile(file[1] as string);
    if (!job || job.protocol !== 'kling' || !server.isReady(job)) {
      return {
        protocol: 'files',
        authorized: true,
        logBody: false,
        response: json(404, { error: 'arquivo inexistente ou ainda não pronto' }),
      };
    }
    return {
      protocol: 'files',
      authorized: true,
      logBody: false,
      response: { kind: 'file', status: 200, bytes: server.media(job), contentType: 'video/mp4' },
    };
  }

  const match = KLING_PATH.exec(req.path);
  if (!match) return null;
  const kind = match[1] as 'text2video' | 'image2video';
  const id = match[2];
  const authorized = klingTokenValid(req.headers.authorization, server.now());
  const outcome = (response: WireResponse, logBody = false): WireOutcome => ({
    protocol: 'kling',
    authorized,
    logBody,
    response,
  });
  if (!authorized) return outcome(json(401, envelope(1002, 'Authorization é inválido')));

  if (req.method === 'POST' && id === undefined) return outcome(create(server, req, kind), true);

  if (req.method === 'GET' && id !== undefined) {
    const decoded = decodeURIComponent(id);
    // O `task_id` e o `external_task_id` valem no mesmo lugar do caminho. Só a consulta por `task_id` avança o job.
    const byId = server.job(decoded);
    const job = byId ?? server.jobByClientRef(decoded);
    if (!job || job.protocol !== 'kling' || job.kind !== KIND_OF[kind]) {
      return outcome(json(404, envelope(1203, 'tarefa não encontrada')));
    }
    const state = byId ? server.advance(job) : server.stateOf(job);
    return outcome(view(server, job, req.origin, state));
  }
  return outcome(json(405, envelope(1201, 'método não permitido')));
}
