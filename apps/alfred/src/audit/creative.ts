/**
 * A auditoria de UM vídeo já gerado (M5; ADR-041 ponto 8; RECONCILIATION G-111, G-131; INV-019, INV-020). O roteiro de cada vídeo foi
 * auditado dentro do brief antes de se gastar um centavo (`brief.ts`), mas é o roteiro DESTE vídeo, imutável desde que a linha nasceu,
 * que vai ao ar: o veredicto por vídeo é independente (uma tarefa A5 por vídeo, sem passo de playbook) e vale o pior do modelo e
 * deste, que roda o mesmo léxico e as mesmas conferências de fato e de oferta sobre o roteiro do próprio vídeo, com as regras e os
 * fatos de HOJE (se o léxico ou um fato mudou depois do brief, é aqui que aparece).
 *
 * O que o vídeo MOSTRA continua fora do alcance do código e do modelo neste marco (o extrator de quadros e o modelo de visão são
 * portões do dono, G-111): uma checagem visual `unknown` NÃO vira achado do Auditor (rejeitaria todo vídeo do modo real). Ela manda o
 * vídeo ao dono (`visual_unverified`), que é quem consegue ver.
 */
import {
  AuditVerdict,
  CreativeScript,
  type CreativeBrief,
  type CreativeConcept,
} from '@homefy/contracts/agents';
import { CreativeCheck } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { z } from 'zod';
import { parseVisual, type VisualFindings } from '../creatives/frame-inspector';
import { auditBrief, type BriefAuditInput } from './brief';
import { loadBriefAuditInput } from './input';

/** O vídeo como a auditoria o vê: o que o Alfred gravou dele, sem nada que o provedor tenha dito (`provider_meta` fica de fora). */
export interface CreativeRecord {
  id: string;
  productId: string;
  briefArtifactId: string;
  name: string;
  status: string;
  productionMode: string;
  aiDisclosure: boolean;
  provider: string;
  conceptId: string;
  hookId: string;
  variant: number;
  script: CreativeScript;
  /** A sondagem do MP4: o que o Alfred mediu. */
  media: {
    durationMs: number;
    width: number;
    height: number;
    hasAudio: boolean;
    videoCodec: string;
  } | null;
  mediaBytes: number | null;
  visual: VisualFindings | null;
  checks: CreativeCheck[] | null;
  checksPassed: boolean | null;
}

const Probe = z.looseObject({
  durationMs: z.number(),
  width: z.number(),
  height: z.number(),
  hasAudio: z.boolean(),
  videoCodec: z.string(),
});

interface Row {
  id: string;
  product_id: string;
  brief_artifact_id: string;
  name: string;
  status: string;
  production_mode: string;
  ai_disclosure: boolean;
  provider: string;
  concept_id: string;
  hook_id: string;
  variant: number;
  script: unknown;
  media: unknown;
  media_bytes: string | null;
  visual: unknown;
  checks: unknown;
  checks_passed: boolean | null;
}

export type CreativeRecordResult =
  { ok: true; creative: CreativeRecord } | { ok: false; reason: string };

/** Lê um vídeo DO PRODUTO da tarefa (o vídeo de outro produto não existe para ela). Só lê. */
export async function readCreativeRecord(
  db: Queryable,
  productId: string,
  creativeId: string,
): Promise<CreativeRecordResult> {
  const { rows } = await db.query<Row>(
    `SELECT id, product_id, brief_artifact_id, name, status, production_mode, ai_disclosure, provider, concept_id, hook_id,
            variant, script, media, media_bytes::text AS media_bytes, visual, checks, checks_passed
       FROM creatives WHERE id = $1 AND product_id = $2`,
    [creativeId, productId],
  );
  const row = rows[0];
  if (!row) return { ok: false, reason: 'este vídeo não existe neste produto' };
  const script = CreativeScript.safeParse(row.script);
  if (!script.success)
    return { ok: false, reason: 'o roteiro guardado do vídeo não bate com o contrato' };
  const probe = Probe.safeParse(row.media);
  const checks = z.array(CreativeCheck).safeParse(row.checks);
  return {
    ok: true,
    creative: {
      id: row.id,
      productId: row.product_id,
      briefArtifactId: row.brief_artifact_id,
      name: row.name,
      status: row.status,
      productionMode: row.production_mode,
      aiDisclosure: row.ai_disclosure,
      provider: row.provider,
      conceptId: row.concept_id,
      hookId: row.hook_id,
      variant: row.variant,
      script: script.data,
      media: probe.success
        ? {
            durationMs: probe.data.durationMs,
            width: probe.data.width,
            height: probe.data.height,
            hasAudio: probe.data.hasAudio,
            videoCodec: probe.data.videoCodec,
          }
        : null,
      mediaBytes: row.media_bytes === null ? null : Number(row.media_bytes),
      visual: parseVisual(row.visual),
      checks: checks.success ? checks.data : null,
      checksPassed: row.checks_passed,
    },
  };
}

/** O roteiro de UM vídeo como um brief de um conceito só, para o mesmo léxico e as mesmas conferências rodarem só sobre ele. */
export function singleScriptBrief(script: CreativeScript, base: CreativeBrief): CreativeBrief {
  const concept: CreativeConcept = {
    ...script.concept,
    distinct_from: [],
    hooks: [script.hook] as unknown as CreativeConcept['hooks'],
    beats: script.beats as unknown as CreativeConcept['beats'],
    video_brief: script.video_brief,
  };
  return { ...base, concepts: [concept] };
}

/** `concepts[0]/beats[2]/spoken` não diz nada a quem lê um vídeo só: o local fica `beats[2]/spoken`. */
const relocate = (location: string): string => location.replace(/^concepts\[0\]\//, '');

export type CreativeAuditInputResult =
  { ok: true; input: BriefAuditInput; creative: CreativeRecord } | { ok: false; reason: string };

export interface CreativeAuditInputOptions {
  productId: string;
  creativeId: string;
  supplierFallback?: string | null | undefined;
  now: Date;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string | undefined;
}

/**
 * A entrada da auditoria determinística de um vídeo: o roteiro DELE, mais os fatos, as ofertas e as regras de agora (as do brief de
 * onde ele nasceu: o produto é o mesmo e o brief continua sendo o que foi auditado). Só lê.
 */
export async function loadCreativeAuditInput(
  db: Queryable,
  options: CreativeAuditInputOptions,
): Promise<CreativeAuditInputResult> {
  const found = await readCreativeRecord(db, options.productId, options.creativeId);
  if (!found.ok) return found;
  const { creative } = found;
  const built = await loadBriefAuditInput(db, {
    productId: options.productId,
    briefArtifactId: creative.briefArtifactId,
    supplierFallback: options.supplierFallback,
    now: options.now,
    root: options.root,
  });
  if (!built.ok) return built;
  return {
    ok: true,
    creative,
    input: { ...built.input, brief: singleScriptBrief(creative.script, built.input.brief) },
  };
}

/** O veredicto do código sobre o roteiro deste vídeo: `target.type` "creative", `target.ref` o id do vídeo. */
export function auditCreativeVideo(input: BriefAuditInput, creativeId: string): AuditVerdict {
  const verdict = auditBrief(input);
  return AuditVerdict.parse({
    ...verdict,
    target: { type: 'creative', ref: creativeId },
    issues: verdict.issues.map((issue) => ({ ...issue, location: relocate(issue.location) })),
  });
}
