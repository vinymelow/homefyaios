/**
 * As barreiras de importação do `eslint.config.js` são regras do registro de invariantes (ADR-025). Uma refatoração
 * da configuração poderia derrubá-las sem ninguém notar; este teste lint-a código PROIBIDO e exige que o ESLint
 * reclame, citando a regra:
 *   INV-001  quem lê conteúdo não confiável nunca importa executores (únicos com credencial de escrita), e só o executor
 *            importa o conector de escrita da Shopify;
 *   INV-012  nenhum banco falso ou em memória;
 *   INV-014  todo worker nasce de defineWorker();
 *   INV-023  os pacotes que o navegador importa não usam módulos do Node.
 * Mais o isolamento do Jarvis e a pureza dos pacotes de núcleo.
 */
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// Os arquivos de teste são virtuais (não existem em disco): desliga só a checagem que precisa de tipos.
const eslint = new ESLint({
  cwd: ROOT,
  overrideConfig: [
    {
      files: ['**/*.ts', '**/*.tsx'],
      languageOptions: { parserOptions: { projectService: false } },
      rules: {
        '@typescript-eslint/no-floating-promises': 'off',
        '@typescript-eslint/no-misused-promises': 'off',
        '@typescript-eslint/await-thenable': 'off',
      },
    },
  ],
});

