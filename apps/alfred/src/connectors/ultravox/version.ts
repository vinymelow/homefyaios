/**
 * A Ultravox (a voz do Jarvis; ADR-040; INV-007). A API REST dela NÃO leva versão na URL, então o que se fixa aqui é a FORMA do que
 * o Alfred envia e lê em `POST /api/calls`: o schema de `call-request.ts` (que o conector valida antes de enviar e que a Ultravox
 * falsa valida ao receber) e as fixtures de `apps/alfred/test/fixtures/ultravox`. Elas foram escritas a partir da documentação,
 * não gravadas de uma conta de verdade (o repositório ainda não tem chave da Ultravox): a primeira conferência contra a Ultravox é
 * um portão do dono do M4 (`docs/ROADMAP.md` §4), e o teste de contrato diz onde a forma divergir.
 */

/** O único destino das chamadas reais: a chave viaja num cabeçalho, então o endereço não pode ser configurável por engano. */
export const ULTRAVOX_API_ORIGIN = 'https://api.ultravox.ai' as const;

/** O único caminho que o Alfred chama na Ultravox. */
export const ULTRAVOX_CALLS_PATH = '/api/calls' as const;

/** Quando a forma foi escrita a partir da documentação (mudar exige nova fixture e novo teste de contrato). */
export const ULTRAVOX_CONTRACT_DATE = '2026-10' as const;

/** A chave que a Ultravox falsa confere: uma constante claramente falsa, que nunca abre a Ultravox de verdade (INV-013). */
export const FAKE_ULTRAVOX_API_KEY = 'fake-ultravox-key-example-not-real';
