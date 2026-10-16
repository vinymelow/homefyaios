#!/usr/bin/env node
/**
 * Gera segredos ALEATÓRIOS para o ambiente LOCAL e de testes (nunca para staging ou produção, que usam sops/age:
 * veja infra/secrets/README.md). Cria um arquivo .env por processo, cada um com SÓ o que aquele processo recebe
 * (IMPLEMENTATION.md §4.2): o api não vê a senha do administrador, o scheduler não vê a do api, e nenhum deles
 * recebe credencial de escrita de plataforma (INV-001). Nem o executor, aqui: local e testes rodam com conectores falsos, e a
 * loja falsa tem o token de escrita dela dentro do código (ADR-037); o token de escrita da loja REAL só existe no
 * `executor.env` cifrado com sops (infra/secrets/README.md), nunca neste gerador.
 *
 *   node infra/scripts/init-secrets.mjs                    # cria infra/secrets/*.env (não sobrescreve nada)
 *   node infra/scripts/init-secrets.mjs --dir /tmp/x       # em outra pasta
 *   node infra/scripts/init-secrets.mjs --force            # recria tudo (troca as senhas: apague o volume do banco)
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: join(import.meta.dirname, '..', 'secrets') },
    force: { type: 'boolean', default: false },
  },
});

const dir = resolve(values.dir);
mkdirSync(dir, { recursive: true });

/** base64url: só letras, números, "-" e "_", então cabe numa URL de conexão sem escape. */
const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');

const roles = ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'];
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
  ],
  'scheduler.env': [
    ...common,
    `DATABASE_URL=${url('scheduler_rw', password.scheduler_rw)}`,
    `SHOPIFY_FAKE_URL=${FAKE_SHOPIFY_URL}`,
  ],
  // O alfred-agents (M2) conecta como agents_rw. Local e nos testes roda em modo falso: não há chave da Anthropic aqui.
  'agents.env': [...common, `DATABASE_URL=${url('agents_rw', password.agents_rw)}`],
  // O executor (M3) conecta como executor_rw e escreve na loja FALSA e no WhatsApp FALSO: nenhuma variável de escrita nasce aqui (INV-001).
  'executor.env': [
    ...common,
    `DATABASE_URL=${url('executor_rw', password.executor_rw)}`,
    `SHOPIFY_FAKE_URL=${FAKE_SHOPIFY_URL}`,
    `EVOLUTION_FAKE_URL=${FAKE_EVOLUTION_URL}`,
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
  'jarvis.env': ['ALFRED_INTERNAL_URL=http://alfred-api:3001'],
};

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
