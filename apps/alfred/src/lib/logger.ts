/**
 * Subconjunto do pino que o código usa. Os módulos dependem desta interface, não do pino, para que testes e
 * processos de linha de comando não precisem carregá-lo. O logger real, com redação de segredos, entra no T-005.
 */
export interface Logger {
  debug(obj: object | string, msg?: string): void;
  info(obj: object | string, msg?: string): void;
  warn(obj: object | string, msg?: string): void;
  error(obj: object | string, msg?: string): void;
}

export const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
