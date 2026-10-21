import { safeHttpUrl } from '@/lib/discovery';

/**
 * Um endereço que veio de fora (INV-004): só vira link se for http(s) de verdade; qualquer outra coisa (`javascript:`, `data:`, um
 * texto solto) aparece como texto simples, sem clique. O texto mostrado é sempre o recebido, nunca HTML.
 */
export function SafeLink({ url }: { url: string }) {
  const href = safeHttpUrl(url);
  if (href === null) return <span className="break-all">{url}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="break-all text-accent underline underline-offset-2"
    >
      {url}
    </a>
  );
}
