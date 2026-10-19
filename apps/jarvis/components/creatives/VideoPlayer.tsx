'use client';

import { forwardRef } from 'react';
import { mediaUrl } from './queries';

/**
 * O player de um vídeo. O endereço é SEMPRE o proxy da Alfred (`/api/creatives/:id/media`, atrás do cookie): o navegador nunca vê o
 * endereço do armazenamento nem uma URL assinada. Vertical (9:16), sem sair da página no celular (`playsInline`).
 *
 * Não há faixa de legendas: o vídeo gerado não vem com transcrição (o ASR do áudio é um portão do dono, G-111), e uma faixa feita
 * do roteiro diria o que era para ser falado, não o que foi. O roteiro aparece em texto ao lado do vídeo.
 */
export const VideoPlayer = forwardRef<
  HTMLVideoElement,
  {
    creativeId: string;
    name: string;
    autoPlay?: boolean;
    /** Repetir até o dono decidir (o modo revisão). */
    loop?: boolean;
    className?: string;
  }
>(function VideoPlayer({ creativeId, name, autoPlay = false, loop = false, className }, ref) {
  return (
    <video
      ref={ref}
      key={creativeId}
      data-testid="creative-video"
      src={mediaUrl(creativeId)}
      aria-label={`Vídeo ${name}`}
      controls
      playsInline
      preload={autoPlay ? 'auto' : 'metadata'}
      autoPlay={autoPlay}
      loop={loop}
      className={`aspect-[9/16] max-h-[68dvh] w-auto max-w-full rounded-(--radius-card) border border-border bg-black ${className ?? ''}`}
    />
  );
});
