/**
 * O A0 e o A10 contra o código (RECONCILIATION G-207). Na app o A0 não roda tarefa: os comandos, os cartões e os briefings são código
 * (`packages/contracts/src/commands.ts`, `channels/format.ts`, `channels/briefing.ts`), e a ficha do Alfred com as três skills é o MESMO
 * formato feito à mão no modo manual. Estes testes impedem que os dois lados voltem a discordar: comando novo na gramática sem a skill o
 * citar, cartão de entrega sem "Ajustar", frase de voz diferente, ficha da tela prometendo um modelo que não existe.
 */
import { CARD_DECISIONS, parseOwnerCommand, type ParsedCommandKind } from '@homefy/contracts';
import { ADJUST_DELIVERY_ACTIONS } from '@homefy/contracts/proposals';
import { describe, expect, it } from 'vitest';
import { loadAgentDefinitions, loadSkill } from '../../src/agents/definitions';
import { AGENT_PROFILES } from '../../src/agents/profiles';
import { AGENT_TOOLS } from '../../src/agents/tools/catalog';
import { HELP_TEXT, formatUsd } from '../../src/channels/format';
import { confirmationPhrase } from '../../src/channels/voice/phrase';
import { forbiddenTopics } from '../../src/learning/instructor-check';

const defs = loadAgentDefinitions();
const a0 = defs.get('A0');
const a10 = defs.get('A10');

/** Um exemplo de mensagem por tipo de comando da gramática: se um tipo novo nascer, este mapa deixa de compilar. */
const SAMPLE: Readonly<Record<ParsedCommandKind, string>> = {
  decide_card: '1 214',
  show_card: 'CARTAO 214',
  status: 'STATUS',
  costs: 'CUSTOS',
  submit_product: 'PRODUTO https://example.com/p custo 6,20',
  raise_killswitch: 'PARAR',
  report_failure: 'FALHA 214 o preço está errado',
  adjust_card: 'AJUSTAR 214 título mais curto',
  resume: 'RETOMAR',
  help: 'AJUDA',
};

describe('A0: a ficha e as skills dizem o que a app faz', () => {
  it('a skill command-parser cita todo comando da gramática, e cada exemplo é mesmo aquele comando', () => {
    const skill = loadSkill('command-parser');
    for (const [kind, sample] of Object.entries(SAMPLE)) {
      expect(parseOwnerCommand(sample)?.kind, sample).toBe(kind);
      expect(skill, `a skill não cita ${kind}`).toContain(`| ${kind} |`);
    }
    for (const word of ['SEM ESCALA', 'PAUSAR ANUNCIOS', 'PARAR', 'RETOMAR', 'CARTAO', 'FALHA']) {
      expect(skill, word).toContain(word);
      expect(HELP_TEXT, word).toContain(word);
    }
    // O que a skill antiga listava e a gramática nunca teve.
    expect(skill).not.toMatch(/\|\s*explain\s*\|/);
    expect(a0?.body).not.toMatch(/get_overview|record_decision|list_approvals/);
  });

  it('a skill decision-card traz as três linhas de resposta e o texto de prazo do cartão de verdade', () => {
    const skill = loadSkill('decision-card');
    expect(skill).toContain('1 Aprovar · 2 Rejeitar · 3 Adiar');
    expect(skill).toContain('1 Aprovar · 2 Ajustar (escreva AJUSTAR');
    expect(skill).toContain('1 Sim · 2 Não · 3 Ajustar (escreva AJUSTAR');
    expect(skill).toContain('sem resposta, nada muda');
    // ADR-055 e ADR-059: as entregas que se ajustam, incluindo o rascunho do produto.
    expect(ADJUST_DELIVERY_ACTIONS).toContain('shopify.create_draft_product');
    expect(skill).toMatch(/product draft/i);
  });

  it('dinheiro aparece como a app o mostra, e as frases de voz são as do servidor', () => {
    expect(formatUsd(123456)).toBe('US$ 1.234,56');
    for (const text of [a0?.body ?? '', loadSkill('briefing-writer'), loadSkill('decision-card')]) {
      expect(text).toContain('US$ 1.234,56');
    }
    for (const decision of CARD_DECISIONS) {
      const phrase = confirmationPhrase(decision, 214);
      expect(a0?.body, phrase).toContain(phrase);
      expect(loadSkill('command-parser'), phrase).toContain(phrase);
    }
  });

  it('a ficha da tela Agentes não promete um modelo lendo as mensagens, nem fixa horário', () => {
    const profile = AGENT_PROFILES.A0;
    expect(profile.output).toBeNull();
    expect(profile.summary).toMatch(/código/);
    expect(`${profile.summary} ${profile.triggers.join(' ')}`).not.toMatch(/\d{2}:\d{2}/);
  });
});

describe('A10: a ficha e a skill dizem o que o validador confere', () => {
  it('a ficha cita só as ferramentas que o A10 tem', () => {
    for (const tool of AGENT_TOOLS.A10) expect(a10?.body).toContain(tool);
    expect(a10?.skills).toEqual(['lesson-writing']);
  });

  it('a skill avisa das palavras que o código converte em pedido de construção, e o exemplo bom passa', () => {
    const skill = loadSkill('lesson-writing');
    expect(skill).toContain('Words the code reads as "this is code"');
    // Os exemplos que a skill dá como seguros não podem ser convertidos; os que ela manda evitar, são.
    expect(forbiddenTopics('- Keep the headline under 60 characters.')).toEqual([]);
    expect(forbiddenTopics('- Never call the formula a hidden trick.')).toEqual([]);
    expect(forbiddenTopics('- Never say "the secret formula".')).not.toEqual([]);
    expect(forbiddenTopics('- Cap the headline at 60 characters.')).not.toEqual([]);
  });

  it('a ficha trata o Ajustar e o caminho sem dado (INV-011)', () => {
    expect(a10?.body).toMatch(/"adjust"/);
    expect(a10?.body).toMatch(/do not invent a lesson/);
    expect(loadSkill('lesson-writing')).toContain('previous_revision');
  });
});
