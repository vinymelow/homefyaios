/**
 * As identidades estáveis de um vídeo na Dreamina (ADR-050 ponto 4; INV-003). A CLI aceita ids escolhidos pelo cliente para o canvas
 * (`--project-id`), o nó (`--node-id`, `--update-id`), a referência enviada (`--resource-id`) e a geração (`--submit-id`), e os usa para
 * não repetir o efeito numa nova tentativa. O Alfred os DERIVA da referência única do vídeo (`creatives.client_ref`): a mesma referência dá
 * sempre os mesmos ids, então reenviar depois de uma queda é a MESMA operação, e a retomada consulta pelo mesmo `submitId` (INV-011).
 *
 * Formatos exigidos pela CLI 1.2.0 (conferidos com `--dry-run`): UUID canônico em minúsculas; nó = `node_` + 10 caracteres do Base32 de
 * Crockford em minúsculas.
 */
import { createHash } from 'node:crypto';

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';

const digest = (purpose: string, key: string): Buffer =>
  createHash('sha256').update(`homefy:dreamina:${purpose}:${key}`).digest();

/** Um UUID (formato da versão 4, variante RFC 4122) derivado da chave: determinístico, sem colisão prática. */
export function stableUuid(purpose: string, key: string): string {
  const bytes = Buffer.from(digest(purpose, key).subarray(0, 16));
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `node_` + 10 caracteres Crockford (50 bits do hash). */
export function stableNodeId(key: string): string {
  const bytes = digest('node', key);
  let bits = 0n;
  for (let i = 0; i < 7; i += 1) bits = (bits << 8n) | BigInt(bytes[i] as number);
  bits >>= 6n; // 56 bits → 50 bits
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out = (CROCKFORD[Number(bits & 31n)] as string) + out;
    bits >>= 5n;
  }
  return `node_${out}`;
}

export const NODE_ID = /^node_[0-9abcdefghjkmnpqrstvwxyz]{10}$/;
export const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface DreaminaIds {
  projectId: string;
  nodeId: string;
  updateId: string;
  submitId: string;
  /** O id de cada foto de referência, na ordem do pedido. */
  resourceIds: string[];
}

export function dreaminaIds(clientRef: string, references: number): DreaminaIds {
  return {
    projectId: stableUuid('project', clientRef),
    nodeId: stableNodeId(clientRef),
    updateId: stableUuid('update', clientRef),
    submitId: stableUuid('submit', clientRef),
    resourceIds: Array.from({ length: references }, (_, i) =>
      stableUuid(`resource:${i}`, clientRef),
    ),
  };
}

/**
 * O id do job que o X5 guarda (`creatives.provider_job_id`): canvas, nó, envio e o orçamento em créditos que o servidor aceitou. Nada aqui é
 * segredo (o token de crédito nunca entra).
 */
export interface DreaminaJobRef {
  projectId: string;
  nodeId: string;
  submitId: string;
  /** O orçamento (`totalMaxCredits`) da geração; `null` quando a retomada não conseguiu orçar de novo. */
  credits: number | null;
}

export const formatJobRef = (ref: DreaminaJobRef): string =>
  [
    'dreamina',
    ref.projectId,
    ref.nodeId,
    ref.submitId,
    ref.credits === null ? '-' : String(ref.credits),
  ].join(':');

export function parseJobRef(value: string): DreaminaJobRef | null {
  const parts = value.split(':');
  if (parts.length !== 5 || parts[0] !== 'dreamina') return null;
  const [, projectId, nodeId, submitId, credits] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (!CANONICAL_UUID.test(projectId) || !CANONICAL_UUID.test(submitId) || !NODE_ID.test(nodeId)) {
    return null;
  }
  if (credits !== '-' && !/^\d{1,9}$/.test(credits)) return null;
  return { projectId, nodeId, submitId, credits: credits === '-' ? null : Number(credits) };
}
