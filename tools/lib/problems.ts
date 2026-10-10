export type Level = 'error' | 'warning';

export interface Problem {
  level: Level;
  message: string;
}

export interface CheckResult {
  /** Nome curto da verificação, exibido no relatório. */
  name: string;
  problems: Problem[];
  /** Linhas informativas (cobertura, contagens). */
  notes: string[];
}

export const error = (message: string): Problem => ({ level: 'error', message });
export const warning = (message: string): Problem => ({ level: 'warning', message });

export const errorsOf = (r: CheckResult): Problem[] =>
  r.problems.filter((p) => p.level === 'error');
