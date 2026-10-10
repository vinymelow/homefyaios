import { redirect } from 'next/navigation';
import { checkSession } from '@/lib/session.server';
import { LoginForm } from './LoginForm';

export const metadata = { title: 'Entrar' };

export default async function LoginPage() {
  const check = await checkSession();
  if (check.kind === 'ok') redirect('/');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-wide">JARVIS</h1>
        <p className="text-sm text-dim">Homefy HQ</p>
      </header>
      {check.kind === 'unreachable' ? (
        <p
          role="alert"
          className="rounded-(--radius-card) border border-border bg-surface p-4 text-sm"
        >
          A Alfred não responde agora. Confira se o serviço está no ar e recarregue a página.
        </p>
      ) : (
        <LoginForm bootstrapRequired={check.bootstrapRequired} />
      )}
    </main>
  );
}
