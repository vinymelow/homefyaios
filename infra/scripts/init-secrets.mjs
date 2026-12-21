#!/usr/bin/env node
/**
 * Gera segredos ALEATÓRIOS. Dois perfis:
 *
 *  - `local` (padrão): desenvolvimento e testes, conectores falsos. Não sobrescreve nada (`--force` recria tudo).
 *  - `vps` (M11; ADR-051, ADR-053): a VPS do dono, gerado NA PRÓPRIA VPS pelo `infra/install.sh` (e pelo updater a cada versão nova, sem rede):
 *    produção, conectores reais e SÓ os segredos de instalação (senhas do banco, sessão, chaves do cofre, segredo do webhook da Evolution) e os
 *    endereços da própria instalação. Nenhuma credencial NEM configuração de plataforma (loja, WhatsApp, R2, Meta, healthchecks.io): o dono as
 *    conecta pela tela Conexões e cada processo recarrega sozinho. É IDEMPOTENTE: o que já existe fica (senhas, chaves do cofre, segredo de
 *    sessão), o que falta nasce, o que o instalador passa por opção é atualizado e o que o dono acrescentou à mão é preservado. Assim rodar de
 *    novo nunca troca uma senha nem derruba sessão.
 *
 * Homologação com sops/age continua possível (infra/secrets/README.md). Cria um arquivo .env por processo, cada um com SÓ o que aquele processo recebe
 * (IMPLEMENTATION.md §4.2): o api não vê a senha do administrador, o scheduler não vê a do api, e nenhum deles
 * recebe credencial de escrita de plataforma (INV-001). Nem o executor, aqui: local e testes rodam com conectores falsos, e a
 * loja, o WhatsApp, o provedor de vídeo e o armazenamento falsos têm as chaves deles dentro do código (ADR-037); as credenciais de
 * escrita de verdade só existem no `executor.env` cifrado com sops (infra/secrets/README.md), nunca neste gerador.
 *
 *   node infra/scripts/init-secrets.mjs                    # cria infra/secrets/*.env (não sobrescreve nada)
 *   node infra/scripts/init-secrets.mjs --dir /tmp/x       # em outra pasta
 *   node infra/scripts/init-secrets.mjs --force            # recria tudo (troca as senhas: apague o volume do banco)
 *   node init-secrets.mjs --profile vps --dir /opt/homefy/secrets --public-host alfred.exemplo.com --hq-host vps.tailnet.ts.net \
 *        [--tailscale-ip 100.x.y.z] [--acme-email e@x] [--homefy-dir /opt/homefy] [--image-repo ghcr.io/dono] [--group-id 999] \
 *        [--jarvis-host jarvis.exemplo.com | off]
 *
 * O Jarvis no domínio (M13; ADR-056): `--jarvis-host` é o endereço público do Jarvis atrás do login Google. Sem a opção vale o que já está no
 * `caddy.env` e, numa instalação ANTIGA que ainda não o tem, o padrão `jarvis.<domínio-pai do --public-host>` (assim a atualização pela tela acrescenta o
 * host novo sem reinstalar). `off` desliga o domínio (o Caddy fica com um nome local inerte e a API sem `JARVIS_PUBLIC_ORIGIN`).
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: join(import.meta.dirname, '..', 'secrets') },
    force: { type: 'boolean', default: false },
    profile: { type: 'string', default: 'local' },
    'public-host': { type: 'string' },
    'hq-host': { type: 'string' },
    'tailscale-ip': { type: 'string' },
    'acme-email': { type: 'string' },
    'homefy-dir': { type: 'string' },
    'image-repo': { type: 'string' },
    'group-id': { type: 'string' },
    'jarvis-host': { type: 'string' },
  },
});

const dir = resolve(values.dir);
mkdirSync(dir, { recursive: true });
if (values.profile !== 'local' && values.profile !== 'vps') {
  process.stderr.write('--profile deve ser local ou vps\n');
  process.exit(2);
}

/** base64url: só letras, números, "-" e "_", então cabe numa URL de conexão sem escape. */
const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');

