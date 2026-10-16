/**
 * A versão da Evolution API que o conector fala (INV-007, ADR-018): a v2.3. As fixtures de
 * `apps/alfred/test/fixtures/evolution` foram escritas a partir da documentação dessa versão (o envio de texto, a conexão, o
 * registro do webhook e a entrega `MESSAGES_UPSERT`); a primeira conferência contra uma instância de verdade é do dono, no
 * portão do M4 (ADR-039).
 */
export const EVOLUTION_API_VERSION = '2.3' as const;

/** O nome da instância: vai no caminho de toda chamada, então só aceita um alfabeto seguro. */
export const EVOLUTION_INSTANCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