async function messagesFor(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${ROOT}/${filePath}` });
  return (result?.messages ?? []).map((m) => m.message);
}

const expectBlocked = async (filePath: string, code: string, rule: string): Promise<void> => {
  const messages = await messagesFor(filePath, code);
  expect(
    messages.some((m) => m.includes(rule)),
    `${filePath}: esperava ${rule}, veio ${JSON.stringify(messages)}`,
  ).toBe(true);
};
const expectClean = async (filePath: string, code: string): Promise<void> => {
  expect(await messagesFor(filePath, code)).toEqual([]);
};

describe('INV-001 · quem lê conteúdo não confiável não importa executores', () => {
  it.each([
    [
      'apps/alfred/src/agents/runtime.ts',
      "import { run } from '../executors/x1-shopify';\nexport const a = run;\n",
    ],
    [
      'apps/alfred/src/engines/margin.ts',
      "import { run } from '../executors';\nexport const a = run;\n",
    ],
    [
      'apps/alfred/src/policy/adapter.ts',
      "import { x } from '../main.executor';\nexport const a = x;\n",
    ],
    [
      'apps/alfred/src/orchestrator/engine.ts',
      "import { run } from '../executors/base';\nexport const a = run;\n",
    ],
    [
      'apps/alfred/src/jobs/reconcile.ts',
      "import { run } from '../executors/x4-orders';\nexport const a = run;\n",
    ],
    [
      'apps/alfred/src/channels/whatsapp.ts',
      "import { run } from '../executors/x3-messaging';\nexport const a = run;\n",
    ],
  ])('%s é barrado', async (file, code) => {
    await expectBlocked(file, code, 'INV-001');
  });

  it('o executor e a API podem importar executores', async () => {
    await expectClean(
      'apps/alfred/src/main.executor.ts',
      "import { run } from './executors/base';\nexport const a = run;\n",
    );
  });
});

describe('INV-001 · só o executor importa o conector de escrita da Shopify', () => {
  it.each([
    'apps/alfred/src/agents/runtime.ts',
    'apps/alfred/src/engines/margin.ts',
    'apps/alfred/src/policy/engine.ts',
    'apps/alfred/src/orchestrator/engine.ts',
    'apps/alfred/src/jobs/catalog/sync.ts',
    'apps/alfred/src/http/routes/products.ts',
    'apps/alfred/src/lib/queue.ts',
    'apps/alfred/src/main.api.ts',
    'apps/alfred/src/main.scheduler.ts',
    'apps/alfred/src/main.agents.ts',
  ])('%s é barrado', async (file) => {
    await expectBlocked(
      file,
      "import { createShopifyWriter } from '../connectors/shopify/writer';\nexport const a = createShopifyWriter;\n",
      'INV-001',
    );
    await expectBlocked(
      file,
      "import { createShopifyWriterFor } from './connectors/shopify/writer-factory';\nexport const a = createShopifyWriterFor;\n",
      'INV-001',
    );
  });

  it('o executor, os conectores e os testes podem importá-lo', async () => {
    const code =
      "import { createShopifyWriter } from '../connectors/shopify/writer';\nexport const a = createShopifyWriter;\n";
    await expectClean('apps/alfred/src/executors/x1-shopify.ts', code);
    await expectClean('apps/alfred/src/main.executor.ts', code);
    await expectClean('apps/alfred/src/connectors/shopify/fake/index.ts', code);
    await expectClean('apps/alfred/test/connectors/shopify.writer.test.ts', code);
  });
});

describe('INV-001 · só o executor importa os escritores de vídeo e de mídia (M5)', () => {
  const importers = [
    'apps/alfred/src/agents/runtime.ts',
    'apps/alfred/src/engines/margin.ts',
    'apps/alfred/src/policy/engine.ts',
    'apps/alfred/src/orchestrator/engine.ts',
    'apps/alfred/src/creatives/checks.ts',
    'apps/alfred/src/jobs/catalog/sync.ts',
    'apps/alfred/src/http/routes/creatives.ts',
    'apps/alfred/src/main.api.ts',
    'apps/alfred/src/main.scheduler.ts',
    'apps/alfred/src/main.agents.ts',
  ];
  const writers = [
    "import { KlingProvider } from '../connectors/video/kling/writer';\nexport const a = KlingProvider;\n",
    "import { VeoProvider } from '../connectors/video/veo/writer';\nexport const a = VeoProvider;\n",
    "import { createExecutorVideo } from '../connectors/video/writer-access';\nexport const a = createExecutorVideo;\n",
    "import { createMediaWriter } from '../connectors/storage/writer';\nexport const a = createMediaWriter;\n",
    "import { createExecutorMedia } from '../connectors/storage/writer-access';\nexport const a = createExecutorMedia;\n",
    "import { MetaMcpWriter } from '../connectors/meta/writer';\nexport const a = MetaMcpWriter;\n",
    "import { createMetaWriterFor } from '../connectors/meta/writer-access';\nexport const a = createMetaWriterFor;\n",
  ];

  it.each(importers.flatMap((file) => writers.map((code) => [file, code] as const)))(
    '%s importando o escritor é barrado',
    async (file, code) => {
      await expectBlocked(file, code, 'INV-001');
    },
  );

  it('o executor, os conectores e os testes podem importá-los; o leitor da mídia e a configuração dos provedores são livres', async () => {
    const code = writers[0] as string;
    await expectClean('apps/alfred/src/executors/x5-video.ts', code);
    await expectClean('apps/alfred/src/main.executor.ts', code);
    await expectClean('apps/alfred/src/connectors/video/fake/provider.ts', code);
    await expectClean('apps/alfred/test/connectors/fake-video.test.ts', code);
    const meta = writers[5] as string;
    await expectClean('apps/alfred/src/executors/x2.ts', meta);
    await expectClean('apps/alfred/src/main.executor.ts', meta);
    await expectClean('apps/alfred/test/connectors/meta.connector.test.ts', meta);
    // o leitor da Meta (token de leitura) é livre para o scheduler e para quem ingere
    await expectClean(
      'apps/alfred/src/jobs/ads/ingest.ts',
      "import { createMetaReaderFor } from '../../connectors/meta';\nexport const a = createMetaReaderFor;\n",
    );
    await expectClean(
      'apps/alfred/src/http/routes/creatives.ts',
      "import { createMediaReader } from '../../connectors/storage/reader';\nimport { estimateVideoCost } from '../../connectors/video/pricing';\nimport { loadVideoProviders } from '../../creatives/video-providers';\nexport const a = [createMediaReader, estimateVideoCost, loadVideoProviders];\n",
    );
  });
});

describe('INV-012 · nada de banco falso', () => {
  it.each(['pg-mem', 'better-sqlite3', 'sqlite3', 'sql.js', 'mock-knex'])(
    'importar %s é barrado em qualquer lugar',
    async (lib) => {
      await expectBlocked(
        'apps/alfred/test/x.test.ts',
        `import db from '${lib}';\nexport const a = db;\n`,
        'INV-012',
      );
      await expectBlocked(
        'packages/db/src/x.ts',
        `import db from '${lib}';\nexport const a = db;\n`,
        'INV-012',
      );
    },
  );
});

describe('INV-014 · workers só nascem de defineWorker()', () => {
  it('queue.work(...) fora de lib/worker.ts é barrado', async () => {
    const code = "export const f = (queue: { work: (n: string) => void }) => queue.work('fila');\n";
    await expectBlocked('apps/alfred/src/jobs/metrics.ts', code, 'INV-014');
    await expectBlocked('apps/alfred/src/main.scheduler.ts', code, 'INV-014');
    await expectBlocked('apps/alfred/src/executors/loop.ts', code, 'INV-014');
  });

  it('é permitido no worker.ts, no adaptador da fila e nos testes', async () => {
    const code = "export const f = (queue: { work: (n: string) => void }) => queue.work('fila');\n";
    await expectClean('apps/alfred/src/lib/worker.ts', code);
    await expectClean('apps/alfred/src/lib/queue.ts', code);
    await expectClean('apps/alfred/test/x.test.ts', code);
  });
});

describe('isolamento do Jarvis e pureza dos pacotes de núcleo', () => {
  it('o Jarvis nunca importa o banco nem código da Alfred', async () => {
    await expectBlocked(
      'apps/jarvis/lib/x.ts',
      "import { createPool } from '@homefy/db';\nexport const a = createPool;\n",
      'nunca acessa o banco',
    );
    await expectBlocked(
      'apps/jarvis/lib/x.ts',
      "import pg from 'pg';\nexport const a = pg;\n",
      'Pacote puro',
    );
  });

  it('o Jarvis não importa o sanitizador nem o motor de políticas (regra de negócio e HTML são da Alfred)', async () => {
    await expectBlocked(
      'apps/jarvis/lib/x.ts',
      "import { sanitizeHtml } from '@homefy/html';\nexport const a = sanitizeHtml;\n",
      'sanitizado na Alfred',
    );
    await expectBlocked(
      'apps/jarvis/lib/x.ts',
      "import { evaluate } from '@homefy/policy';\nexport const a = evaluate;\n",
      'não mora no Jarvis',
    );
  });

  it.each([
    ['packages/core/src/x.ts', 'pg'],
    ['packages/contracts/src/x.ts', 'fastify'],
    ['packages/core/src/y.ts', 'node:http'],
  ])('%s não importa %s', async (file, lib) => {
    await expectBlocked(file, `import x from '${lib}';\nexport const a = x;\n`, 'sem I/O');
  });
});

describe('INV-023 · pacotes que o navegador importa não usam módulos do Node', () => {
  // Foi um `node:crypto` em packages/core que fez o empacotador embutir ~140 KB (gzip) de polyfills no Jarvis.
  it.each([
    ['packages/core/src/ids.ts', 'node:crypto'],
    ['packages/contracts/src/x.ts', 'node:buffer'],
    ['packages/ui-tokens/src/x.ts', 'node:path'],
    ['packages/policy/src/x.ts', 'node:util'],
  ])('%s não importa %s', async (file, lib) => {
    await expectBlocked(file, `import x from '${lib}';\nexport const a = x;\n`, 'INV-023');
  });

  it('o gerador de tokens roda no build (nunca vai ao navegador) e pode escrever arquivo', async () => {
    await expectClean(
      'packages/ui-tokens/src/generate.ts',
      "import { writeFileSync } from 'node:fs';\nexport const a = writeFileSync;\n",
    );
  });

  it('a Alfred, que roda no servidor, continua livre para usar o Node', async () => {
    await expectClean(
      'apps/alfred/src/lib/crypto.ts',
      "import { randomBytes } from 'node:crypto';\nexport const a = randomBytes;\n",
    );
  });
});
