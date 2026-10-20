/**
 * O provedor de vídeo FALSO (a Kling e o Veo, ADR-041 ponto 14) visto pelo teste: o que ele ACEITOU e COBRARIA (a verdade independente do
 * que o Alfred diz ter gerado), o que recebeu, e o comportamento que o teste muda (defeitos, demora, resposta perdida). Fala direto com o
 * provedor falso, sem passar pela Alfred.
 */
import { FAKE_VIDEO_URL } from './env';

/** Os defeitos que o provedor falso sabe injetar (`apps/alfred/src/connectors/video/fake/defects.ts`). */
export type FakeDefect =
  | 'landscape'
  | 'too_short'
  | 'no_audio'
  | 'not_mp4'
  | 'wrong_product'
  | 'garbled_text'
  | 'brand_visible'
  | 'provider_failed';

/** O que o provedor COBRARIA: os jobs aceitos e os segundos de vídeo, por protocolo. `provider_failed` não se cobra. */
export interface FakeVideoCounts {
  accepted: number;
  chargedSeconds: number;
  chargedJobs: number;
  failedJobs: number;
  byProtocol: { kling: number; veo: number; inproc: number };
  requests: number;
}

export interface FakeVideoJob {
  id: string;
  protocol: 'kling' | 'veo' | 'inproc';
  clientRef: string | null;
  seconds: number;
  aspect: string;
  defect: FakeDefect | null;
}

export interface FakeVideoRequest {
  at: string;
  protocol: string;
  method: string;
  path: string;
  /** A credencial conferiu? Nunca se guarda a credencial. */
  authorized: boolean;
  status: number;
}

export interface FakeVideoConfig {
  pollsToSucceed: number;
  defectEvery: number | null;
  defectKinds: FakeDefect[];
}

/** O que o teste pode mudar (só o que vier). */
export interface FakeVideoPatch {
  pollsToSucceed?: number;
  defectEvery?: number | null;
  defectKinds?: FakeDefect[];
  nextDefects?: (FakeDefect | null)[];
  delayMs?: number;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${FAKE_VIDEO_URL}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new Error(`o provedor de vídeo falso respondeu ${response.status} em ${path}`);
  return (await response.json()) as T;
}

export const videoCounts = (): Promise<FakeVideoCounts> => call('GET', '/__fake/counts');
export const videoJobs = (): Promise<FakeVideoJob[]> => call('GET', '/__fake/jobs');
export const videoRequests = (): Promise<FakeVideoRequest[]> => call('GET', '/__fake/requests');
export const videoConfig = (): Promise<FakeVideoConfig> => call('GET', '/__fake/config');

/** Muda o comportamento do provedor (devolve o que ficou valendo). */
export const configureVideo = (patch: FakeVideoPatch): Promise<FakeVideoConfig> =>
  call('POST', '/__fake/config', patch);

/** Esquece os jobs e volta ao comportamento padrão. */
export const resetVideo = (): Promise<unknown> => call('POST', '/__fake/reset');
