/**
 * As chaves da falsa do provedor de vídeo (INV-013): constantes do CÓDIGO da falsa, claramente falsas, que só valem contra ela. O
 * executor, em `CONNECTORS_MODE=fake`, usa estas e nunca lê as credenciais de escrita dos provedores (IMPLEMENTATION.md §4.3;
 * como a Shopify falsa usa `FAKE_WRITE_TOKEN`); com conectores reais o processo recusa subir com a falsa configurada.
 */
export const FAKE_KLING_ACCESS_KEY = 'fake-kling-access-key-not-real';
export const FAKE_KLING_SECRET_KEY = 'fake-kling-secret-key-not-real';
export const FAKE_VEO_API_KEY = 'fake-veo-api-key-not-real';