const roles = ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw', 'updater_rw'];
const password = Object.fromEntries(roles.map((role) => [role, secret()]));
const adminPassword = secret();
const database = 'homefy';
const url = (user, pass) => `postgres://${user}:${pass}@postgres:5432/${database}`;

const common = [
  'NODE_ENV=production',
  'ALFRED_ENV=local',
  'CONNECTORS_MODE=fake',
  'LOG_LEVEL=info',
];

/** A Shopify falsa de rede (ADR-037; infra/compose.fake.yml): quem lê ou escreve na loja a encontra neste endereço. */
const FAKE_SHOPIFY_URL = 'http://fake-shopify:4010';
/** A Evolution falsa de rede (ADR-039): o executor (que envia) a encontra neste endereço, e o "celular do dono" responde por ela. */
const FAKE_EVOLUTION_URL = 'http://fake-evolution:4020';
/** A Ultravox falsa de rede (ADR-040): o api cria as chamadas nela, e ela chama as ferramentas de voz do api. */
const FAKE_ULTRAVOX_URL = 'http://fake-ultravox:4030';
/** O provedor de vídeo falso de rede (ADR-041, ponto 14): o executor (o X5) pede, consulta e baixa o vídeo por ele, com os protocolos da Kling e do Veo. */
const FAKE_VIDEO_URL = 'http://fake-video:4040';
/**
 * O R2 falso de rede (ADR-041, ponto 14): o executor guarda o vídeo nele e o api o lê (o proxy do vídeo), cada um com o seu par de chaves,
 * que são constantes do código da falsa. O bucket também é o padrão do código nos três (`homefy-videos-fake`): nenhum deles o declara aqui.
 */
const FAKE_R2_URL = 'http://fake-r2:4050';
/** O WinningHunter falso de rede (ADR-044 §4): o `alfred-agents` (o único com a credencial de leitura, G-158) busca produtos e anúncios por ele. */
const FAKE_WINNINGHUNTER_URL = 'http://fake-winninghunter:4060';
/**
 * A Meta falsa de rede (ADR-047 ponto 3): fala o MCP de verdade. O `alfred-scheduler` ingere por ela (token de LEITURA, constante do código da
 * falsa) e o `alfred-executor` cria rascunhos pausados (token de ESCRITA, também constante). Nenhum token de verdade nasce aqui (INV-008).
 */
const FAKE_META_URL = 'http://fake-meta:4070';
/** A conta de anúncios da Meta falsa (a conta de fábrica dela, em dólar). */
const FAKE_META_ACCOUNT = 'act_1000000000001';
/**
 * A Meta das DMs FALSA (M15; T-1611): o executor (o X6) envia por ela com o adaptador de verdade. O api confere o webhook de comentários com
 * o segredo do app (sorteado aqui; o teste assina com ele) e o token de verificação. A Página e a conta do Instagram são ids de mentira. O
 * token que ENVIA não nasce aqui: o dono o salva em Conexões (cofre, só o executor lê); sem ele, toda DM é pulada (`credential_missing`).
 */
const FAKE_META_SOCIAL_URL = 'http://fake-meta-social:4090';
const FAKE_META_SOCIAL_PAGE_ID = '100000000000001';
const FAKE_META_SOCIAL_IG_USER_ID = '17841400000000001';
/** O segredo do app e o token de verificação: só letras e números (a forma que o api aceita). */
const alnum = (bytes) => randomBytes(bytes).toString('hex');
const metaSocialAppSecret = alnum(24);
const metaSocialVerifyToken = alnum(16);
/**
 * O client secret com que o api confere a assinatura dos webhooks da Shopify. A loja falsa assina com ESTE mesmo valor o
 * webhook que entrega depois de uma escrita, como a Shopify faz: por isso ele entra no api.env e no fake-shopify.env.
 */
const shopifyClientSecret = secret(32);
/**
 * O segredo com que o api confere o webhook do WhatsApp (o cabeçalho `X-Evolution-Secret`). A Evolution falsa entrega o que o
 * "celular do dono" manda com ESTE mesmo valor, como a de verdade faz com o que o dono configura no webhook da instância.
 */
