/**
 * As credenciais que o dono conecta pelo Painel (`/api/credentials`; ADR-045; IMPLEMENTATION.md §11.2; INV-001, INV-008, INV-015).
 * Esta é a lista FECHADA dos campos que o cofre guarda: cada um diz QUEM o lê (o processo que o decifra) e se é de ESCRITA.
 *
 * Duas regras moram aqui e têm teste:
 *  - uma credencial de escrita só tem o `alfred-executor` como leitor (INV-001): o catálogo não consegue expressar outra coisa;
 *  - o segredo VAI da tela ao servidor e NUNCA volta: nenhum esquema de resposta tem campo para o valor (INV-008). Só o estado
 *    (conectado, versão, últimos 4 caracteres, quando).
 *
 * O navegador não decifra nada. O `alfred-api` decifra uma lista FECHADA (`API_READABLE_SLOTS`, ADR-052 ampliada pela ADR-053 e pela ADR-056): a chave da
 * Ultravox, o que ele usa para CONFERIR o que chega (client secret e domínio da Shopify, o número do dono), a LEITURA do R2 e o login Google do
 * domínio do Jarvis (client id e client secret). Nunca escrita.
 *
 * Desde a ADR-053 (M11, T-1118) o catálogo também guarda CONFIGURAÇÃO que não é segredo (`secret: false`: domínio da loja, endereço da
 * Evolution, bucket…), para nada depender do terminal. O formato é conferido na gravação (`validateCredentialValue`), então o processo
 * nunca recebe do cofre um valor que a configuração dele recusaria.
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';

/** Os processos que decifram: o dono da credencial e mais ninguém. A API só para os campos de `API_READABLE_SLOTS` (ADR-052). */
export const CREDENTIAL_READERS = ['executor', 'agents', 'scheduler', 'api'] as const;
export const CredentialReader = z.enum(CREDENTIAL_READERS);
export type CredentialReader = z.infer<typeof CredentialReader>;

export interface CredentialSlotDefinition {
  service: string;
  field: string;
  /** O que o dono lê na tela. */
  label: string;
  /** Onde o dono encontra este valor na conta do serviço. */
  help: string;
  /** Quem decifra. Credencial de escrita: SÓ `executor` (INV-001). */
  readers: readonly CredentialReader[];
  write: boolean;
  /** A variável de ambiente que vale enquanto não há valor no cofre (ADR-045 ponto 7: reserva e bootstrap). */
  envVar: string;
  /** O processo que faz o "testar conexão" (uma chamada SÓ de leitura com a credencial). Ausente: o campo ainda não tem teste (T-707). */
  testReader?: CredentialReader;
  /** `false`: configuração, não segredo (a tela mostra um campo de texto). Ausente: segredo (ADR-053). */
  secret?: false;
  /** O formato aceito (expressão regular, sem barras), conferido na gravação. */
  pattern?: string;
  /** O menor tamanho aceito. Padrão: 8. */
  minLength?: number;
  /** Um exemplo do formato, para a tela. Nunca um valor de verdade. */
  example?: string;
  /** O subtítulo sob o qual a tela junta campos do mesmo serviço (ADR-058: "App de leitura", "App de escrita"). */
  group?: string;
}

/** O guia curto que a tela mostra no alto da ficha de um serviço, para o dono saber o que colar e onde achar (ADR-058). */
export interface CredentialServiceGuide {
  title: string;
  lines: readonly string[];
}

const slot = (definition: CredentialSlotDefinition): CredentialSlotDefinition => definition;

/** Os grupos da ficha da Shopify (ADR-058): a tela separa a loja, o app de leitura e o app de escrita. */
export const SHOPIFY_STORE_GROUP = 'A loja';
export const SHOPIFY_READ_GROUP = 'App de leitura (agora)';
export const SHOPIFY_WRITE_GROUP = 'App de escrita (só mais tarde)';

