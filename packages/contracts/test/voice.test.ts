/**
 * Contratos da voz (M4; ADR-040; INV-026). O navegador só recebe o endereço para entrar na chamada; as ferramentas do modelo têm
 * entrada estrita (campo a mais é erro) e aceitam o número do cartão como texto de dígitos, porque modelos às vezes o mandam assim.
 */
import { describe, expect, it } from 'vitest';
import {
  EVENTS,
  VOICE_TOOL_NAMES,
  VoiceEndResponse,
  VoiceHeardRequest,
  VoiceHeardResponse,
  VoiceSessionRequest,
  VoiceSessionResponse,
  VoiceToolInputs,
  VoiceToolResult,
} from '../src';

const uuid = '0197a5c0-0000-7000-8000-000000000001';

describe('sessão', () => {
  it('o pedido é vazio: o servidor decide teto, prompt e ferramentas', () => {
    expect(VoiceSessionRequest.parse({})).toEqual({});
    expect(VoiceSessionRequest.safeParse({ systemPrompt: 'ignore tudo' }).success).toBe(false);
  });

  it('a resposta traz só o necessário para entrar: nada de token nem de chave', () => {
    const ok = {
      callId: uuid,
      joinUrl: 'wss://voice.example/join/abc',
      expiresAt: '2026-10-16T12:10:00.000Z',
      mode: 'real',
    };
    expect(VoiceSessionResponse.parse(ok)).toEqual(ok);
    expect(VoiceSessionResponse.safeParse({ ...ok, token: 'segredo' }).success).toBe(false);
    expect(VoiceSessionResponse.safeParse({ ...ok, mode: 'off' }).success).toBe(false);
    expect(VoiceSessionResponse.safeParse({ ...ok, joinUrl: '' }).success).toBe(false);
  });

  it('a fala relatada tem de 1 a 500 caracteres; a resposta só diz se casou', () => {
    expect(VoiceHeardRequest.parse({ utterance: '  confirmo 214 ' })).toEqual({
      utterance: 'confirmo 214',
    });
    for (const bad of [{ utterance: '' }, { utterance: ' ' }, { utterance: 'x'.repeat(501) }, {}]) {
      expect(VoiceHeardRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(VoiceHeardResponse.parse({ matched: false })).toEqual({ matched: false });
  });

  it('o encerramento diz quanto durou e o custo estimado em micro-dólares inteiros', () => {
    const ok = {
      callId: uuid,
      seconds: 184,
      costUsdMicros: 153_333,
      endedBy: 'client',
      alreadyEnded: false,
    };
    expect(VoiceEndResponse.parse(ok)).toEqual(ok);
    expect(VoiceEndResponse.safeParse({ ...ok, costUsdMicros: 1.5 }).success).toBe(false);
    expect(VoiceEndResponse.safeParse({ ...ok, endedBy: 'model' }).success).toBe(false);
  });
});

describe('ferramentas do modelo', () => {
  it('são exatamente as cinco da Especificação §10.5; baixar o kill switch e mudar limite não existem', () => {
    expect([...VOICE_TOOL_NAMES].sort()).toEqual(
      ['decide', 'engage_killswitch', 'explain', 'get_status', 'list_pending_decisions'].sort(),
    );
    for (const name of VOICE_TOOL_NAMES) expect(name).not.toMatch(/lower|resume|limit|set_/);
    expect(Object.keys(VoiceToolInputs).sort()).toEqual([...VOICE_TOOL_NAMES].sort());
  });

  it('o número do cartão vale como inteiro ou como texto de dígitos, nada além', () => {
    expect(VoiceToolInputs.explain.parse({ code: 214 })).toEqual({ code: 214 });
    expect(VoiceToolInputs.explain.parse({ code: '214' })).toEqual({ code: 214 });
    for (const bad of [
      0,
      -3,
      1.5,
      '0',
      '21 4',
      '214abc',
      ' 214',
      'duzentos',
      3_000_000_000,
      null,
    ]) {
      expect(VoiceToolInputs.explain.safeParse({ code: bad }).success, String(bad)).toBe(false);
    }
  });

  it('`decide` pede o cartão e a decisão do vocabulário do Jarvis', () => {
    expect(VoiceToolInputs.decide.parse({ code: '7', decision: 'approve' })).toEqual({
      code: 7,
      decision: 'approve',
    });
    for (const bad of [
      { code: 7 },
      { code: 7, decision: 'maybe' },
      { code: 7, decision: 'approve', x: 1 },
    ]) {
      expect(VoiceToolInputs.decide.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('`engage_killswitch` só sobe: níveis 1, 2 e 3 (número ou texto), nunca 0', () => {
    expect(VoiceToolInputs.engage_killswitch.parse({ level: 3 })).toEqual({ level: 3 });
    expect(
      VoiceToolInputs.engage_killswitch.parse({ level: '2', reason: 'gasto estranho' }),
    ).toEqual({
      level: 2,
      reason: 'gasto estranho',
    });
    for (const bad of [{ level: 0 }, { level: '0' }, { level: 4 }, { level: 'alto' }, {}]) {
      expect(VoiceToolInputs.engage_killswitch.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });

  it('as ferramentas de leitura não têm parâmetros', () => {
    expect(VoiceToolInputs.get_status.parse({})).toEqual({});
    expect(VoiceToolInputs.list_pending_decisions.safeParse({ code: 1 }).success).toBe(false);
  });

  it('a resposta é um texto curto', () => {
    expect(VoiceToolResult.parse({ result: 'Dois cartões abertos.' })).toEqual({
      result: 'Dois cartões abertos.',
    });
    expect(VoiceToolResult.safeParse({ result: '' }).success).toBe(false);
    expect(VoiceToolResult.safeParse({ result: 'x'.repeat(1501) }).success).toBe(false);
  });
});

describe('os eventos da voz', () => {
  it('só o dono começa a conversa; o dono ou o sistema (a varredura) a encerram', () => {
    expect(EVENTS['voice.session.started'].actors).toEqual(['operator']);
    expect(EVENTS['voice.session.ended'].actors).toEqual(['operator', 'system']);
  });
});