const evolutionWebhookSecret = secret(32);

/**
 * O cofre de credenciais do Painel (M7; ADR-045): um par de chaves X25519 por processo que decifra. A PÚBLICA vai no api.env (só cifra); a
 * PRIVADA vai só no .env do próprio processo (INV-001). Mesmo formato de `infra/scripts/vault-keygen.mjs` e de `apps/alfred/src/security/vault.ts`.
 * Em local e testes o vigia do cofre só AVISA quando algo muda (`VAULT_ON_CHANGE=log`): encerrar o processo é do supervisor de produção.
 */
const vaultPair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: publicKey
      .export({ format: 'der', type: 'spki' })
      .subarray(-32)
      .toString('base64url'),
    privateKey: privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .subarray(-32)
      .toString('base64url'),
  };
};
const vault = {
  executor: vaultPair(),
  agents: vaultPair(),
  scheduler: vaultPair(),
  // M11 (ADR-052): a API abre só a chave da Ultravox; o par dela fica todo no api.env (ela cifra e decifra só o que é dela).
  api: vaultPair(),
};

/** nome do arquivo → linhas. Cada processo recebe só o que usa. */
const files = {
  'postgres.env': [
    'POSTGRES_USER=postgres',
    `POSTGRES_PASSWORD=${adminPassword}`,
    `POSTGRES_DB=${database}`,
  ],
  'migrate.env': [
    ...common.filter((line) => !line.startsWith('CONNECTORS_MODE')),
    `MIGRATE_DATABASE_URL=${url('postgres', adminPassword)}`,
    ...roles.map((role) => `DB_PASSWORD_${role.toUpperCase()}=${password[role]}`),
  ],
  'api.env': [
    ...common,
    'HOST=0.0.0.0',
    'PORT=3001',
    `DATABASE_URL=${url('api_rw', password.api_rw)}`,
    'ALFRED_PUBLIC_URL=http://localhost:3001',
    'JARVIS_ORIGIN=http://localhost:3000',
    'WEBAUTHN_RP_ID=localhost',
    `SESSION_SECRET=${secret(48)}`,
    // Assina os webhooks da Shopify FALSA nos testes (a loja real tem o dela, cifrado com sops).
    `SHOPIFY_CLIENT_SECRET=${shopifyClientSecret}`,
    // O WhatsApp e a voz FALSOS (M4): o api só RECEBE do WhatsApp (o segredo do webhook) e cria as chamadas de voz na Ultravox falsa.
    // O número do dono é o da Evolution falsa (o padrão de desenvolvimento) e não há chave da Ultravox: nada de verdade aqui.
    `EVOLUTION_WEBHOOK_SECRET=${evolutionWebhookSecret}`,
    `ULTRAVOX_FAKE_URL=${FAKE_ULTRAVOX_URL}`,
    // O vídeo (M5): o api só LÊ o arquivo, pelo proxy `GET /api/creatives/:id/media`, no R2 falso. Sem chave de verdade aqui.
    `R2_ENDPOINT=${FAKE_R2_URL}`,
    // As DMs (M15): conferir o webhook de comentários da Meta falsa. Nenhum token de envio aqui (INV-001).
    `META_SOCIAL_APP_SECRET=${metaSocialAppSecret}`,
    `META_SOCIAL_VERIFY_TOKEN=${metaSocialVerifyToken}`,
    `META_SOCIAL_PAGE_ID=${FAKE_META_SOCIAL_PAGE_ID}`,
    `META_SOCIAL_IG_USER_ID=${FAKE_META_SOCIAL_IG_USER_ID}`,
    // O cofre (M7): só as chaves PÚBLICAS, para cifrar o que o dono digita na tela Conexões. A API não consegue decifrar.
    `VAULT_PUBLIC_KEY_EXECUTOR=${vault.executor.publicKey}`,
    `VAULT_PUBLIC_KEY_AGENTS=${vault.agents.publicKey}`,
    `VAULT_PUBLIC_KEY_SCHEDULER=${vault.scheduler.publicKey}`,
    `VAULT_PUBLIC_KEY_API=${vault.api.publicKey}`,
    `VAULT_PRIVATE_KEY_API=${vault.api.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  'scheduler.env': [
    ...common,
    `DATABASE_URL=${url('scheduler_rw', password.scheduler_rw)}`,
    `SHOPIFY_FAKE_URL=${FAKE_SHOPIFY_URL}`,
    // Os ativos da página (M5b): o provedor de imagem FALSO, de processo; o motor só planeja imagem com ele e com os tetos do dono.
    'IMAGE_PROVIDER=fake',
    // Os anúncios (M6): a ingestão lê a Meta FALSA com o token de leitura dela. Nenhum token de verdade aqui.
    `META_MCP_FAKE_URL=${FAKE_META_URL}`,
    `META_AD_ACCOUNT_ID=${FAKE_META_ACCOUNT}`,
    // O cofre (M7): a chave PRIVADA só deste processo (abre o que é do agendador) e o vigia que só avisa quando o cofre muda.
    `VAULT_PRIVATE_KEY_SCHEDULER=${vault.scheduler.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  // O alfred-agents (M2) conecta como agents_rw. Local e nos testes roda em modo falso: não há chave da Anthropic aqui.
  // A descoberta (M5a) busca no WinningHunter FALSO, só de leitura: nenhuma chave de verdade nasce aqui.
  'agents.env': [
    ...common,
    `DATABASE_URL=${url('agents_rw', password.agents_rw)}`,
    `WINNINGHUNTER_FAKE_URL=${FAKE_WINNINGHUNTER_URL}`,
    // O cofre (M7): a chave PRIVADA só deste processo (abre o que é dos agentes) e o vigia que só avisa quando o cofre muda.
    `VAULT_PRIVATE_KEY_AGENTS=${vault.agents.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  // O executor (M3) conecta como executor_rw e escreve na loja FALSA, no WhatsApp FALSO e no vídeo FALSO: nenhuma variável de escrita nasce aqui
  // (INV-001). A Kling é o provedor padrão (`default_provider` em knowledge/ops/creatives.yaml); com ele o X5 só gera depois de o dono
  // confirmar a licença (P3), e o e2e faz isso numa cópia dos recursos (infra/compose.e2e.yml).
  'executor.env': [
    ...common,
    `DATABASE_URL=${url('executor_rw', password.executor_rw)}`,
    `SHOPIFY_FAKE_URL=${FAKE_SHOPIFY_URL}`,
    `EVOLUTION_FAKE_URL=${FAKE_EVOLUTION_URL}`,
    // A Dreamina (M11, ADR-050) junto da Kling: a CLI FALSA (a de verdade gastaria créditos, INV-013), com a sessão no volume privado.
    'VIDEO_PROVIDER=kling,dreamina',
    `VIDEO_FAKE_URL=${FAKE_VIDEO_URL}`,
    'DREAMINA_CLI=/app/dist/main.fake-dreamina.js',
    'DREAMINA_HOME=/var/lib/dreamina',
    'DREAMINA_FAKE_CREDITS=100000',
    `R2_ENDPOINT=${FAKE_R2_URL}`,
    // A imagem da página (M5b): o provedor FALSO de processo, no mesmo `fake-r2` do vídeo.
    'IMAGE_PROVIDER=fake',
    // Os anúncios (M6): o X2 cria rascunhos PAUSADOS na Meta FALSA. Nenhuma variável de escrita de verdade nasce aqui (INV-001).
    `META_MCP_FAKE_URL=${FAKE_META_URL}`,
    `META_AD_ACCOUNT_ID=${FAKE_META_ACCOUNT}`,
    // As DMs (M15): o X6 envia pela Meta falsa de rede; o token da Página vem do cofre (Conexões), nunca daqui.
    `META_SOCIAL_FAKE_URL=${FAKE_META_SOCIAL_URL}`,
    `META_SOCIAL_PAGE_ID=${FAKE_META_SOCIAL_PAGE_ID}`,
    // G-243: com a conta do Instagram, o X6 acha o id do Reel colado só pelo link (lista as mídias da conta na Meta falsa).
    `META_SOCIAL_IG_USER_ID=${FAKE_META_SOCIAL_IG_USER_ID}`,
    // O cofre (M7): a chave PRIVADA só deste processo. Abre as credenciais de ESCRITA que o dono conectar, por isso é tratada como uma
    // delas (INV-001); o vigia só avisa quando o cofre muda.
    `VAULT_PRIVATE_KEY_EXECUTOR=${vault.executor.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  // A loja falsa (infra/compose.fake.yml): escuta na rede do Compose e entrega os webhooks ao alfred-api, assinados.
  'fake-shopify.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4010',
    'FAKE_SHOPIFY_WEBHOOK_URL=http://alfred-api:3001',
    `FAKE_SHOPIFY_WEBHOOK_SECRET=${shopifyClientSecret}`,
  ],
  // A Evolution falsa (infra/compose.fake.yml): escuta na rede do Compose e entrega o que o "celular do dono" manda ao alfred-api, com o segredo.
  'fake-evolution.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4020',
    'FAKE_EVOLUTION_WEBHOOK_URL=http://alfred-api:3001',
    `FAKE_EVOLUTION_WEBHOOK_SECRET=${evolutionWebhookSecret}`,
  ],
  // A Ultravox falsa (infra/compose.fake.yml): faz o papel do modelo e chama as ferramentas de voz no alfred-api, pela rede do Compose.
  'fake-ultravox.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4030',
    'FAKE_ULTRAVOX_TOOLS_URL=http://alfred-api:3001',
  ],
  // O provedor de vídeo falso (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem com o api.
  'fake-video.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4040',
  ],
  // O R2 falso (infra/compose.fake.yml): escuta na rede do Compose; as chaves de escrita e de leitura que confere são constantes do código dele.
  'fake-r2.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4050',
  ],
  // O WinningHunter falso (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem guarda chave de verdade.
  'fake-winninghunter.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4060',
  ],
  // A Meta falsa (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem guarda token de verdade.
  'fake-meta.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4070',
  ],
  // A Meta das DMs falsa (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem guarda token.
  'fake-meta-social.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4090',
  ],
  'jarvis.env': ['ALFRED_INTERNAL_URL=http://alfred-api:3001'],
  // O atualizador (M11; ADR-051) FALSO: local e testes não têm o socket do Docker; ele só grava a saúde da máquina e anda com o pedido.
  'updater.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'LOG_LEVEL=info',
    `DATABASE_URL=${url('updater_rw', password.updater_rw)}`,
    'UPDATER_MODE=fake',
    'FAKE_UPDATER_CURRENT=local',
  ],
};