export const CREDENTIAL_SLOTS = [
  // A Shopify (ADR-058; G-198; Q-06): DOIS apps, cada um conectado por Client ID + Client secret (app do Dev Dashboard: o Alfred troca os
  // dois por um token e o renova sozinho) OU por um token fixo (app personalizado antigo). O token obtido na troca vive só na memória do
  // processo: não tem campo aqui. Nenhum processo com LLM lê campo da Shopify (INV-001).
  slot({
    service: 'shopify',
    field: 'shop_domain',
    label: 'Shopify — endereço da loja',
    help: 'O endereço .myshopify.com (Shopify → Configurações → Domínios). Vale para os dois apps.',
    group: SHOPIFY_STORE_GROUP,
    readers: ['api', 'scheduler', 'executor'],
    write: false,
    envVar: 'SHOPIFY_SHOP_DOMAIN',
    testReader: 'scheduler',
    secret: false,
    pattern: '^[a-z0-9][a-z0-9-]*\\.myshopify\\.com$',
    minLength: 14,
    example: 'homefy.myshopify.com',
  }),
  slot({
    service: 'shopify',
    field: 'client_id',
    label: 'Shopify (leitura) — Client ID',
    help: 'Dev Dashboard → o app de leitura → Configurações → Client ID. App novo: cole este e o Client secret; o Alfred gera o token e renova sozinho.',
    group: SHOPIFY_READ_GROUP,
    readers: ['scheduler', 'executor'],
    write: false,
    envVar: 'SHOPIFY_CLIENT_ID',
    testReader: 'scheduler',
    secret: false,
    pattern: '^[A-Za-z0-9._-]{8,128}$',
    minLength: 8,
    example: '0123456789abcdef0123456789abcdef',
  }),
  slot({
    service: 'shopify',
    field: 'client_secret',
    label: 'Shopify (leitura) — Client secret',
    help: 'Dev Dashboard → o app de leitura → Configurações → Client secret. Confere os webhooks (sem ele, todo webhook é recusado) e, com o Client ID, gera o token.',
    group: SHOPIFY_READ_GROUP,
    readers: ['api', 'scheduler', 'executor'],
    write: false,
    envVar: 'SHOPIFY_CLIENT_SECRET',
    testReader: 'scheduler',
    minLength: 16,
  }),
  slot({
    service: 'shopify',
    field: 'token_read',
    label: 'Shopify (leitura) — token fixo, só app antigo',
    help: 'Só para app personalizado antigo, que mostra um token fixo. App novo do Dev Dashboard: deixe vazio e use Client ID + Client secret.',
    group: SHOPIFY_READ_GROUP,
    readers: ['scheduler', 'executor'],
    write: false,
    envVar: 'SHOPIFY_TOKEN_READ',
    testReader: 'scheduler',
  }),
  slot({
    service: 'shopify',
    field: 'write_client_id',
    label: 'Shopify (escrita) — Client ID',
    help: 'Dev Dashboard → o app de escrita (OUTRO app, só com write_products) → Configurações → Client ID. Tem de ser diferente do app de leitura.',
    group: SHOPIFY_WRITE_GROUP,
    readers: ['executor'],
    write: false,
    envVar: 'SHOPIFY_WRITE_CLIENT_ID',
    testReader: 'executor',
    secret: false,
    pattern: '^[A-Za-z0-9._-]{8,128}$',
    minLength: 8,
    example: 'fedcba9876543210fedcba9876543210',
  }),
  slot({
    service: 'shopify',
    field: 'write_client_secret',
    label: 'Shopify (escrita) — Client secret',
    help: 'Dev Dashboard → o app de escrita → Configurações → Client secret. Só o executor o usa, para publicar páginas que você aprovou.',
    group: SHOPIFY_WRITE_GROUP,
    readers: ['executor'],
    write: true,
    envVar: 'SHOPIFY_CLIENT_SECRET_WRITE',
    testReader: 'executor',
    minLength: 16,
  }),
  slot({
    service: 'shopify',
    field: 'token_write',
    label: 'Shopify (escrita) — token fixo, só app antigo',
    help: 'Só para app personalizado antigo de escrita (outro app, só com write_products). Nunca o token do app de leitura. App novo: use Client ID + Client secret.',
    group: SHOPIFY_WRITE_GROUP,
    readers: ['executor'],
    write: true,
    envVar: 'SHOPIFY_TOKEN_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'meta',
    field: 'token_read',
    label: 'Meta Ads — token de leitura',
    help: 'Token do usuário de sistema com permissão só de leitura na conta de anúncios.',
    readers: ['scheduler'],
    write: false,
    envVar: 'META_MCP_TOKEN_READ',
    testReader: 'scheduler',
  }),
  slot({
    service: 'meta',
    field: 'token_write',
    label: 'Meta Ads — token de escrita',
    help: 'Token separado do de leitura (ADR-047). Cria tudo PAUSADO; só o executor o usa.',
    readers: ['executor'],
    write: true,
    envVar: 'META_MCP_TOKEN_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'evolution',
    field: 'api_key',
    label: 'WhatsApp (Evolution) — chave de envio',
    help: 'Chave da instância da Evolution API que envia as mensagens ao dono.',
    readers: ['executor'],
    write: true,
    envVar: 'EVOLUTION_API_KEY_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'kling',
    field: 'api_key',
    label: 'Kling — API key',
    help: 'A API key da plataforma de desenvolvedor da Kling (kling.ai/dev, API Key). Na plataforma nova ela é a única chave. Na conta antiga, é a chave de acesso (Access Key), e a secreta vai logo abaixo.',
    readers: ['executor'],
    write: true,
    envVar: 'KLING_API_KEY_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'kling',
    field: 'api_secret',
    label: 'Kling — chave secreta (só conta antiga)',
    help: 'Deixe vazio se a Kling te deu uma chave só. Só a conta antiga, com Access Key e Secret Key, usa este campo.',
    readers: ['executor'],
    write: true,
    envVar: 'KLING_API_SECRET_WRITE',
  }),
  slot({
    service: 'veo',
    field: 'api_key',
    label: 'Veo — chave de acesso',
    help: 'Chave da API de vídeo do Google.',
    readers: ['executor'],
    write: true,
    envVar: 'VEO_API_KEY_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'r2',
    field: 'access_key',
    label: 'Armazenamento (R2) — chave de acesso de escrita',
    help: 'Token do R2 com escrita no balde dos vídeos e das imagens.',
    readers: ['executor'],
    write: true,
    envVar: 'R2_ACCESS_KEY_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'r2',
    field: 'secret_key',
    label: 'Armazenamento (R2) — chave secreta de escrita',
    help: 'Chave secreta do mesmo token do R2.',
    readers: ['executor'],
    write: true,
    envVar: 'R2_SECRET_KEY_WRITE',
  }),
  slot({
    service: 'klaviyo',
    field: 'api_key',
    label: 'Klaviyo — chave privada',
    help: 'Chave privada da conta do Klaviyo. Só rascunhos até o portão do dono.',
    readers: ['executor'],
    write: true,
    envVar: 'KLAVIYO_API_KEY_WRITE',
    testReader: 'executor',
  }),
  slot({
    service: 'anthropic',
    field: 'api_key',
    label: 'Claude (agentes) — chave da API',
    help: 'Chave da API que os agentes usam para pensar. Não escreve em conta nenhuma.',
    readers: ['agents'],
    write: false,
    envVar: 'ANTHROPIC_API_KEY',
    testReader: 'agents',
  }),
  slot({
    service: 'winninghunter',
    field: 'api_key',
    label: 'WinningHunter — chave de leitura',
    help: 'Chave da conta do WinningHunter. Só pesquisa; não escreve em lugar nenhum.',
    readers: ['agents'],
    write: false,
    envVar: 'WINNINGHUNTER_API_KEY',
    testReader: 'agents',
  }),
  // M11 (T-1116; ADR-051 ponto 2): os dois campos que faltavam para nada ficar no terminal.
  slot({
    service: 'ultravox',
    field: 'api_key',
    label: 'Ultravox (voz) — chave da API',
    help: 'Chave da conta da Ultravox (Settings → API Keys). Cria as conversas por voz; não escreve em loja nem em anúncio.',
    readers: ['api'],
    write: false,
    envVar: 'ULTRAVOX_API_KEY',
    testReader: 'api',
  }),
  // G-214: a voz do Jarvis se escolhe na tela (antes só a variável `ULTRAVOX_VOICE`, no terminal). Sem valor, vale a voz padrão da Ultravox.
  slot({
    service: 'ultravox',
    field: 'voice',
    label: 'Ultravox (voz) — a voz do Jarvis',
    help: 'O nome ou o ID da voz, como aparece em Voices no painel da Ultravox. Opcional: sem ele vale a voz padrão. Vale na próxima conversa.',
    readers: ['api'],
    write: false,
    envVar: 'ULTRAVOX_VOICE',
    secret: false,
    pattern: '^[A-Za-z0-9][A-Za-z0-9._/:-]{0,99}$',
    minLength: 1,
    example: 'Mark',
  }),
  slot({
    service: 'apify',
    field: 'token_read',
    label: 'Apify — token de leitura',
    help: 'Token da conta do Apify (Settings → API & Integrations). Os agentes só rodam os atores da lista permitida, com dados públicos.',
    readers: ['agents'],
    write: false,
    envVar: 'APIFY_TOKEN_READ',
    testReader: 'agents',
  }),
  // M11 (T-1118; ADR-053): o que o instalador escrevia no ambiente e o que só o terminal mudava. Configuração (`secret: false`) e os segredos
  // que a API usa para CONFERIR o que chega. Nenhum é de escrita (INV-001).
  slot({
    service: 'evolution',
    field: 'url',
    label: 'WhatsApp (Evolution) — endereço',
    help: 'O endereço https da sua Evolution API, sem caminho.',
    readers: ['executor'],
    write: false,
    envVar: 'EVOLUTION_URL',
    testReader: 'executor',
    secret: false,
    pattern: '^https://[a-z0-9.-]+(:[0-9]{2,5})?/?$',
    example: 'https://evolution.seudominio.com',
  }),
  slot({
    service: 'evolution',
    field: 'instance',
    label: 'WhatsApp (Evolution) — instância',
    help: 'O nome da instância pareada com o número do Alfred.',
    readers: ['executor'],
    write: false,
    envVar: 'EVOLUTION_INSTANCE',
    secret: false,
    pattern: '^[A-Za-z0-9._-]{1,64}$',
    minLength: 1,
    example: 'homefy',
  }),
  slot({
    service: 'evolution',
    field: 'owner_number',
    label: 'WhatsApp — o seu número',
    help: 'O seu WhatsApp pessoal, com + e o código do país. É o único que dá ordens e o único que recebe mensagens do Alfred.',
    readers: ['api', 'executor'],
    write: false,
    envVar: 'OPERATOR_WHATSAPP',
    secret: false,
    pattern: '^\\+[1-9][0-9]{7,14}$',
    minLength: 9,
    example: '+351912345678',
  }),
  slot({
    service: 'r2',
    field: 'endpoint',
    label: 'Armazenamento (R2) — conta',
    help: 'O ID da conta da Cloudflare (32 letras e números) ou o endereço S3 do R2 (R2 → Visão geral).',
    readers: ['api', 'executor'],
    write: false,
    envVar: 'R2_ENDPOINT',
    testReader: 'executor',
    secret: false,
    pattern:
      '^([a-f0-9]{32}|https://[a-f0-9]{32}(\\.(eu|fedramp))?\\.r2\\.cloudflarestorage\\.com/?)$',
    minLength: 32,
    example: '0123456789abcdef0123456789abcdef',
  }),
  slot({
    service: 'r2',
    field: 'bucket',
    label: 'Armazenamento (R2) — bucket',
    help: 'O nome do bucket dos vídeos e das imagens.',
    readers: ['api', 'executor'],
    write: false,
    envVar: 'R2_BUCKET',
    secret: false,
    pattern: '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$',
    minLength: 3,
    example: 'homefy-media',
  }),
  slot({
    service: 'r2',
    field: 'access_key_read',
    label: 'Armazenamento (R2) — chave de acesso de leitura',
    help: 'Um token do R2 SÓ de leitura no mesmo bucket (outro, não o de escrita). A tela usa para mostrar os vídeos.',
    readers: ['api'],
    write: false,
    envVar: 'R2_ACCESS_KEY_READ',
    testReader: 'api',
  }),
  slot({
    service: 'r2',
    field: 'secret_key_read',
    label: 'Armazenamento (R2) — chave secreta de leitura',
    help: 'A chave secreta do token de leitura do R2.',
    readers: ['api'],
    write: false,
    envVar: 'R2_SECRET_KEY_READ',
  }),
  slot({
    service: 'meta',
    field: 'ad_account_id',
    label: 'Meta Ads — conta de anúncios',
    help: 'O ID da conta, com act_ na frente (Gerenciador de Negócios → Contas de anúncios). Mais de uma: separe por vírgula.',
    readers: ['scheduler', 'executor'],
    write: false,
    envVar: 'META_AD_ACCOUNT_ID',
    testReader: 'scheduler',
    secret: false,
    pattern: '^act_[0-9]{5,20}(,act_[0-9]{5,20})*$',
    example: 'act_1234567890',
  }),
  // M13 (T-1302; ADR-056): o login Google do domínio do Jarvis. Quem lê é só a API (é ela que faz o fluxo OIDC); não é credencial de escrita de loja,
  // anúncio nem dinheiro (INV-001). O client id não é segredo (`secret: false`); o client secret nunca volta à tela (INV-008).
  slot({
    service: 'google_login',
    field: 'client_id',
    label: 'Login Google — ID do cliente',
    help: 'Google Cloud Console → APIs e serviços → Credenciais → ID do cliente OAuth (Aplicativo da Web). Termina em .apps.googleusercontent.com.',
    readers: ['api'],
    write: false,
    envVar: 'GOOGLE_LOGIN_CLIENT_ID',
    testReader: 'api',
    secret: false,
    pattern: '^[0-9]{6,}-[a-z0-9_]{6,}\\.apps\\.googleusercontent\\.com$',
    minLength: 30,
    example: '1234567890-abc123def456.apps.googleusercontent.com',
  }),
  slot({
    service: 'google_login',
    field: 'client_secret',
    label: 'Login Google — chave secreta do cliente',
    help: 'A chave secreta do mesmo ID do cliente (começa com GOCSPX-). Só a API a usa, para trocar o código do login pelo ID do Google; nunca vai à tela.',
    readers: ['api'],
    write: false,
    envVar: 'GOOGLE_LOGIN_CLIENT_SECRET',
    testReader: 'api',
    pattern: '^[A-Za-z0-9_-]{16,128}$',
    minLength: 16,
  }),
  // ADR-073 (M15): comentário com "I want" vira direct com o link do produto do post. A API só CONFERE o webhook (app secret e o token de
  // verificação da assinatura do endpoint); quem responde é o executor, com o token da PÁGINA (escrita, INV-001). ADR-074: o agendador LÊ os
  // posts publicados (pelo ClickUp ou por qualquer outro lugar) com um token SÓ de leitura, para o dono ligar post → produto na lista. Os IDs não
  // são segredo.
  slot({
    service: 'meta_social',
    field: 'page_id',
    label: 'Direct automático — ID da Página do Facebook',
    help: 'Página do Facebook → Sobre → Transparência da Página → ID da Página.',
    group: 'A Página e o Instagram',
    readers: ['scheduler', 'executor'],
    write: false,
    envVar: 'META_PAGE_ID',
    secret: false,
    pattern: '^[0-9]{5,32}$',
    minLength: 5,
    example: '104000000000001',
  }),
  slot({
    service: 'meta_social',
    field: 'ig_user_id',
    label: 'Direct automático — ID da conta do Instagram',
    help: 'O ID da conta profissional do Instagram ligada à Página (Meta Business Suite → Configurações → Contas do Instagram).',
    group: 'A Página e o Instagram',
    readers: ['scheduler', 'executor'],
    write: false,
    envVar: 'META_IG_USER_ID',
    secret: false,
    pattern: '^[0-9]{5,32}$',
    minLength: 5,
    example: '17841400000000001',
  }),
  slot({
    service: 'meta_social',
    field: 'app_secret',
    label: 'Direct automático — chave secreta do app',
    help: 'Meta for Developers → o app → Configurações → Básico → Chave secreta do aplicativo. Confere que cada comentário veio da Meta.',
    group: 'Webhook (receber comentários)',
    readers: ['api'],
    write: false,
    envVar: 'META_APP_SECRET',
    pattern: '^[a-f0-9]{32}$',
    minLength: 32,
  }),
  slot({
    service: 'meta_social',
    field: 'verify_token',
    label: 'Direct automático — token de verificação',
    help: 'Uma frase longa que você inventa e cola aqui E no campo "Verificar token" do webhook do app (Meta for Developers → Webhooks).',
    group: 'Webhook (receber comentários)',
    readers: ['api'],
    write: false,
    envVar: 'META_WEBHOOK_VERIFY_TOKEN',
    pattern: '^[A-Za-z0-9_-]{16,128}$',
    minLength: 16,
  }),
  slot({
    service: 'meta_social',
    field: 'page_token_read',
    label: 'Direct automático — token de LEITURA da Página',
    help: 'Token da Página SÓ com instagram_basic, pages_show_list e pages_read_engagement (sem permissão de mensagem). Lista os posts publicados no Jarvis.',
    group: 'Ler os posts (lista no Jarvis)',
    readers: ['scheduler'],
    write: false,
    envVar: 'META_PAGE_TOKEN_READ',
    minLength: 32,
    testReader: 'scheduler',
  }),
  slot({
    service: 'meta_social',
    field: 'page_token_write',
    label: 'Direct automático — token da Página',
    help: 'Token de acesso da Página (usuário do sistema do Gerenciador de Negócios), com instagram_manage_messages e pages_messaging. Só o executor o usa.',
    group: 'Responder (enviar o direct)',
    readers: ['executor'],
    write: true,
    envVar: 'META_PAGE_TOKEN_WRITE',
    minLength: 32,
    testReader: 'executor',
  }),
  slot({
    service: 'healthchecks',
    field: 'ping_url',
    label: 'Alerta de VPS fora do ar — endereço',
    help: 'O endereço de ping de um check do healthchecks.io. Se o sistema parar de dar sinal, o healthchecks.io avisa você.',
    readers: ['scheduler'],
    write: false,
    envVar: 'HEALTHCHECKS_PING_URL',
    pattern: '^https://[^\\s]+$',
  }),
] as const satisfies readonly CredentialSlotDefinition[];

