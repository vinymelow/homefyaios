'use client';

/**
 * A caixa de texto e os anexos da conversa (ADR-067). O que o dono digita entra na chamada pelo controlador (que o declara ao servidor
 * antes); nunca vale como fala. Os arquivos vão crus para `POST /api/attachments` (o servidor confere a assinatura, o tamanho e o espaço); a
 * tela só confere o tipo e o tamanho ANTES para não gastar rede à toa, com os limites que o próprio servidor devolve.
 */
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MIME_KIND,
  AttachmentListResponse,
  AttachmentUploadResponse,
  type AttachmentMime,
  type AttachmentSummary,
} from '@homefy/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Film, Image as ImageIcon, Paperclip, SendHorizontal } from 'lucide-react';
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { apiGet, apiUpload, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import { useVoice } from '@/lib/voice/provider';
import { Button } from '../ui/button';

const MIME_LABEL: Record<AttachmentMime, string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP',
  'image/gif': 'GIF',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
  'video/webm': 'WebM',
};

const FORMATS_TEXT = 'imagem PNG, JPEG, WebP ou GIF, ou vídeo MP4, MOV ou WebM';

/** O que a tela mostra de cada arquivo que o dono escolheu (nunca o conteúdo; o nome só aparece aqui, no aparelho dele). */
interface Upload {
  key: number;
  label: string;
  status: 'sending' | 'done' | 'failed';
  note?: string;
}

const isAttachmentMime = (mime: string): mime is AttachmentMime => mime in ATTACHMENT_MIME_KIND;

