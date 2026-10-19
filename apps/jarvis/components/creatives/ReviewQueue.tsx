'use client';

import type { CreativeView } from '@homefy/contracts';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useAllCreatives } from './queries';

// O modo revisão é uma tela à parte (e o vídeo, mais ainda): só é baixado quando o dono o abre, fora dos 250 KB da primeira carga.
const ReviewMode = dynamic(() => import('./ReviewMode').then((m) => m.ReviewMode), { ssr: false });

/**
 * Carrega a fila (os vídeos `in_review`, todos) e abre o modo revisão com ela. A fila é a de quando abriu: depois da última decisão a
 * lista relida vem vazia, e isso não pode fechar a revisão antes da tela de "concluída".
 */
export function ReviewQueue({
  product,
  onClose,
}: {
  product?: string | undefined;
  onClose: () => void;
}) {
  const queue = useAllCreatives({ status: 'in_review', product });
  const [initial, setInitial] = useState<CreativeView[] | null>(null);
  const loaded = !queue.isPending && !queue.loadingMore;
  const nothing = loaded && (queue.isError || queue.items.length === 0);
  // A primeira fila que chega é a fila da revisão (ajuste de estado durante a renderização, protegido por `initial === null`).
  if (initial === null && loaded && !nothing) setInitial(queue.items);
  // Nada para rever (alguém decidiu em outro aparelho, ou a leitura falhou): volta à tela em vez de abrir uma revisão vazia.
  useEffect(() => {
    if (initial === null && nothing) onClose();
  }, [initial, nothing, onClose]);
  if (initial === null) return null;
  return <ReviewMode items={initial} onClose={onClose} />;
}
