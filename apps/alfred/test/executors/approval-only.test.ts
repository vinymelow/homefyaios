/**
 * Quem cumpre cada tipo de ação (ADR-043; INV-002, INV-003): o contrato de propostas diz se a ação tem executor (`executor`) ou se a
 * própria aprovação é o efeito (`approval`). Os dois lados precisam bater, senão uma ação nasce sem ninguém que a cumpra, ou um
 * executor pega o que não é dele.
 */
import {
  APPROVAL_ONLY_ACTIONS,
  PROPOSAL_ACTION_TYPES,
  PROPOSAL_CONTRACTS,
} from '@homefy/contracts/proposals';
import { describe, expect, it } from 'vitest';
import { X1_ACTIONS } from '../../src/executors/x1';
import { X2_ACTIONS } from '../../src/executors/x2-actions';
import { ACTION_KLAVIYO_DRAFT } from '../../src/executors/retention-klaviyo';
import { RETENTION_ACTIONS } from '../../src/executors/retention-reply';
import { ACTION_SOCIAL_REPLY } from '../../src/executors/social-reply';
import { ACTION_IMAGE } from '../../src/policy/image-facts';
import { ACTION_VIDEO } from '../../src/policy/video-facts';

describe('quem cumpre cada ação', () => {
  it('toda ação com `execution: executor` tem um executor (X1, X2, X3 de retenção, do Klaviyo e do direct, ou X5 de vídeo e de imagem), e nenhuma outra tem', () => {
    for (const action of PROPOSAL_ACTION_TYPES) {
      const hasExecutor =
        X1_ACTIONS.includes(action) ||
        X2_ACTIONS.includes(action) ||
        RETENTION_ACTIONS.includes(action) ||
        action === ACTION_KLAVIYO_DRAFT ||
        action === ACTION_SOCIAL_REPLY ||
        action === ACTION_VIDEO ||
        action === ACTION_IMAGE;
      expect(hasExecutor, action).toBe(PROPOSAL_CONTRACTS[action].execution === 'executor');
    }
  });

  it('só a rodada de criativos, os concorrentes, os ativos da página, a lição, a decisão pedida por um agente da tela (M11) e o cartão de resultado terminal (M12, ADR-054 ponto 6) são cumpridos pela aprovação: nenhum executor os pega e nenhum rollback os espera', () => {
    expect([...APPROVAL_ONLY_ACTIONS].sort()).toEqual([
      'agent.apply_revision',
      'agent.owner_decision',
      'creatives.approve_round',
      'page.approve_assets',
      'product.define_test_cutoff',
      'product.resolve_outcome',
      'research.approve_competitors',
    ]);
    for (const action of APPROVAL_ONLY_ACTIONS) {
      expect(X1_ACTIONS).not.toContain(action);
      expect(X2_ACTIONS).not.toContain(action);
      expect(action).not.toBe(ACTION_VIDEO);
      expect(action).not.toBe(ACTION_IMAGE);
    }
  });
});
