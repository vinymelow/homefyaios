import { ALLOWED_CSS } from './allowlist';

export interface StyleResult {
  /** O `style` limpo (`prop:valor;prop:valor;`), vazio se nada sobrou. */
  css: string;
  /** Propriedades (ou declarações) recusadas, para o relatório. */
  rejected: string[];
}

/**
 * Limpa um atributo `style`: cada declaração precisa ser de uma propriedade da lista fechada e ter exatamente o formato
 * permitido para ela. Não interpreta CSS (nada de comentários, escapes, `url()`, funções): o que não casa é descartado.
 */
export function sanitizeStyle(value: string): StyleResult {
  const kept = new Map<string, string>();
  const rejected: string[] = [];
  for (const declaration of value.split(';')) {
    const text = declaration.trim();
    if (text === '') continue;
    const colon = text.indexOf(':');
    if (colon <= 0) {
      rejected.push(text.slice(0, 40));
      continue;
    }
    const property = text.slice(0, colon).trim().toLowerCase();
    const raw = text
      .slice(colon + 1)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const rule = Object.hasOwn(ALLOWED_CSS, property) ? ALLOWED_CSS[property] : undefined;
    if (!rule || !rule.test(raw)) {
      rejected.push(property.slice(0, 40));
      continue;
    }
    kept.set(property, raw);
  }
  return {
    css: [...kept].map(([property, v]) => `${property}:${v};`).join(''),
    rejected,
  };
}
