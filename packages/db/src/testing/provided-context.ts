/**
 * Valores que o setup global entrega aos testes (`project.provide` / `inject`). Fica num módulo próprio, importado
 * pelo setup e pelo harness, para que qualquer pacote que use o harness enxergue os tipos sem importar o setup.
 */
declare module 'vitest' {
  export interface ProvidedContext {
    /** Conexão de administração do servidor de testes. */
    pgAdminUrl: string;
    /** Banco-modelo já migrado, clonado por cada arquivo de teste. */
    pgTemplateDb: string;
  }
}

export {};
