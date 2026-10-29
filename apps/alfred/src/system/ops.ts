/**
 * O que o `alfred-updater` faz com a pilha (M11; ADR-051 ponto 2; IMPLEMENTATION.md §17.6). É uma PORTA: em produção, o Docker Compose da VPS
 * (`docker-ops.ts`); em testes e no e2e, a falsa (`fake-ops.ts`), que obedece a um arquivo de controle. O updater só conhece esta interface.
 *
 * Toda mensagem que sai daqui para o dono é escrita pelo Alfred: o texto do Docker vai só para o log (INV-004).
 */
import type { ProcessState } from '@homefy/contracts/system';

export interface ProcessInfo {
  name: string;
  state: ProcessState;
}

export interface BackupInfo {
  ref: string;
  at: Date;
  bytes: number;
}

export interface HealthWait {
  healthy: boolean;
  /** Os processos que não ficaram saudáveis (nomes do Compose), para o log e a frase curta. */
  failing: string[];
}

/** Erro de uma etapa: a frase é do Alfred; o detalhe (saída do Docker) é só para o log. */
export class UpdaterStepError extends Error {
  readonly detail: string;
  constructor(message: string, detail = '') {
    super(message);
    this.name = 'UpdaterStepError';
    this.detail = detail;
  }
}

export interface UpdaterOps {
  /** A versão que está no ar (`AAAA.MM.DD.N`, ou `local` em desenvolvimento). */
  currentVersion(): Promise<string>;
  /** A versão publicada mais nova (canal `stable` do GHCR); `null` se não deu para ver agora. */
  checkAvailable(): Promise<string | null>;
  /** Cópia do banco (pg_dump) na pasta de cópias da VPS. `forVersion`: a atualização que a pediu (ausente na cópia diária). */
  backup(label: string, forVersion?: string): Promise<BackupInfo>;
  lastBackup(): Promise<BackupInfo | null>;
  /** Baixa as imagens da versão, o pacote de infraestrutura dela e completa os segredos novos que ela pedir (nada é compilado na VPS). */
  prepare(version: string): Promise<void>;
  /** Migrações da versão (contêiner avulso `migrate`, expandir antes de contrair, §17.2). */
  migrate(version: string): Promise<void>;
  /** Sobe a pilha na versão (menos o próprio updater). */
  up(version: string): Promise<void>;
  /** Espera todos os processos ficarem saudáveis, até o prazo. */
  waitHealthy(version: string, timeoutMs: number): Promise<HealthWait>;
  /** Grava a versão como a que está no ar (e a anterior, para a volta). */
  commit(version: string, previous: string): Promise<void>;
  /** Troca o próprio updater pela versão nova, por fora do contêiner dele (um auxiliar avulso). */
  handOff(version: string): Promise<void>;
  processes(): Promise<ProcessInfo[]>;
}
