/**
 * As checagens automáticas de cada vídeo (M5; ADR-041 ponto 7; IMPLEMENTATION.md §10.6; RECONCILIATION G-111, G-130). Funções PURAS: o
 * que o X5 guardou do arquivo (a sonda do MP4 e o que o inspetor de quadros viu), o roteiro que foi auditado e pedido, e os limiares
 * de `knowledge/ops/creatives.yaml`. Nenhuma lê banco, rede ou arquivo; o motor de criativos reúne os insumos e grava o resultado.
 *
 * Cada checagem devolve `pass`, `fail` ou `unknown`, com o que se mediu, em português:
 *
 *   - `fail`: uma reprovação objetiva (o arquivo não é o que foi pedido). O vídeo é rejeitado ali (`rejected_by: checks`), sem gastar
 *     Auditor nem a atenção do dono;
 *   - `unknown`: ninguém conseguiu medir (arquivo fragmentado sem duração no cabeçalho; nenhum inspetor de quadros). Não reprova, mas
 *     também NÃO passa sozinho: o vídeo segue ao Auditor e vai SEMPRE ao dono (`visual_unverified`).
 *
 * Nada que veio do provedor entra nas frases (INV-004): só números medidos pela sonda e os rótulos do inspetor.
 */
import {
  AI_DISCLOSURE_MODES,
  CHECK_IDS,
  type CheckId,
  type CreativeCheck,
  type ProductionMode,
} from '@homefy/contracts';
import type { CreativeScript } from '@homefy/contracts/agents';
import type { CreativesConfig } from './config';
import type { VisualFindings } from './frame-inspector';
import type { Mp4Info } from './mp4';
import { CREATIVE_NAME } from './naming';

/** O que a sonda de MP4 deixou em `creatives.media` (mais o `sha256`, que aqui não importa). */
export type StoredProbe = Pick<
  Mp4Info,
  'container' | 'durationMs' | 'width' | 'height' | 'videoCodec' | 'hasAudio'
>;

/** O resultado da auditoria determinística do roteiro DESTE vídeo (léxico e fatos), que o motor calcula lendo o banco. */
export interface ScriptAuditResult {
  verdict: 'PASS' | 'REWORK' | 'BLOCK';
  /** Os ids das regras que acharam algo (`C4`, `C6`...), sem repetição. */
  rules: readonly string[];
}

export interface CheckSubject {
  name: string;
  productionMode: ProductionMode;
  aiDisclosure: boolean;
  script: CreativeScript;
  mediaBytes: number;
  /** `null` se o arquivo não tem sondagem gravada (não deveria acontecer num vídeo `generated`). */
  media: StoredProbe | null;
  /** `null` se ninguém inspecionou (nunca aconteceu, ou o executor é de antes do inspetor). */
  visual: VisualFindings | null;
  scriptAudit: ScriptAuditResult | null;
}

export interface CheckLimits {
  checks: CreativesConfig['checks'];
  /** A faixa de duração do provedor que gerou (`video-providers.yaml`). */
  provider: { min_seconds: number; max_seconds: number };
}

const pass = (id: CheckId, detail: string): CreativeCheck => ({ id, result: 'pass', detail });
const fail = (id: CheckId, detail: string): CreativeCheck => ({ id, result: 'fail', detail });
const unknown = (id: CheckId, detail: string): CreativeCheck => ({ id, result: 'unknown', detail });

const decimal = (n: number, digits = 1): string => n.toFixed(digits).replace('.', ',');

export function formatBytes(bytes: number): string {
  if (bytes >= 1_048_576) return `${decimal(bytes / 1_048_576)} MB`;
  if (bytes >= 1_024) return `${decimal(bytes / 1_024)} KB`;
  return `${bytes} bytes`;
}

/** O roteiro pede voz? Uma fala em qualquer beat, ou a descrição da voz no brief de vídeo. */
export function asksForVoice(script: CreativeScript): boolean {
  return (
    script.video_brief.voice.trim() !== '' || script.beats.some((beat) => beat.spoken.trim() !== '')
  );
}

const NO_FRAMES =
  'ninguém olhou os quadros (o extrator e o modelo de visão ainda não existem): o vídeo vai ao dono';

// --- As checagens do arquivo -------------------------------------------------------------------------------------------