if (values.profile === 'vps') {
  writeVps();
  process.exit(process.exitCode ?? 0);
}

const created = [];
const kept = [];
for (const [name, lines] of Object.entries(files)) {
  const path = join(dir, name);
  if (existsSync(path) && !values.force) {
    kept.push(name);
    continue;
  }
  // 0600: segredo só do dono do arquivo.
  writeFileSync(path, `${lines.join('\n')}\n`, { mode: 0o600 });
  created.push(name);
}

// Nunca imprime valores.
if (created.length > 0) process.stdout.write(`Criados em ${dir}: ${created.join(', ')}\n`);
if (kept.length > 0) {
  process.stdout.write(
    `Mantidos (já existiam): ${kept.join(', ')}. Use --force para recriar todos de uma vez.\n`,
  );
}
if (kept.length > 0 && created.length > 0) {
  process.stderr.write(
    'ATENÇÃO: arquivos novos e antigos misturados têm senhas que não combinam entre si. Apague a pasta ou use --force.\n',
  );
  process.exitCode = 1;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Perfil `vps` (M11; ADR-051): produção na VPS do dono, gerado na própria máquina e idempotente.

/** O que já existe em cada arquivo (chave → valor), para manter senhas e chaves entre execuções. */
function readExisting() {
  const out = {};
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.env'))) {
    const map = new Map();
    for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
      const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (m) map.set(m[1], m[2]);
    }
    out[name] = map;
  }
  return out;
}