/**
 * Os ÚNICOS campos que o `alfred-api` decifra (ADR-052, ampliada pela ADR-053): a chave da Ultravox (a voz), o que ele usa para CONFERIR o que
 * chega (client secret e domínio da Shopify, o número do dono) e a LEITURA do R2 (o proxy do vídeo). Nunca credencial de escrita (INV-001); o
 * banco repete a lista (`credential_api_reads_only_listed`, migração 0036).
 */
export const API_READABLE_SLOTS = [
  // `shopify.client_secret` também vai ao agendador e ao executor desde a ADR-058 (gera o token do app de leitura); a API segue só conferindo webhooks.
  'shopify.shop_domain',
  'shopify.client_secret',
  'evolution.owner_number',
  'r2.endpoint',
  'r2.bucket',
  'r2.access_key_read',
  'r2.secret_key_read',
  'ultravox.api_key',
  'ultravox.voice',
  // M13 (ADR-056): o login Google do domínio do Jarvis.
  'google_login.client_id',
  'google_login.client_secret',
  // M15 (ADR-073): conferir o webhook dos comentários (Instagram e Facebook). Nunca o token da Página.
  'meta_social.app_secret',
  'meta_social.verify_token',
] as const;

/**
 * O guia de cada serviço (texto para o dono: curto e escaneável). Shopify (ADR-058; Q-06): dois apps, os escopos exatos de cada um, onde está
 * cada valor e os dois modos de conectar. Os escopos repetem `REQUIRED_READ_SCOPES` e o `write_products` do conector (um teste confere).
 */
