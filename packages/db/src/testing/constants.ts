import type { RoleName } from '../roles/matrix';

/** Imagem de produção do banco (ADR-004); os testes rodam exatamente nela. */
export const IMAGE = 'pgvector/pgvector:pg17';

/** Senhas dos papéis nos testes: públicas de propósito, só existem no Postgres descartável. */
export const testRolePassword = (role: RoleName): string => `test-password-${role}`;