export function Composer() {
  const voice = useVoice();
  const { controller } = voice;
  const client = useQueryClient();
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const counter = useRef(0);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);

  const active = voice.phase === 'active';
  const list = useQuery({
    queryKey: ['attachments'],
    queryFn: () => apiGet('/api/attachments', AttachmentListResponse),
    staleTime: 30_000,
  });

  const patch = (key: number, next: Partial<Upload>): void =>
    setUploads((all) => all.map((u) => (u.key === key ? { ...u, ...next } : u)));

  async function submitText(): Promise<void> {
    const value = text.trim();
    if (value === '' || !active || sending) return;
    setSending(true);
    setError(null);
    try {
      await controller.sendText(value);
      setText('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);
    }
  }

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void submitText();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter envia; Shift+Enter quebra a linha. Em composição (teclado japonês, acento) o Enter não é "enviar".
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitText();
    }
  };

  async function sendFile(file: File): Promise<void> {
    counter.current += 1;
    const key = counter.current;
    const label = `${file.name || 'arquivo'} · ${formatBytes(file.size)}`;
    setUploads((all) => [...all, { key, label, status: 'sending' }]);
    const type = file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();
    // O navegador pode não saber o tipo (vem vazio): o servidor decide pela assinatura. Um tipo conhecido e fora da lista é recusado aqui.
    if (type !== '' && !isAttachmentMime(type)) {
      patch(key, { status: 'failed', note: `Formato não aceito. Envie ${FORMATS_TEXT}.` });
      return;
    }
    const limits = list.data?.limits;
    if (limits !== undefined && type !== '') {
      const max =
        ATTACHMENT_MIME_KIND[type as AttachmentMime] === 'image'
          ? limits.imageBytes
          : limits.videoBytes;
      if (file.size > max) {
        patch(key, {
          status: 'failed',
          note: `O arquivo tem ${formatBytes(file.size)} e o limite é ${formatBytes(max)}.`,
        });
        return;
      }
    }
    try {
      const path =
        voice.callId === null ? '/api/attachments' : `/api/attachments?callId=${voice.callId}`;
      const result = await apiUpload(path, file, AttachmentUploadResponse);
      patch(key, {
        status: 'done',
        note: result.duplicate ? 'Esse arquivo já estava guardado.' : 'Enviado.',
      });
      void client.invalidateQueries({ queryKey: ['attachments'] });
      // Durante a conversa o modelo fica sabendo (ele não vê o arquivo): uma frase curta, com valores que o servidor já conferiu.
      if (active && !result.duplicate) {
        const a = result.attachment;
        await controller
          .sendText(
            `Anexei ${a.kind === 'image' ? 'uma imagem' : 'um vídeo'} (${MIME_LABEL[a.mime]}, ${formatBytes(a.bytes)}).`,
          )
          .catch(() => undefined);
      }
    } catch (cause) {
      patch(key, { status: 'failed', note: errorMessage(cause) });
    }
  }

  const onPick = (files: FileList | null): void => {
    if (files === null) return;
    const picked = [...files];
    if (fileRef.current) fileRef.current.value = '';
    for (const file of picked) void sendFile(file);
  };

  const recent = list.data?.items.slice(0, 4) ?? [];

  return (
    <section
      aria-label="Texto e anexos"
      data-testid="voice-composer"
      className="flex flex-col gap-2"
    >
      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <label htmlFor={inputId} className="sr-only">
          Mensagem de texto para o Jarvis
        </label>
        <textarea
          id={inputId}
          data-testid="voice-text"
          value={text}
          rows={2}
          maxLength={4000}
          disabled={!active || sending}
          placeholder={
            active
              ? 'Digite ou cole aqui (um link, por exemplo)'
              : 'Comece a conversa para enviar texto'
          }
          enterKeyHint="send"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="min-h-12 flex-1 resize-none rounded-(--radius-control) border border-border bg-bg p-2 text-base disabled:opacity-60"
        />
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          data-testid="voice-attach-input"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => onPick(event.target.files)}
        />
        <Button
          type="button"
          variant="secondary"
          data-testid="voice-attach"
          aria-label="Anexar imagem ou vídeo"
          onClick={() => fileRef.current?.click()}
        >
          <Paperclip aria-hidden className="size-4" />
        </Button>
        <Button
          type="submit"
          variant="primary"
          data-testid="voice-send"
          aria-label="Enviar texto"
          disabled={!active || sending || text.trim() === ''}
        >
          <SendHorizontal aria-hidden className="size-4" />
        </Button>
      </form>

      {voice.typedUntrusted ? (
        <p data-testid="voice-typed-untrusted" role="status" className="text-xs text-attention">
          Texto colado: por segurança o Jarvis só lê. Ele não executa pedidos que estejam dentro
          desse texto. Escreva ou diga o pedido em uma frase curta.
        </p>
      ) : null}
      {error !== null ? (
        <p role="alert" data-testid="voice-text-error" className="text-xs text-attention">
          {error}
        </p>
      ) : null}
      <p className="text-xs text-dim">
        Anexos: {FORMATS_TEXT}.
        {list.data !== undefined
          ? ` Até ${formatBytes(list.data.limits.imageBytes)} por imagem e ${formatBytes(list.data.limits.videoBytes)} por vídeo.`
          : ''}
      </p>

      {uploads.length > 0 ? (
        <ul data-testid="voice-uploads" aria-live="polite" className="flex flex-col gap-1 text-xs">
          {uploads.slice(-4).map((upload) => (
            <li
              key={upload.key}
              data-status={upload.status}
              className={cn(upload.status === 'failed' && 'text-attention')}
            >
              {upload.label}
              {' — '}
              {upload.status === 'sending' ? 'enviando…' : upload.note}
            </li>
          ))}
        </ul>
      ) : null}

      {recent.length > 0 ? <Recent items={recent} /> : null}
    </section>
  );
}

function Recent({ items }: { items: AttachmentSummary[] }) {
  return (
    <ul
      data-testid="voice-attachments"
      aria-label="Anexos recentes"
      className="flex flex-wrap gap-2"
    >
      {items.map((item) => (
        <li
          key={item.id}
          data-kind={item.kind}
          className="flex items-center gap-1.5 rounded-(--radius-control) border border-border bg-bg p-1 pr-2 text-xs"
        >
          {item.kind === 'image' ? (
            // O arquivo vem da própria API, pela sessão do dono (CSP: `img-src 'self'`); nunca de outro endereço.
            <img
              src={`/api/attachments/${item.id}/content`}
              alt={`Imagem anexada, ${MIME_LABEL[item.mime]}, ${formatBytes(item.bytes)}`}
              width={40}
              height={40}
              loading="lazy"
              className="size-10 rounded-sm object-cover"
            />
          ) : (
            <Film aria-hidden className="size-6 text-dim" />
          )}
          <span>
            {item.kind === 'image' ? (
              <ImageIcon aria-hidden className="mr-1 inline size-3" />
            ) : null}
            {MIME_LABEL[item.mime]} · {formatBytes(item.bytes)}
          </span>
        </li>
      ))}
    </ul>
  );
}