export const CREDENTIAL_SERVICE_GUIDES: Readonly<Record<string, CredentialServiceGuide>> = {
  shopify: {
    title: 'São DOIS apps na Shopify: leitura agora, escrita só mais tarde.',
    lines: [
      'App de leitura (agora) — escopos: read_products, read_inventory, read_orders, read_themes. Nenhum write_.',
      'App de escrita (só quando o Alfred for publicar páginas) — escopo: só write_products.',
      'Onde achar: Dev Dashboard → o app → Configurações: Client ID e Client secret.',
      'Endereço da loja: Shopify → Configurações → Domínios (termina em .myshopify.com).',
      'Em cada app, cole UM dos dois: Client ID + Client secret (app novo) OU o token fixo (app antigo).',
      'O app que você já tem com write_themes não serve: crie um só de leitura.',
    ],
  },
  // M15 (ADR-073): o comentário "I want" → direct com o link do produto do post.
  meta_social: {
    title: 'Comentou "I want" → recebe no direct o link do produto do post.',
    lines: [
      'Antes: Instagram Profissional ligado à Página do Facebook; app da Meta em modo Live.',
      'Permissões do app: instagram_manage_messages, instagram_manage_comments, pages_messaging, pages_read_engagement, pages_manage_metadata.',
      'Webhooks: "comments" (Instagram) e "feed" (Página) em https://alfred.homefyshop.online/webhooks/meta.',
      'Chave secreta do app: developers.facebook.com → o app → Configurações → Básico.',
      'Token de verificação: invente um (16+ letras e números) e cole o MESMO aqui e na tela de webhooks da Meta.',
      'Token de LEITURA: Gerenciador de Negócios → Usuários do sistema → gerar token só com instagram_basic, pages_show_list, pages_read_engagement.',
      'Token da Página (envio): outro token do mesmo usuário, com as permissões de mensagem.',
      'Depois: em Social, os posts publicados (pelo ClickUp ou não) aparecem sozinhos; escolha o produto de cada um.',
    ],
  },
};

