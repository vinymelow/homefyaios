import { SubmitProductForm } from '@/components/product/SubmitProductForm';

export const metadata = { title: 'Novo produto' };

/** O mesmo formulário do modal, em tela inteira: é o que aparece ao abrir /submit direto ou ao recarregar o modal. */
export default function SubmitPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">Novo produto</h1>
      <SubmitProductForm />
    </div>
  );
}
