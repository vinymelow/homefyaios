/**
 * Fecha o modal ao navegar para QUALQUER outro endereço por um link (por exemplo, "Abrir o produto"). Sem esta rota, o espaço
 * `@modal` guarda o último conteúdo que casou (a rota interceptada `(.)submit`) e o diálogo continua aberto por cima da página
 * nova. A rota interceptada tem prioridade na navegação suave; em acesso direto a /submit, quem responde é `submit/page.tsx`.
 */
export default function CloseModal() {
  return null;
}