export type CredentialSlot = (typeof CREDENTIAL_SLOTS)[number];
export type CredentialService = CredentialSlot['service'];

export const CREDENTIAL_SERVICES = [...new Set(CREDENTIAL_SLOTS.map((s) => s.service))] as [
  CredentialService,
  ...CredentialService[],
];

/** O campo de um serviço, ou `null` se não está no catálogo (a rota responde 404 sem dizer o que existe a quem não tem a passkey). */
export function findCredentialSlot(
  service: string,
  field: string,
): CredentialSlotDefinition | null {
  return CREDENTIAL_SLOTS.find((s) => s.service === service && s.field === field) ?? null;
}

/** O menor tamanho de um valor quando o campo não diz outro. */
export const DEFAULT_CREDENTIAL_MIN_LENGTH = 8;

/**
 * Confere o valor contra o formato do campo, ANTES de cifrar (ADR-053): a mesma regra na tela e na API. Devolve a frase para o dono, ou `null`
 * quando vale. A frase nunca repete o valor (INV-008).
 */
export function validateCredentialValue(
  slot: CredentialSlotDefinition,
  value: string,
): string | null {
  const trimmed = value.trim();
  const min = slot.minLength ?? DEFAULT_CREDENTIAL_MIN_LENGTH;
  if (trimmed.length < min) return `Precisa de pelo menos ${min} caracteres.`;
  if (trimmed !== value) return 'Tire os espaços do começo e do fim.';
  if (slot.pattern !== undefined && !new RegExp(slot.pattern).test(value)) {
    return slot.example === undefined
      ? 'O formato não confere.'
      : `O formato não confere (exemplo: ${slot.example}).`;
  }
  return null;
}

