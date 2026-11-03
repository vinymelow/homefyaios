import { redirect } from 'next/navigation';
import { BrandMark } from '@/components/shell/BrandMark';
import { checkSession } from '@/lib/session.server';
import { LoginForm } from './LoginForm';

export const metadata = { title: 'Entrar' };

export default async function LoginPage() {
  const check = await checkSession();
  if (check.kind === 'ok') redirect('/');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <header className="flex items-center gap-3">
        <BrandMark />
        <div>
          <h1 className="text-xl leading-tight font-bold tracking-[-0.03em]">Jarvis</h1>
          <p className="text-sm text-dim">Homefy AI OS</p>
        </div>
      </header>
      {check.kind === 'unreachable' ? (
        <p
          role="alert"
          className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4 text-sm"
        >
          A Alfred não responde agora. Confira se o serviço está no ar e recarregue a página.
        </p>
      ) : (
        <LoginForm
          bootstrapRequired={check.bootstrapRequired}
          passkeysElsewhere={check.passkeysElsewhere}
        />
      )}
    </main>
  );
}