/** A chave pública X25519 (base64url, 32 bytes) de uma privada no mesmo formato. */
function publicOf(privateKey) {
  return createPublicKey(
    createPrivateKey({
      key: Buffer.concat([
        Buffer.from('302e020100300506032b656e04220420', 'hex'),
        Buffer.from(privateKey, 'base64url'),
      ]),
      format: 'der',
      type: 'pkcs8',
    }),
  )
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('base64url');
}

function writeVps() {
  const old = readExisting();
  const get = (file, key) => old[file]?.get(key);
  const opt = (name) => {
    const v = values[name]?.trim();
    return v ? v : undefined;
  };
  const problems = [];
  const need = (name, file, key, check) => {
    const value = opt(name) ?? get(file, key);
    if (value === undefined) problems.push(`--${name} é obrigatória na primeira instalação`);
    else if (check && !check.test(value)) problems.push(`--${name} inválida`);
    return value ?? '';
  };
  const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
  const publicHost = need('public-host', 'caddy.env', 'PUBLIC_HOST', HOST);
  const hqHost = need('hq-host', 'caddy.env', 'INTERNAL_HOST', HOST);
  const tailscaleIp = opt('tailscale-ip') ?? get('caddy.env', 'TAILSCALE_IP') ?? '';
  const acme = opt('acme-email') ?? get('caddy.env', 'ACME_EMAIL') ?? '';
  // O Jarvis no domínio (M13; ADR-056). O nome inerte é o valor de reserva do Caddyfile: o site existe, sem certificado de ninguém, e a API não o conhece.
  const INERT_JARVIS_HOST = 'jarvis.localhost';
  const defaultJarvisHost = (host) => {
    const labels = host.split('.');
    return labels.length >= 3 ? `jarvis.${labels.slice(1).join('.')}` : `jarvis.${host}`;
  };
  const requestedJarvis = opt('jarvis-host');
  const jarvisHost =
    requestedJarvis === 'off'
      ? INERT_JARVIS_HOST
      : (requestedJarvis ??
        get('caddy.env', 'JARVIS_PUBLIC_HOST') ??
        defaultJarvisHost(publicHost));
  if (!HOST.test(jarvisHost)) problems.push('--jarvis-host inválido (um domínio, ou "off")');
  else if (jarvisHost === publicHost || jarvisHost === hqHost)
    problems.push('--jarvis-host precisa ser diferente do --public-host e do --hq-host');
  const jarvisOn = jarvisHost !== INERT_JARVIS_HOST;
  const homefyDir = opt('homefy-dir') ?? get('updater.env', 'HOMEFY_DIR') ?? '/opt/homefy';
  const imageRepo = opt('image-repo') ?? get('updater.env', 'UPDATER_IMAGE_REPO') ?? '';
  if (imageRepo !== '' && !/^ghcr\.io\/[a-z0-9][a-z0-9-]{0,38}$/.test(imageRepo))
    problems.push('--image-repo deve ser ghcr.io/<dono>');
  if (problems.length > 0) {
    process.stderr.write(`init-secrets (vps): ${problems.join('; ')}\n`);
    process.exit(2);
  }

  // Segredos: o que existe fica; o que falta nasce.
  const fromUrl = (file, key) => {
    const raw = get(file, key);
    if (raw === undefined) return undefined;
    try {
      return decodeURIComponent(new URL(raw).password) || undefined;
    } catch {
      return undefined;
    }
  };
  const admin =
    get('postgres.env', 'POSTGRES_PASSWORD') ??
    fromUrl('migrate.env', 'MIGRATE_DATABASE_URL') ??
    secret();
  const pw = Object.fromEntries(
    roles.map((role) => [
      role,
      get('migrate.env', `DB_PASSWORD_${role.toUpperCase()}`) ?? secret(),
    ]),
  );
  const pair = (reader, file) => {
    const privateKey = get(file, `VAULT_PRIVATE_KEY_${reader.toUpperCase()}`);
    if (privateKey !== undefined && /^[A-Za-z0-9_-]{43}$/.test(privateKey))
      return { privateKey, publicKey: publicOf(privateKey) };
    return vaultPair();
  };
  const keys = {
    executor: pair('executor', 'executor.env'),
    agents: pair('agents', 'agents.env'),
    scheduler: pair('scheduler', 'scheduler.env'),
    api: pair('api', 'api.env'),
  };
  const session = get('api.env', 'SESSION_SECRET') ?? secret(48);
  // O segredo do cabeçalho do webhook da Evolution é de INSTALAÇÃO (ADR-053 ponto 5): a API confere, o executor o registra na instância.
  const evolutionSecret = get('api.env', 'EVOLUTION_WEBHOOK_SECRET') ?? secret(32);

  const prodUrl = (role) => `postgres://${role}:${pw[role]}@postgres:5432/${database}`;
  const prod = [
    'NODE_ENV=production',
    'ALFRED_ENV=production',
    'CONNECTORS_MODE=real',
    'LOG_LEVEL=info',
  ];
  // A plataforma (loja, WhatsApp, R2, Meta, healthchecks.io) NÃO entra aqui: vem de Conexões (ADR-053). O valor provisório do client secret que
  // o instalador antigo gravava (`pendente-…`) sai; o resto que já existia fica como reserva (o cofre vence).
  const DROP = new Map([
    ['api.env', (k, v) => k === 'SHOPIFY_CLIENT_SECRET' && v.startsWith('pendente-')],
  ]);
  // Com o domínio desligado (`--jarvis-host off`) a origem antiga sai do api.env em vez de sobreviver como "linha acrescentada à mão".
  if (!jarvisOn) {
    const keep = DROP.get('api.env');
    DROP.set('api.env', (k, v) => keep(k, v) || k === 'JARVIS_PUBLIC_ORIGIN');
  }
  const managed = {
    'postgres.env': [
      'POSTGRES_USER=postgres',
      `POSTGRES_PASSWORD=${admin}`,
      `POSTGRES_DB=${database}`,
    ],
    'migrate.env': [
      'NODE_ENV=production',
      'ALFRED_ENV=production',
      'LOG_LEVEL=info',
      `MIGRATE_DATABASE_URL=postgres://postgres:${admin}@postgres:5432/${database}`,
      ...roles.map((role) => `DB_PASSWORD_${role.toUpperCase()}=${pw[role]}`),
    ],
    'api.env': [
      ...prod,
      'HOST=0.0.0.0',
      'PORT=3001',
      `DATABASE_URL=${prodUrl('api_rw')}`,
      `ALFRED_PUBLIC_URL=https://${publicHost}`,
      `JARVIS_ORIGIN=https://${hqHost}`,
      `WEBAUTHN_RP_ID=${hqHost}`,
      // O Jarvis no domínio, atrás do login Google (M13; ADR-056): a segunda origem da passkey. O client id e o client secret do Google vêm de Conexões.
      ...(jarvisOn ? [`JARVIS_PUBLIC_ORIGIN=https://${jarvisHost}`] : []),
      `SESSION_SECRET=${session}`,
      `EVOLUTION_WEBHOOK_SECRET=${evolutionSecret}`,
      `VAULT_PUBLIC_KEY_EXECUTOR=${keys.executor.publicKey}`,
      `VAULT_PUBLIC_KEY_AGENTS=${keys.agents.publicKey}`,
      `VAULT_PUBLIC_KEY_SCHEDULER=${keys.scheduler.publicKey}`,
      `VAULT_PUBLIC_KEY_API=${keys.api.publicKey}`,
      `VAULT_PRIVATE_KEY_API=${keys.api.privateKey}`,
      'VAULT_ON_CHANGE=reload',
    ],
    'scheduler.env': [
      ...prod,
      `DATABASE_URL=${prodUrl('scheduler_rw')}`,
      `VAULT_PRIVATE_KEY_SCHEDULER=${keys.scheduler.privateKey}`,
      'VAULT_ON_CHANGE=reload',
    ],
    'agents.env': [
      ...prod,
      `DATABASE_URL=${prodUrl('agents_rw')}`,
      `VAULT_PRIVATE_KEY_AGENTS=${keys.agents.privateKey}`,
      'VAULT_ON_CHANGE=reload',
    ],
    'executor.env': [
      ...prod,
      `DATABASE_URL=${prodUrl('executor_rw')}`,
      // O endereço público e o segredo do webhook: para o executor registrar o webhook na instância da Evolution (ADR-053 ponto 5).
      `ALFRED_PUBLIC_URL=https://${publicHost}`,
      `EVOLUTION_WEBHOOK_SECRET=${evolutionSecret}`,
      'DREAMINA_CLI=/usr/local/bin/dreamina-canvas',
      'DREAMINA_HOME=/var/lib/dreamina',
      `VAULT_PRIVATE_KEY_EXECUTOR=${keys.executor.privateKey}`,
      'VAULT_ON_CHANGE=reload',
    ],
    'jarvis.env': ['ALFRED_INTERNAL_URL=http://alfred-api:3001'],
    'caddy.env': [
      `PUBLIC_HOST=${publicHost}`,
      `INTERNAL_HOST=${hqHost}`,
      `JARVIS_PUBLIC_HOST=${jarvisHost}`,
      `TAILSCALE_IP=${tailscaleIp}`,
      `ACME_EMAIL=${acme}`,
    ],
    'updater.env': [
      'NODE_ENV=production',
      'ALFRED_ENV=production',
      'LOG_LEVEL=info',
      `DATABASE_URL=${prodUrl('updater_rw')}`,
      'UPDATER_MODE=docker',
      `HOMEFY_DIR=${homefyDir}`,
      ...(imageRepo === '' ? [] : [`UPDATER_IMAGE_REPO=${imageRepo}`]),
    ],
  };

  const explicitGroup = values['group-id'] === undefined ? undefined : Number(values['group-id']);
  if (explicitGroup !== undefined && !Number.isInteger(explicitGroup)) {
    process.stderr.write('--group-id deve ser um número\n');
    process.exit(2);
  }
  // Sem `--group-id` (o `alfred-updater` e o `update.sh` antigo não o passam) vale o grupo da PASTA de segredos, que o instalador pôs no do Docker
  // (setgid, 2750). Sem isto os `*.env` voltavam a 0600 sem o grupo e o Compose do próprio updater (que roda com o grupo do Docker) deixava de os ler
  // na atualização seguinte (G-194, ponto 11). Uma pasta do próprio usuário (testes, desenvolvimento) não tem grupo especial: segue 0600.
  const dirGroup = statSync(dir).gid;
  const group =
    explicitGroup ?? (dirGroup !== 0 && dirGroup !== process.getgid?.() ? dirGroup : undefined);
  const written = [];
  for (const [name, lines] of Object.entries(managed)) {
    const ours = new Map(
      lines.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    // O que o dono (ou o agente de código) acrescentou à mão fica, no fim do arquivo.
    const drop = DROP.get(name) ?? (() => false);
    const extra = [...(old[name] ?? new Map())]
      .filter(([k, v]) => !ours.has(k) && !drop(k, v))
      .map(([k, v]) => `${k}=${v}`);
    const text = `${[...lines, ...extra].join('\n')}\n`;
    const path = join(dir, name);
    const before = existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (before !== text) {
      writeFileSync(path, text, { mode: 0o600 });
      written.push(name);
    }
    // 0640 com o grupo do Docker: o Compose do updater (que roda com esse grupo) lê os arquivos; ninguém mais (INV-008).
    if (group !== undefined) {
      chownSync(path, 0, group);
      chmodSync(path, 0o640);
    } else chmodSync(path, 0o600);
  }
  process.stdout.write(
    written.length === 0
      ? `Segredos da VPS em ${dir}: nada mudou.\n`
      : `Segredos da VPS em ${dir}: ${written.join(', ')} (nenhum valor impresso).\n`,
  );
}