/** Os identificadores válidos de serviço e campo (minúsculas, dígitos e `_`). */
export const CredentialSlotParams = z.strictObject({
  service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
});

/** O estado de um campo na tela. NUNCA o valor (INV-008). */
export const CredentialState = z.strictObject({
  service: z.string(),
  field: z.string(),
  label: z.string(),
  help: z.string(),
  /** Credencial de escrita: a tela avisa que ela mexe numa conta de verdade. */
  write: z.boolean(),
  /** `setting`: configuração, não segredo (ADR-053). A tela usa um campo de texto e mostra o exemplo. */
  kind: z.enum(['secret', 'setting']),
  /** O formato aceito (a mesma regra da API), para a tela avisar antes de pedir a passkey. */
  pattern: z.string().max(200).nullable(),
  minLength: z.number().int().min(1),
  example: z.string().max(80).nullable(),
  readers: z.array(CredentialReader).min(1),
  connected: z.boolean(),
  /** `true` quando o campo tem "testar conexão" (só leitura, feito pelo processo dono). */
  testable: z.boolean(),
  /** `false` sem a chave pública de algum leitor no ambiente da API: a tela mostra o motivo e não deixa gravar (INV-011). */
  writable: z.boolean(),
  /** A versão vigente; `null` sem credencial (nunca conectada ou revogada). */
  version: z.number().int().min(1).nullable(),
  /** Os 4 últimos caracteres, para o dono reconhecer qual chave é; `null` sem credencial. */
  last4: z.string().max(4).nullable(),
  connectedAt: IsoDateTime.nullable(),
  /** Quando foi revogada, se a última ação foi uma revogação. */
  revokedAt: IsoDateTime.nullable(),
  /** O resultado do último teste de conexão (só leitura, feito pelo processo dono), sem o segredo. */
  lastTest: z
    .strictObject({ at: IsoDateTime, ok: z.boolean(), message: z.string().max(200) })
    .nullable(),
});
export type CredentialState = z.infer<typeof CredentialState>;

