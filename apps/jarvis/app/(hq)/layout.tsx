import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { StatusStrip } from '@/components/hud/StatusStrip';
import { TabBar } from '@/components/shell/TabBar';
import { LayoutProvider } from '@/lib/layout-context';
import { readLayoutMode } from '@/lib/layout.server';
import { Providers } from '@/lib/providers';
import { checkSession } from '@/lib/session.server';
import { Nav } from './Nav';

/**
 * A casca do HQ (ADR-042; M12: ADR-054 ponto 1): confere a sessão no servidor, decide o modo da barra (`voice`, o padrão, ou `classic`,
 * por `JARVIS_LAYOUT` ou pelo cookie deste navegador) e monta a barra lateral, a faixa de status no alto, a barra inferior do celular e a
 * conexão em tempo real. O link "Ir para o conteúdo" é o primeiro foco da página (pula a navegação).
 */
export default async function HqLayout({
  children,
  modal,
}: {
  children: ReactNode;
  /** A rota interceptada `@modal/(.)submit`: o "Novo produto" como modal sobre a tela atual (§12.1). */
  modal: ReactNode;
}) {
  const [check, layout] = await Promise.all([checkSession(), readLayoutMode()]);
  if (check.kind === 'anonymous') redirect('/login');
  if (check.kind === 'unreachable') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 p-6">
        <h1 className="text-xl font-semibold">A Alfred não responde</h1>
        <p role="alert" className="text-sm text-dim">
          O Jarvis só mostra o que a Alfred informa. Confira se o serviço está no ar e recarregue.
        </p>
      </main>
    );
  }
  return (
    <Providers>
      <LayoutProvider layout={layout}>
        <a
          href="#conteudo"
          className="fixed top-2 left-2 z-50 inline-flex min-h-11 -translate-y-[200%] items-center rounded-(--radius-control) bg-accent px-4 text-sm font-semibold text-on-accent focus:translate-y-0"
        >
          Ir para o conteúdo
        </a>
        <div className="min-h-dvh sm:flex">
          <Nav operatorName={check.session.operator.displayName} layout={layout} />
          <div className="flex min-w-0 flex-1 flex-col">
            <StatusStrip />
            <main
              id="conteudo"
              className="flex-1 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] sm:pb-8"
            >
              {children}
            </main>
          </div>
        </div>
        <TabBar layout={layout} />
        {modal}
      </LayoutProvider>
    </Providers>
  );
}
