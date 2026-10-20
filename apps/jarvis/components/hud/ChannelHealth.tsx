import type { OverviewResponse } from '@homefy/contracts';
import { AlertOctagon, CheckCircle2, CircleDashed, Moon, TriangleAlert } from 'lucide-react';
import { age } from '@/lib/countdown';
import {
  describeVoice,
  describeWhatsapp,
  voiceUsage,
  whatsappComponentLabel,
  type ChannelTone,
} from '@/lib/messages';

type Channels = OverviewResponse['channels'];

const TONE: Record<ChannelTone, { icon: typeof CheckCircle2; className: string; label: string }> = {
  ok: { icon: CheckCircle2, className: 'text-ok', label: '' },
  idle: { icon: CircleDashed, className: 'text-dim', label: '' },
  warn: { icon: TriangleAlert, className: 'text-working', label: 'Atenção: ' },
  alert: { icon: AlertOctagon, className: 'text-attention', label: 'Problema: ' },
};

/**
 * Saúde dos canais com o dono (§13.1, M4): o WhatsApp e a voz, lidos de `channels` em `GET /api/overview`. Estado em ícone E texto,
 * nunca só cor. O que não existe ainda aparece como "nenhuma ainda" ou "sem dados"; nada é um zero inventado.
 */
export function ChannelHealth({ channels, now }: { channels: Channels; now: number }) {
  return (
    <dl className="grid gap-3" data-testid="nucleo-channels">
      <WhatsappBlock whatsapp={channels.whatsapp} now={now} />
      <VoiceBlock voice={channels.voice} />
    </dl>
  );
}

function Status({ text, tone }: { text: string; tone: ChannelTone }) {
  const { icon: Icon, className, label } = TONE[tone];
  return (
    <span className="flex items-center gap-2">
      <Icon aria-hidden className={`size-5 shrink-0 ${className}`} />
      <span>
        <span className="sr-only">{label}</span>
        {text}
      </span>
    </span>
  );
}

function WhatsappBlock({ whatsapp, now }: { whatsapp: Channels['whatsapp']; now: number }) {
  const status = describeWhatsapp(whatsapp.state);
  return (
    <div
      data-testid="nucleo-whatsapp"
      data-state={whatsapp.state}
      className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <dt className="text-dim">WhatsApp</dt>
      <dd className="mt-1">
        <span className="block text-lg font-semibold">
          <Status text={status.text} tone={status.tone} />
        </span>
        {whatsapp.state === 'degraded' ? (
          <span className="mt-1 block text-sm" data-testid="nucleo-whatsapp-degraded">
            Em alerta: {whatsapp.degraded.map(whatsappComponentLabel).join(', ')}.
          </span>
        ) : null}
        <ul className="mt-2 space-y-1 text-xs text-dim">
          <li data-testid="nucleo-whatsapp-received">
            Última mensagem sua:{' '}
            {whatsapp.lastReceivedAt ? age(whatsapp.lastReceivedAt, now) : 'nenhuma ainda'}
          </li>
          <li data-testid="nucleo-whatsapp-sent">
            Última do Alfred para você:{' '}
            {whatsapp.lastSentAt ? age(whatsapp.lastSentAt, now) : 'nenhuma ainda'}
          </li>
          <li data-testid="nucleo-whatsapp-outbox">
            Caixa de saída:{' '}
            {whatsapp.queued === 0 ? (
              'vazia'
            ) : (
              <>
                <span className="num">{whatsapp.queued}</span> esperando para sair
              </>
            )}
          </li>
          {whatsapp.failedLast24h > 0 ? (
            <li data-testid="nucleo-whatsapp-failed" className="font-medium text-attention">
              <span className="sr-only">Problema: </span>
              Envios que falharam nas últimas 24 h:{' '}
              <span className="num">{whatsapp.failedLast24h}</span>
            </li>
          ) : null}
          <li data-testid="nucleo-whatsapp-cards">
            Cartões no WhatsApp hoje: <span className="num">{whatsapp.cardsToday}</span> de{' '}
            <span className="num">{whatsapp.cardsPerDayMax}</span>
          </li>
          {whatsapp.quietNow ? (
            <li data-testid="nucleo-whatsapp-quiet" className="flex items-center gap-1.5">
              <Moon aria-hidden className="size-3.5" />
              Horário silencioso agora: só o crítico é avisado.
            </li>
          ) : null}
        </ul>
      </dd>
    </div>
  );
}

function VoiceBlock({ voice }: { voice: Channels['voice'] }) {
  const status = describeVoice(voice);
  return (
    <div
      data-testid="nucleo-voice"
      data-state={voice.state}
      className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <dt className="text-dim">Voz</dt>
      <dd className="mt-1">
        <span className="block text-lg font-semibold">
          <Status text={status.text} tone={status.tone} />
        </span>
        <ul className="mt-2 space-y-1 text-xs text-dim">
          <li data-testid="nucleo-voice-usage">Hoje: {voiceUsage(voice)}</li>
          {voice.mode === 'fake' ? (
            <li data-testid="nucleo-voice-fake">
              Simulada: nenhuma Ultravox de verdade, nenhum áudio.
            </li>
          ) : null}
          {voice.openCall ? (
            <li data-testid="nucleo-voice-open">Há uma conversa aberta agora.</li>
          ) : null}
        </ul>
      </dd>
    </div>
  );
}
