'use client';

import { ProductRewriteResponse, ProductSubmitResponse } from '@homefy/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { apiPost, errorMessage } from '@/lib/api';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import {
  buildRewriteRequest,
  buildSubmitRequest,
  EMPTY_FIELDS,
  type FieldErrors,
  type SubmitFields,
} from '@/lib/submit-form';
import { Button } from '../ui/button';

export interface RewriteTarget {
  productId: string;
  /** O nome que a loja tem (a tela o mostra na confirmação; a API não o recebe: o nome continua o da loja). */
  title: string;
  /** O que a tela já sabe do produto (`fieldsFromProduct`). */
  initial: SubmitFields;
}

/**
 * "Novo produto" (§13.2): a URL do fornecedor, o fornecedor, o mercado (EUA por padrão), o custo unitário, o frete, notas e
 * restrições. Sem custo unitário o envio é aceito, mas o produto fica marcado e não entra em teste de anúncio. O link, o
 * fornecedor e as notas são DADOS (INV-004): os agentes os leem como dado, nunca como instrução.
 */
export function SubmitProductForm({
  onDone,
  rewrite,
}: {
  onDone?: () => void;
  /** Produto que JÁ está na loja (G-63): o mesmo formulário, sem o nome, que reescreve a página dele em vez de criar um produto. */
  rewrite?: RewriteTarget;
}) {
  const queryClient = useQueryClient();
  const stale = useJarvisStore(selectIsStale);
  // O "produto <link>" da paleta chega pelo store: o formulário abre já com o link, o fornecedor e as notas (o dono confere e envia).
  const [fields, setFields] = useState<SubmitFields>(
    () => rewrite?.initial ?? { ...EMPTY_FIELDS, ...useJarvisStore.getState().submitPrefill },
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const ids = {
    url: useId(),
    supplier: useId(),
    market: useId(),
    unit: useId(),
    shipping: useId(),
    title: useId(),
    category: useId(),
    notes: useId(),
  };

  const submit = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      if (rewrite) {
        const done = await apiPost(
          `/api/products/${encodeURIComponent(rewrite.productId)}/rewrite`,
          body,
          ProductRewriteResponse,
        );
        return {
          productId: done.productId,
          title: rewrite.title,
          missingUnitCost: done.missingUnitCost,
        };
      }
      const done = await apiPost('/api/products', body, ProductSubmitResponse);
      return {
        productId: done.productId,
        title: done.title,
        missingUnitCost: done.missingUnitCost,
      };
    },
    onSuccess: ({ productId }) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['product', productId] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });

  const rewriting = rewrite !== undefined;
  useEffect(() => {
    useJarvisStore.getState().clearSubmitPrefill(); // o que valia já entrou no estado inicial
    if (rewriting) return;
    // Já com o formulário aberto, um novo pedido da paleta troca os campos.
    return useJarvisStore.subscribe((state, previous) => {
      const prefill = state.submitPrefill;
      if (!prefill || prefill === previous.submitPrefill) return;
      state.clearSubmitPrefill();
      setFields((current) => ({ ...current, ...prefill }));
    });
  }, [rewriting]);

  const set = <K extends keyof SubmitFields>(key: K, value: SubmitFields[K]) =>
    setFields((current) => ({ ...current, [key]: value }));

  if (submit.isSuccess) {
    const done = submit.data;
    return (
      <div className="flex flex-col gap-3" data-testid="submit-done">
        <p role="status" className="flex items-start gap-2 text-sm">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
          <span>
            <strong className="font-medium">{done.title}</strong>{' '}
            {rewrite
              ? 'já está na fila do Analista de Produto: a página será refeita do começo e você decide antes de qualquer coisa ir para a loja.'
              : 'entrou no Pipeline e já está na fila do Analista de Produto.'}
          </span>
        </p>
        {done.missingUnitCost ? (
          <p data-testid="submit-missing-cost" className="text-sm">
            Sem o custo unitário o produto fica marcado e não entra em teste de anúncios. Você pode
            informar o custo depois.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {rewrite ? (
            <Button variant="primary" data-testid="rewrite-close" onClick={onDone}>
              Fechar
            </Button>
          ) : (
            <>
              <Link
                href={`/pipeline/${done.productId}`}
                data-testid="submit-open"
                className="inline-flex h-10 items-center rounded-(--radius-control) border border-transparent bg-text px-4 text-sm font-medium text-bg hover:opacity-90 pointer-coarse:h-11"
              >
                Abrir o produto
              </Link>
              <Button
                data-testid="submit-another"
                onClick={() => {
                  submit.reset();
                  setFields(EMPTY_FIELDS);
                  setErrors({});
                }}
              >
                Enviar outro
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      noValidate
      data-testid="submit-form"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const built = rewrite ? buildRewriteRequest(fields) : buildSubmitRequest(fields);
        if (!built.ok) {
          setErrors(built.errors);
          return;
        }
        setErrors({});
        submit.mutate(built.body);
      }}
    >
      {rewrite ? (
        <p data-testid="rewrite-intro" className="text-sm text-dim">
          Este produto já está na loja. O link e os custos entram no produto; o nome, o preço e o
          estado continuam os da loja, e nada vai para a loja sem a sua aprovação.
        </p>
      ) : null}
      <Field id={ids.url} label="Link do produto no fornecedor" error={errors.sourceUrl} required>
        <input
          id={ids.url}
          data-testid="submit-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://…"
          value={fields.sourceUrl}
          onChange={(event) => set('sourceUrl', event.target.value)}
          aria-invalid={errors.sourceUrl ? true : undefined}
          className={INPUT}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={ids.supplier} label="Fornecedor" error={errors.supplier} required>
          <input
            id={ids.supplier}
            data-testid="submit-supplier"
            value={fields.supplier}
            maxLength={80}
            onChange={(event) => set('supplier', event.target.value)}
            aria-invalid={errors.supplier ? true : undefined}
            className={INPUT}
          />
        </Field>
        <Field id={ids.market} label="Mercado" error={errors.market}>
          <input
            id={ids.market}
            data-testid="submit-market"
            value={fields.market}
            maxLength={8}
            onChange={(event) => set('market', event.target.value)}
            aria-invalid={errors.market ? true : undefined}
            className={INPUT}
          />
        </Field>
        <Field
          id={ids.unit}
          label="Custo unitário (US$)"
          hint="Em dólar, por exemplo 7,45. Sem ele o produto não entra em teste de anúncios."
          error={errors.unitCost}
        >
          <input
            id={ids.unit}
            data-testid="submit-unit-cost"
            inputMode="decimal"
            value={fields.unitCost}
            onChange={(event) => set('unitCost', event.target.value)}
            aria-invalid={errors.unitCost ? true : undefined}
            className={`${INPUT} num`}
          />
        </Field>
        <Field id={ids.shipping} label="Frete (US$)" error={errors.shippingCost}>
          <input
            id={ids.shipping}
            data-testid="submit-shipping-cost"
            inputMode="decimal"
            value={fields.shippingCost}
            onChange={(event) => set('shippingCost', event.target.value)}
            aria-invalid={errors.shippingCost ? true : undefined}
            className={`${INPUT} num`}
          />
        </Field>
        {rewrite ? null : (
          <Field
            id={ids.title}
            label="Nome de trabalho"
            hint="Opcional. Sem ele, o nome sai do link; o Analista confirma o produto de verdade."
            error={errors.title}
          >
            <input
              id={ids.title}
              data-testid="submit-title"
              value={fields.title}
              maxLength={200}
              onChange={(event) => set('title', event.target.value)}
              className={INPUT}
            />
          </Field>
        )}
        <Field id={ids.category} label="Categoria" error={errors.category}>
          <input
            id={ids.category}
            data-testid="submit-category"
            value={fields.category}
            maxLength={80}
            onChange={(event) => set('category', event.target.value)}
            className={INPUT}
          />
        </Field>
      </div>
      <Field
        id={ids.notes}
        label="Notas e restrições"
        hint="O que o sistema deve saber. Os agentes leem isto como dado, nunca como ordem."
        error={errors.notes}
      >
        <textarea
          id={ids.notes}
          data-testid="submit-notes"
          rows={3}
          maxLength={2000}
          value={fields.notes}
          onChange={(event) => set('notes', event.target.value)}
          className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
        />
      </Field>
      <label className="flex items-start gap-2 text-sm pointer-coarse:min-h-11">
        <input
          type="checkbox"
          data-testid="submit-regulated"
          checked={fields.regulated}
          onChange={(event) => set('regulated', event.target.checked)}
          className="mt-0.5 size-4"
        />
        <span>
          Produto com restrição (regulado)
          <span className="block text-xs text-dim">
            A página nunca é liberada sozinha: sempre passa por você.
          </span>
        </span>
      </label>

      {stale ? (
        <p data-testid="submit-stale" className="text-sm text-attention">
          Sem a conexão em tempo real o envio fica desativado: o Pipeline pode estar atrasado.
        </p>
      ) : null}
      {submit.isError ? (
        <p role="alert" data-testid="submit-error" className="text-sm text-attention">
          {errorMessage(submit.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          variant="primary"
          data-testid="submit-send"
          disabled={submit.isPending || stale}
        >
          {submit.isPending ? 'Enviando…' : rewrite ? 'Reescrever a página' : 'Enviar produto'}
        </Button>
        {onDone ? (
          <Button variant="ghost" onClick={onDone} disabled={submit.isPending}>
            Cancelar
          </Button>
        ) : null}
      </div>
    </form>
  );
}

const INPUT =
  'h-10 w-full rounded-(--radius-control) border border-border bg-bg px-3 text-sm pointer-coarse:h-11';

function Field({
  id,
  label,
  hint,
  error,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error: string | undefined;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {required ? <span className="text-attention"> *</span> : null}
      </label>
      {children}
      {hint ? <p className="text-xs text-dim">{hint}</p> : null}
      {error ? (
        <p role="alert" data-testid={`error-${id}`} className="text-xs text-attention">
          {error}
        </p>
      ) : null}
    </div>
  );
}
