/**
 * Quem depende de quem, para desativar um agente pela tela (M11; ADR-049 §7; ROADMAP T-1109): os playbooks que têm um passo do agente e os papéis
 * que não saem pela tela. Desativar é recusado enquanto houver dependência, e a recusa diz qual (tirar o agente de um playbook é código).
 */

/** Os papéis que não saem pela tela (ADR-049 §7 e §8). */
const CORE_ROLES: Readonly<Record<string, string>> = {
  A0: 'O Alfred (A0) é o seu canal com o sistema: não se desativa pela tela.',
  A10: 'O Instrutor (A10) é quem muda os agentes: não se desativa pela tela.',
};

/** Por que este agente não pode ser desativado pela tela, ou `null`. */
export function disableProblem(agent: string, playbooks: readonly string[]): string | null {
  const core = CORE_ROLES[agent];
  if (core) return core;
  if (playbooks.length > 0) {
    return `O ${playbooks.join(' e o ')} depende do ${agent}. Desativar pararia o fluxo: mudar o playbook é código (peça ao agente de código).`;
  }
  return null;
}

/** De cada agente, os playbooks que têm um passo dele (na ordem dos playbooks). */
export function playbookDependents(
  playbooks: readonly { id: string; agents: readonly string[] }[],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const pb of playbooks) {
    for (const agent of new Set(pb.agents)) out.set(agent, [...(out.get(agent) ?? []), pb.id]);
  }
  return out;
}

/** Os agentes de cada playbook carregado (`loadPlaybooks().all()`): os passos `agent`. */
export function agentsOfPlaybooks(
  loaded: readonly {
    definition: { id: string; steps: readonly { kind: string; agent?: string }[] };
  }[],
): { id: string; agents: string[] }[] {
  return loaded.map((pb) => ({
    id: pb.definition.id,
    agents: pb.definition.steps.flatMap((s) => (s.kind === 'agent' && s.agent ? [s.agent] : [])),
  }));
}
