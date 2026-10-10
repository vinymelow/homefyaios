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
});
export type KillswitchChangeRequest = z.infer<typeof KillswitchChangeRequest>;

export const KillswitchChangeResponse = z.strictObject({
  from: KillswitchLevel,
  to: KillswitchLevel,
  /** `false` quando o nível pedido já era o atual. */
  changed: z.boolean(),
});
export type KillswitchChangeResponse = z.infer<typeof KillswitchChangeResponse>;
