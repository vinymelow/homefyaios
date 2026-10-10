/** DTOs do kill switch (IMPLEMENTATION.md §11.2 e §14.3). Subir é livre; baixar exige passkey recente (INV-015). */
import { z } from 'zod';
import { IsoDateTime, KillswitchLevel } from '../primitives';

export const KillswitchStateResponse = z.strictObject({
  level: KillswitchLevel,
  changedAt: IsoDateTime,
  changedBy: z.string(),
  reason: z.string().nullable(),
});
export type KillswitchStateResponse = z.infer<typeof KillswitchStateResponse>;

export const KillswitchChangeRequest = z.strictObject({
  level: KillswitchLevel,
  /** Obrigatório e registrado: voltar ao normal só depois de ver o motivo (§14.3). */
  reason: z.string().trim().min(3).max(500),
  /**
   * O nível que quem decide está vendo. Ao DESCER, a Alfred só cumpre se o nível atual ainda for este; se um gatilho
   * subiu o nível no meio-tempo, responde 409 `killswitch.level_changed` e nada muda (INV-011: o dono não limpa uma
   * parada que nunca viu). O Jarvis sempre envia; quem omitir (ferramentas internas) abre mão dessa proteção.
   */
  expectedLevel: KillswitchLevel.optional(),
});
export type KillswitchChangeRequest = z.infer<typeof KillswitchChangeRequest>;

export const KillswitchChangeResponse = z.strictObject({
  from: KillswitchLevel,
  to: KillswitchLevel,
  /** `false` quando o nível pedido já era o atual. */
  changed: z.boolean(),
});
export type KillswitchChangeResponse = z.infer<typeof KillswitchChangeResponse>;
