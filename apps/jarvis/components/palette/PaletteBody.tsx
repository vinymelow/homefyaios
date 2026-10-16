'use client';

import { ArrowRight, CircleHelp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';
import { HELP_LINES, paletteItems, type PaletteItem } from '@/lib/palette';
import { useJarvisStore } from '@/lib/store';

/**
 * O corpo da paleta (§12.4): um campo e a lista do que o texto oferece, com o padrão `combobox` (o foco fica no campo, as setas movem a
 * opção ativa, Enter executa). Só é carregado na primeira vez que a paleta abre (fora da primeira carga). A paleta nunca decide: as
 * ações só ABRIR telas e ARMAR respostas que o dono confirma lá (G-61, G-98).
 */
export default function PaletteBody({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [help, setHelp] = useState(false);
  const items = useMemo(() => paletteItems(text), [text]);
  const current = Math.min(active, Math.max(0, items.length - 1));

  function run(item: PaletteItem | undefined): void {
    if (!item) return;
    const store = useJarvisStore.getState();
    const { action } = item;
    switch (action.kind) {
      case 'note':
        return; // só explica; fica aberta para o dono corrigir o texto
      case 'help':
        setHelp(true);
        return;
      case 'navigate':
        router.push(action.href);
        break;
      case 'arm':
        store.requestArm({ code: action.code, decision: action.decision });
        router.push(`/decisions/${action.code}`);
        break;
      case 'killswitch':
        store.requestKillswitch(action.level);
        break;
      case 'submit':
        store.setSubmitPrefill({
          sourceUrl: action.sourceUrl,
          supplier: action.supplier,
          notes: action.notes,
        });
        router.push('/submit');
        break;
    }
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + items.length) % items.length);
    } else if (event.key === 'Enter') {
      // Letras e Enter com Ctrl/Cmd são atalhos do navegador, não da paleta.
      if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      run(items[current]);
    }
  }

  const optionId = (index: number): string => `${listId}-${index}`;
  return (
    <div className="flex flex-col">
      <div className="border-b border-border p-3">
        <label htmlFor={`${listId}-input`} className="sr-only">
          Digite um comando ou o nome de uma tela
        </label>
        <input
          id={`${listId}-input`}
          data-testid="palette-input"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={items.length > 0 ? optionId(current) : undefined}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          placeholder="aprovar 214 · produto <link> · parar · pipeline"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setHelp(false);
          }}
          onKeyDown={onKeyDown}
          className="h-11 w-full rounded-(--radius-control) border border-border bg-bg px-3 text-base"
        />
      </div>

      {help ? (
        <div className="p-3 text-sm" data-testid="palette-help">
          <p className="mb-2 flex items-center gap-1.5 font-medium">
            <CircleHelp aria-hidden className="size-4" />O que a paleta entende (o mesmo do
            WhatsApp)
          </p>
          <dl className="grid gap-1.5">
            {HELP_LINES.map(({ example, meaning }) => (
              <div key={example} className="grid gap-0.5 sm:grid-cols-[14rem_1fr] sm:gap-3">
                <dt className="num font-medium">{example}</dt>
                <dd className="text-dim">{meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : items.length === 0 ? (
        <p className="p-4 text-sm text-dim" data-testid="palette-empty">
          Nada com esse nome. Digite &quot;ajuda&quot; para ver o que a paleta entende.
        </p>
      ) : (
        <ul
          id={listId}
          role="listbox"
          aria-label="Comandos e telas"
          data-testid="palette-list"
          className="max-h-[50dvh] overflow-y-auto p-1"
        >
          {items.map((item, index) => (
            <li
              key={item.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === current}
              aria-disabled={item.action.kind === 'note' || undefined}
              data-testid="palette-item"
              data-kind={item.action.kind}
              onMouseMove={() => setActive(index)}
              onClick={() => run(item)}
              className={cn(
                'flex cursor-pointer items-start gap-2 rounded-(--radius-control) px-3 py-2 pointer-coarse:min-h-11',
                index === current && 'bg-surface-2',
                item.action.kind === 'note' && 'cursor-default text-dim',
              )}
            >
              <ArrowRight aria-hidden className="mt-1 size-4 shrink-0 text-dim" />
              <span className="flex flex-col">
                <span className="text-sm font-medium">{item.label}</span>
                <span className="text-xs text-dim">{item.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <p className="border-t border-border px-3 py-2 text-xs text-dim">
        ↑ ↓ escolhem · Enter abre · Esc fecha. Aqui nada é decidido: aprovar, rejeitar e adiar só
        armam a resposta no cartão.
      </p>
    </div>
  );
}
