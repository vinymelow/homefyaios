'use client';

/**
 * As consultas da Biblioteca (§12.2: chaves fixas, `staleTime` de 30 s). Todas começam em `['library', …]`: um evento de artefato ou de
 * vídeo relê a tela (lib/invalidate.ts). Só leitura. Os arquivos NÃO passam por aqui: o download é um link GET para a mesma origem
 * (o proxy da Alfred, atrás do cookie), e o navegador nunca vê o endereço do armazenamento.
 */
import { LibraryListResponse, LibraryPageDetail, type LibraryType } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export function useLibrary(type: LibraryType) {
  return useQuery({
    queryKey: ['library', 'list', type],
    queryFn: () => apiGet(`/api/library?type=${type}`, LibraryListResponse),
  });
}

/** O HTML sanitizado de uma versão da página (para o código e para o preview isolado). */
export function useLibraryPage(artifactId: string) {
  return useQuery({
    queryKey: ['library', 'page', artifactId],
    queryFn: () =>
      apiGet(`/api/library/pages/${encodeURIComponent(artifactId)}`, LibraryPageDetail),
  });
}
