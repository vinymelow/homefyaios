import { BrandMark } from '@/components/shell/BrandMark';
import { checkSession } from '@/lib/session.server';
import { InviteForm } from './InviteForm';

export const metadata = { title: 'Primeiro acesso' };

/**
 * O convite de primeiro acesso (M11, T-1115; ADR-051 ponto 2): o link que `install.sh`, `alfred invite` ou os Ajustes imprimem. O segredo vem no
 * fragmento (`#…`): o navegador não o manda ao servidor, então esta página só o lê no aparelho e o usa UMA vez para criar a passkey.
 */
export default async function InvitePage() {
  const check = await checkSession();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <header className="flex items-center gap-3">
        <BrandMark />
        <div>
          <h1 className="text-xl leading-tight font-bold tracking-[-0.03em]">Jarvis</h1>
          <p className="text-sm text-dim">Primeiro acesso</p>
        </div>
      </header>
      {check.kind === 'unreachable' ? (
        <p
          role="alert"
          className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4 text-sm"
        >
          A Alfred não responde agora. Recarregue em 1 minuto.
        </p>
      ) : (
        <InviteForm signedIn={check.kind === 'ok'} />
      )}
    </main>
  );
}
