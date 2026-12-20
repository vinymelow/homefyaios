/**
 * Por que a DM não saiu (ADR-073 ponto 5; `social.dm.skipped`), na voz do dono. Módulo sem dependências: a linha do tempo (`describe-event`) e
 * a tela Social usam a mesma tabela sem que a tela carregue o descritor de eventos inteiro (orçamento de JS, INV-023).
 */
export const SOCIAL_SKIP: Record<string, string> = {
  no_link: 'post sem ligação aprovada',
  too_old: 'comentário antigo demais',
  daily_cap: 'teto do dia atingido',
  credential_missing: 'sem token de envio',
  meta_rejected: 'a Meta recusou',
  meta_unexpected: 'resposta da Meta fora do contrato',
};