function checkFormat(subject: CheckSubject, limits: CheckLimits): CreativeCheck {
  const { media } = subject;
  if (!media) return unknown('CK-FORMAT', 'o arquivo não tem sondagem gravada');
  const accepted = limits.checks.video_codecs;
  if (media.container !== 'mp4') {
    return fail('CK-FORMAT', `o arquivo não é um MP4 (contêiner ${media.container})`);
  }
  if (!accepted.includes(media.videoCodec)) {
    return fail(
      'CK-FORMAT',
      `vídeo em ${media.videoCodec}; o aceito é ${accepted.join(' ou ')} (toca em qualquer celular)`,
    );
  }
  return pass('CK-FORMAT', `MP4 com vídeo ${media.videoCodec}`);
}

function checkAspect(subject: CheckSubject, limits: CheckLimits): CreativeCheck {
  const { media } = subject;
  if (!media) return unknown('CK-ASPECT', 'o arquivo não tem sondagem gravada');
  const { width: aw, height: ah, tolerance_pct: tolerance } = limits.checks.aspect;
  if (media.width <= 0 || media.height <= 0) {
    return fail('CK-ASPECT', 'o arquivo não informa as dimensões da imagem');
  }
  const wanted = aw / ah;
  const deviation = (Math.abs(media.width / media.height - wanted) / wanted) * 100;
  const size = `${media.width}×${media.height}`;
  if (deviation > tolerance) {
    return fail(
      'CK-ASPECT',
      `${size}: desvio de ${decimal(deviation)}% da proporção ${aw}:${ah} (o limite é ${tolerance}%)`,
    );
  }
  return pass('CK-ASPECT', `${size} (${aw}:${ah})`);
}

function checkDuration(subject: CheckSubject, limits: CheckLimits): CreativeCheck {
  const { media } = subject;
  if (!media) return unknown('CK-DURATION', 'o arquivo não tem sondagem gravada');
  if (media.durationMs <= 0) {
    return unknown(
      'CK-DURATION',
      'o cabeçalho do arquivo não informa a duração (arquivo fragmentado): confira ao assistir',
    );
  }
  const seconds = media.durationMs / 1000;
  const asked = subject.script.video_brief.length_s;
  const tolerance = limits.checks.duration.tolerance_seconds;
  const { min_seconds: min, max_seconds: max } = limits.provider;
  const shown = `${decimal(seconds)} s`;
  if (seconds < min - tolerance || seconds > max + tolerance) {
    return fail('CK-DURATION', `${shown}, fora da faixa do provedor (${min} a ${max} s)`);
  }
  if (Math.abs(seconds - asked) > tolerance) {
    return fail(
      'CK-DURATION',
      `${shown}; o roteiro pediu ${asked} s (a tolerância é ${decimal(tolerance)} s)`,
    );
  }
  return pass('CK-DURATION', `${shown}; o roteiro pediu ${asked} s`);
}

function checkSize(subject: CheckSubject, limits: CheckLimits): CreativeCheck {
  const { min_bytes: min, max_bytes: max } = limits.checks.size;
  const shown = formatBytes(subject.mediaBytes);
  if (subject.mediaBytes < min) {
    return fail(
      'CK-SIZE',
      `${shown}: menor que o mínimo de ${formatBytes(min)} (arquivo vazio ou cortado)`,
    );
  }
  if (subject.mediaBytes > max) {
    return fail('CK-SIZE', `${shown}: maior que o máximo de ${formatBytes(max)}`);
  }
  return pass('CK-SIZE', shown);
}

function checkAudio(subject: CheckSubject, limits: CheckLimits): CreativeCheck {
  const { media } = subject;
  if (!limits.checks.audio.required_when_voice) {
    return pass('CK-AUDIO', 'a faixa de áudio não é exigida');
  }
  if (!asksForVoice(subject.script)) return pass('CK-AUDIO', 'o roteiro não pede voz');
  if (!media) return unknown('CK-AUDIO', 'o arquivo não tem sondagem gravada');
  return media.hasAudio
    ? pass('CK-AUDIO', 'o roteiro pede voz e o arquivo tem faixa de áudio')
    : fail('CK-AUDIO', 'o roteiro pede voz e o arquivo não tem faixa de áudio');
}

// --- As checagens do roteiro e do rótulo --------------------------------------------------------------------------------

