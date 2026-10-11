import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { StatusStrip } from '@/components/hud/StatusStrip';
import { Providers } from '@/lib/providers';
import { checkSession } from '@/lib/session.server';
import { Nav } from './Nav';

/** A casca do HQ: confere a sessão no servidor e monta a faixa de status, a navegação e a conexão em tempo real. */
export default async function HqLayout({
  children,
  modal,
}: {
  children: ReactNode;
  /** A rota interceptada `@modal/(.)submit`: o "Novo produto" como modal sobre a tela atual (§12.1). */
  modal: ReactNode;
}) {
  const check = await checkSession();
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
      <StatusStrip />
      <div className="flex min-h-[calc(100dvh-3rem)] flex-col md:flex-row">
        <Nav />
        <main id="conteudo" className="flex-1">
          {children}
        </main>
      </div>
      {modal}
    </Providers>
  );
}
