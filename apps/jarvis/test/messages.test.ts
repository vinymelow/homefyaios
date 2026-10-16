/**
 * A conversa com o Alfred e a saúde dos canais, em palavras (§12.4, §13.1; G-90; INV-004, INV-025): cada estado de mensagem e de canal
 * tem texto próprio (nunca só cor), a entrada ignorada diz o motivo sem corpo, e nenhum número inexistente vira zero inventado.
 */
import { MESSAGE_IGNORED_REASONS, MESSAGE_STATUSES, type MessageView } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { formatDateTime } from '../lib/format';
import {
  commandLabel,
  describeStatus,
  describeVoice,
  describeWhatsapp,
  KIND_LABEL,
  voiceUsage,
  whatsappComponentLabel,
} from '../lib/messages';
import { overview } from './components/support';

const message = (over: Partial<MessageView> = {}): MessageView => ({
  id: '0197a5c0-0000-7000-8000-000000000001',
  direction: 'out',
  kind: 'card',
  status: 'sent',
  severity: 'normal',
  body: 'Cartão #214',
  approvalCode: 214,
  command: null,
  createdAt: '2026-10-10T12:00:00.000Z',
  scheduledFor: null,
  sentAt: '2026-10-10T12:00:02.000Z',
  handledAt: null,
  attempts: 1,
  ignoredReason: null,
  ...over,
});

describe('describeStatus: o que o dono escreveu', () => {
  it('recebida, entendida e texto livre', () => {
    expect(describeStatus(message({ direction: 'in', status: 'received' })).text).toBe(
      'Recebida; ainda sendo tratada',
    );
    expect(
      describeStatus(message({ direction: 'in', status: 'handled', command: 'decide_card' })),
    ).toEqual({ text: 'Entendida como decisão de cartão', tone: 'neutral' });
    expect(
      describeStatus(message({ direction: 'in', status: 'handled', command: null })).text,
    ).toBe('Recebida; não é um comando');
  });

  it.each([
    ['decide_card', 'decisão de cartão'],
    ['show_card', 'pedido de cartão'],
    ['status', 'pedido de status'],
    ['costs', 'pedido de custos'],
    ['submit_product', 'envio de produto'],
    ['raise_killswitch', 'kill switch'],
    ['resume', 'pedido de retomar'],
    ['help', 'pedido de ajuda'],
    ['comando_novo_do_futuro', 'comando_novo_do_futuro'],
  ])('o comando %s aparece como "%s"', (command, label) => {
    expect(commandLabel(command)).toBe(label);
  });

  it('ignorada: diz o MOTIVO (nunca o texto) com tom de atenção, para cada motivo possível', () => {
    for (const reason of MESSAGE_IGNORED_REASONS) {
      const { text, tone } = describeStatus(
        message({ direction: 'in', status: 'ignored', body: null, ignoredReason: reason }),
      );
      expect(text.startsWith('Ignorada: ')).toBe(true);
      expect(text.length).toBeGreaterThan('Ignorada: '.length + 5);
      expect(tone).toBe('warn');
    }
    expect(
      describeStatus(message({ direction: 'in', status: 'ignored', ignoredReason: null })).text,
    ).toBe('Ignorada: sem motivo registrado');
  });
});

describe('describeStatus: o que o Alfred mandou', () => {
  it('na fila: agora ou programada (com o horário)', () => {
    expect(describeStatus(message({ status: 'queued', sentAt: null })).text).toBe(
      'Na fila para sair',
    );
    const scheduledFor = '2026-10-11T08:30:00.000Z';
    expect(describeStatus(message({ status: 'queued', sentAt: null, scheduledFor })).text).toBe(
      `Na fila, programada para ${formatDateTime(scheduledFor)}`,
    );
  });

  it('enviando, enviada (com o horário) e não enviada', () => {
    expect(describeStatus(message({ status: 'sending', sentAt: null })).text).toBe('Enviando…');
    expect(describeStatus(message({ status: 'sent' })).text).toBe(
      `Enviada em ${formatDateTime('2026-10-10T12:00:02.000Z')}`,
    );
    expect(describeStatus(message({ status: 'sent', sentAt: null })).text).toBe('Enviada');
    expect(describeStatus(message({ status: 'skipped', sentAt: null })).text).toContain(
      'o cartão já foi decidido ou venceu',
    );
  });

  it('falhou: conta as tentativas, no singular e no plural, com tom de problema', () => {
    expect(describeStatus(message({ status: 'failed', attempts: 1 }))).toEqual({
      text: 'Falhou depois de 1 tentativa',
      tone: 'alert',
    });
    expect(describeStatus(message({ status: 'failed', attempts: 5 })).text).toBe(
      'Falhou depois de 5 tentativas',
    );
  });

  it('nenhum estado do contrato fica sem texto', () => {
    for (const direction of ['in', 'out'] as const) {
      for (const status of MESSAGE_STATUSES) {
        expect(describeStatus(message({ direction, status })).text.length).toBeGreaterThan(0);
      }
    }
    for (const kind of Object.keys(KIND_LABEL))
      expect(KIND_LABEL[kind as keyof typeof KIND_LABEL]).toBeTruthy();
  });
});

describe('saúde dos canais', () => {
  it('WhatsApp: funcionando, sem conversa ainda, com problema (cada um com tom e texto)', () => {
    expect(describeWhatsapp('ok')).toEqual({ text: 'Funcionando', tone: 'ok' });
    expect(describeWhatsapp('idle')).toEqual({ text: 'Sem conversa ainda', tone: 'idle' });
    expect(describeWhatsapp('degraded')).toEqual({ text: 'Com problema', tone: 'alert' });
  });

  it('os componentes em alerta viram palavras; um desconhecido aparece pelo nome', () => {
    expect(whatsappComponentLabel('evolution')).toBe('envio de mensagens');
    expect(whatsappComponentLabel('evolution-contract')).toBe('formato das respostas da Evolution');
    expect(whatsappComponentLabel('evolution-webhook')).toBe('recebimento de mensagens');
    expect(whatsappComponentLabel('outro')).toBe('outro');
  });

  it('voz: cada estado do servidor tem texto, e só "pronta" é verde', () => {
    const base = overview().channels.voice;
    expect(describeVoice({ ...base, state: 'off', mode: null })).toEqual({
      text: 'Desligada neste ambiente',
      tone: 'idle',
    });
    expect(describeVoice({ ...base, state: 'needs_cap' })).toEqual({
      text: 'Falta definir o teto diário',
      tone: 'warn',
    });
    expect(describeVoice({ ...base, state: 'ready' })).toEqual({ text: 'Pronta', tone: 'ok' });
    expect(describeVoice({ ...base, state: 'cap_reached' })).toEqual({
      text: 'Teto de hoje usado',
      tone: 'warn',
    });
  });

  it('uso da voz: minutos inteiros contra o teto; sem teto ou desligada, diz isso (nunca um zero inventado)', () => {
    const base = overview().channels.voice;
    expect(voiceUsage({ ...base, state: 'ready', capMinutes: 30, usedSeconds: 605 })).toBe(
      '10 de 30 min',
    );
    expect(voiceUsage({ ...base, state: 'ready', capMinutes: 30, usedSeconds: 59 })).toBe(
      '0 de 30 min',
    );
    expect(voiceUsage({ ...base, state: 'needs_cap', capMinutes: null })).toBe('sem teto definido');
    expect(voiceUsage({ ...base, state: 'off', mode: null, capMinutes: null })).toBe(
      'sem dados (a voz está desligada)',
    );
  });
});
