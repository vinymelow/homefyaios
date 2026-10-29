'use client';

/**
 * A ferramenta de cliente `show_department` (M12; ADR-054 pontos 1 e 4): o modelo pediu para abrir um departamento e a tela navega
 * (sem recarregar: a conversa continua). Só navega quando o pedido muda; o dono pode voltar sem a tela o puxar de novo.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { departmentHref } from '@/lib/voice/controller';
import { useVoice } from '@/lib/voice/provider';

export function VoiceNavigation(): null {
  const router = useRouter();
  const { shownDepartment } = useVoice();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (shownDepartment === null || shownDepartment === last.current) return;
    last.current = shownDepartment;
    router.push(departmentHref(shownDepartment));
  }, [router, shownDepartment]);
  return null;
}