function checkScript(subject: CheckSubject): CreativeCheck {
  const audit = subject.scriptAudit;
  if (!audit) return unknown('CK-SCRIPT', 'a auditoria do roteiro deste vídeo não rodou');
  if (audit.verdict === 'PASS') {
    return pass(
      'CK-SCRIPT',
      'roteiro sem frase proibida e com fatos por trás (o que foi pedido, G-111)',
    );
  }
  const rules = audit.rules.length > 0 ? ` (${audit.rules.join(', ')})` : '';
  return fail('CK-SCRIPT', `o roteiro tem frase que a auditoria não aceita${rules}`);
}

function checkDisclosure(subject: CheckSubject): CreativeCheck {
  const required = AI_DISCLOSURE_MODES.includes(subject.productionMode);
  if (required && !subject.aiDisclosure) {
    return fail(
      'CK-DISCLOSURE',
      `o modo ${subject.productionMode} usa pessoa ou voz de IA e o roteiro não declara a divulgação de IA`,
    );
  }
  return pass(
    'CK-DISCLOSURE',
    subject.aiDisclosure ? 'divulgação de IA declarada' : 'o modo não exige divulgação de IA',
  );
}

function checkName(subject: CheckSubject): CreativeCheck {
  return CREATIVE_NAME.test(subject.name)
    ? pass('CK-NAME', subject.name)
    : fail('CK-NAME', 'o nome não segue {produto}_{conceito}_{gancho}_v{n}');
}

// --- As checagens visuais (pelo inspetor de quadros) ---------------------------------------------------------------------

/** `(simulado)`: só o inspetor falso responde, e a tela e o relatório precisam dizer que é simulação. */
const sim = (visual: VisualFindings): string =>
  visual.inspector === 'fake-manifest' ? ' (simulado)' : '';

function checkProduct(visual: VisualFindings | null): CreativeCheck {
  if (!visual || visual.product === 'unknown') return unknown('CK-PRODUCT', NO_FRAMES);
  return visual.product === 'match'
    ? pass('CK-PRODUCT', `o produto que aparece é o do anúncio${sim(visual)}`)
    : fail('CK-PRODUCT', `o produto que aparece não é o do anúncio${sim(visual)}`);
}

function checkText(visual: VisualFindings | null): CreativeCheck {
  if (!visual || visual.text === 'unknown') return unknown('CK-TEXT', NO_FRAMES);
  return visual.text === 'legible'
    ? pass('CK-TEXT', `o texto na tela está legível${sim(visual)}`)
    : fail('CK-TEXT', `o texto na tela está ilegível${sim(visual)}`);
}

function checkBrands(visual: VisualFindings | null): CreativeCheck {
  if (!visual || visual.brands === 'unknown') return unknown('CK-BRANDS', NO_FRAMES);
  return visual.brands === 'none'
    ? pass('CK-BRANDS', `nenhuma marca de terceiros aparece${sim(visual)}`)
    : fail('CK-BRANDS', `aparece marca ou logotipo de terceiros${sim(visual)}`);
}

/** Todas as checagens, sempre nesta ordem (a de `CHECK_IDS`). */
export function runChecks(subject: CheckSubject, limits: CheckLimits): CreativeCheck[] {
  const byId: Record<CheckId, CreativeCheck> = {
    'CK-FORMAT': checkFormat(subject, limits),
    'CK-ASPECT': checkAspect(subject, limits),
    'CK-DURATION': checkDuration(subject, limits),
    'CK-SIZE': checkSize(subject, limits),
    'CK-AUDIO': checkAudio(subject, limits),
    'CK-SCRIPT': checkScript(subject),
    'CK-DISCLOSURE': checkDisclosure(subject),
    'CK-NAME': checkName(subject),
    'CK-PRODUCT': checkProduct(subject.visual),
    'CK-TEXT': checkText(subject.visual),
    'CK-BRANDS': checkBrands(subject.visual),
  };
  return CHECK_IDS.map((id) => byId[id]);
}

export interface CheckSummary {
  failed: CheckId[];
  unknown: CheckId[];
  /** Nenhuma reprovou: o vídeo segue (é o `creatives.checks_passed`, G-130). */
  passed: boolean;
  /** TODAS passaram, sem nenhuma desconhecida: é o que a barra de ≥ 70% do marco conta. */
  allPass: boolean;
}

export function summarizeChecks(checks: readonly CreativeCheck[]): CheckSummary {
  const failed = checks.filter((c) => c.result === 'fail').map((c) => c.id);
  const unknownIds = checks.filter((c) => c.result === 'unknown').map((c) => c.id);
  return {
    failed,
    unknown: unknownIds,
    passed: failed.length === 0,
    allPass: failed.length === 0 && unknownIds.length === 0,
  };
}