export const CredentialsResponse = z.strictObject({
  items: z.array(CredentialState),
  /** `false` quando a API não tem chave pública de leitor nenhum: o cofre inteiro está desligado e a tela diz o que falta. */
  vaultReady: z.boolean(),
});
export type CredentialsResponse = z.infer<typeof CredentialsResponse>;

/** O segredo entra aqui e em nenhum outro lugar. O tamanho mínimo e o formato são do campo (`validateCredentialValue`, ADR-053). */
export const CredentialSetRequest = z.strictObject({
  value: z.string().min(1).max(4096),
});
export type CredentialSetRequest = z.infer<typeof CredentialSetRequest>;

export const CredentialSetResponse = z.strictObject({
  service: z.string(),
  field: z.string(),
  version: z.number().int().min(1),
  last4: z.string().max(4),
  connectedAt: IsoDateTime,
  /** `true` quando já havia uma credencial vigente e esta a substituiu. */
  rotated: z.boolean(),
});
export type CredentialSetResponse = z.infer<typeof CredentialSetResponse>;

/** O pedido de teste entrou na fila do processo dono; o resultado chega em `lastTest` (e no evento `credential.tested`). */
export const CredentialTestResponse = z.strictObject({
  service: z.string(),
  field: z.string(),
  reader: CredentialReader,
  requestedAt: IsoDateTime,
});
export type CredentialTestResponse = z.infer<typeof CredentialTestResponse>;

export const CredentialRevokeResponse = z.strictObject({
  service: z.string(),
  field: z.string(),
  /** A versão que deixou de valer; `null` se não havia nenhuma. */
  revokedVersion: z.number().int().min(1).nullable(),
  revokedAt: IsoDateTime,
});
export type CredentialRevokeResponse = z.infer<typeof CredentialRevokeResponse>;
