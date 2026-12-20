// @ts-check
// Configuração única do monorepo. Além de estilo, este arquivo IMPÕE regras do registro de invariantes
// (docs/rules/INVARIANTS.yaml) por barreiras de importação:
//   INV-001  agentes/motores/política não importam executores (único lugar com credencial de escrita), e só o executor
//            importa o conector de escrita da Shopify;
//   INV-012  nenhum banco falso ou em memória nos testes.
//   INV-014  todo worker nasce de defineWorker(), que lê o kill switch antes de cada tarefa.
// Mudou uma barreira? Atualize o registro no mesmo PR.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

const TS = ['**/*.ts', '**/*.tsx', '**/*.mts'];

/** INV-012: bancos falsos são proibidos. O Postgres de teste é real (ADR-026). */
const FAKE_DB = ['pg-mem', 'better-sqlite3', 'sqlite3', 'sql.js', 'mock-knex'].map((name) => ({
  name,
  message:
    'INV-012: testes de banco usam Postgres real (ADR-026), nunca banco falso ou em memória.',
}));

/** Bibliotecas de I/O que código "puro" (core, contratos, política, tokens) não pode importar. */
const IO_PATHS = [
  'pg',
  'pg-boss',
  'fastify',
  'node:fs',
  'node:fs/promises',
  'node:net',
  'node:http',
  'node:https',
  'node:child_process',
  'node:dns',
].map((name) => ({
  name,
  message: 'Pacote puro: sem I/O. Mova a chamada para um adaptador em apps/alfred.',
}));

/**
 * `no-restricted-imports` substitui (não soma) a configuração anterior para os mesmos arquivos;
 * por isso cada grupo repete a lista base.
 * @param {import('eslint').Linter.RulesRecord} extra
 */
const restrict = (paths = [], patterns = []) => ({
  'no-restricted-imports': ['error', { paths: [...FAKE_DB, ...paths], patterns }],
});

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      // O runtime WASM do onnxruntime-web, copiado de node_modules no build do Jarvis (M12): código de terceiros, não se lintam.
      'apps/jarvis/public/wake-word/ort/**',
      'docs/**',
      'knowledge/**',
      '.claude/**',
      'evals/**',
      'work/**',
      'vendor/**',
      'tools/manual-mode/**',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: TS,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always'],
      'no-console': 'off',
      ...restrict(),
    },
  },
  {
    // INV-001: o conector de ESCRITA da Shopify (o único que usa o token de escrita) só é importado pelo executor e pelos
    // próprios conectores (a Shopify falsa monta os dois lados). Nenhum outro processo nem módulo o enxerga.
    files: ['apps/alfred/src/**/*.ts'],
    ignores: [
      'apps/alfred/src/executors/**',
      'apps/alfred/src/main.executor.ts',
      'apps/alfred/src/connectors/**',
    ],
    rules: restrict(
      [],
      [
        {
          group: ['**/connectors/shopify/writer*'],
          message:
            'INV-001: o conector de escrita da Shopify só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/evolution/writer*'],
          message:
            'INV-001: o conector de escrita da Evolution (WhatsApp) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/video/**/writer*'],
          message:
            'INV-001: os conectores de vídeo (Kling e Veo cobram ao aceitar o pedido) só existem no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/storage/writer*'],
          message:
            'INV-001: o escritor da mídia (credencial de escrita do R2) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/meta/writer*'],
          message:
            'INV-001: o escritor da Meta (token de escrita dos anúncios) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/meta-social/writer*'],
          message:
            'INV-001: o escritor das respostas no direct (token da Página da Meta) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
      ],
    ),
  },
  {
    // INV-001: quem lê conteúdo não confiável (agentes, motores, política, orquestração) nunca importa
    // executores nem o ponto de entrada do executor.
    files: [
      'apps/alfred/src/agents/**/*.ts',
      'apps/alfred/src/engines/**/*.ts',
      'apps/alfred/src/policy/**/*.ts',
      'apps/alfred/src/orchestrator/**/*.ts',
      'apps/alfred/src/jobs/**/*.ts',
      'apps/alfred/src/channels/**/*.ts',
    ],
    rules: restrict(
      [],
      [
        {
          group: ['**/executors', '**/executors/**', '**/main.executor*'],
          message:
            'INV-001: credenciais de escrita vivem só no processo alfred-executor. Proponha, não execute.',
        },
        {
          group: ['**/connectors/shopify/writer*'],
          message:
            'INV-001: o conector de escrita da Shopify só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/evolution/writer*'],
          message:
            'INV-001: o conector de escrita da Evolution (WhatsApp) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/video/**/writer*'],
          message:
            'INV-001: os conectores de vídeo (Kling e Veo cobram ao aceitar o pedido) só existem no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/storage/writer*'],
          message:
            'INV-001: o escritor da mídia (credencial de escrita do R2) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/meta/writer*'],
          message:
            'INV-001: o escritor da Meta (token de escrita dos anúncios) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
        {
          group: ['**/connectors/meta-social/writer*'],
          message:
            'INV-001: o escritor das respostas no direct (token da Página da Meta) só existe no processo alfred-executor (executors/** e main.executor.ts).',
        },
      ],
    ),
  },
  {
    // INV-014: `queue.work(...)` só existe dentro de defineWorker() (lib/worker.ts) e do adaptador da fila.
    files: ['apps/alfred/src/**/*.ts'],
    ignores: ['apps/alfred/src/lib/worker.ts', 'apps/alfred/src/lib/queue.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='work']",
          message:
            'INV-014: workers são registrados por defineWorker() (lib/worker.ts), que lê o kill switch antes de cada tarefa.',
        },
      ],
    },
  },
  {
    // Regras dos hooks do React (ordem, dependências, pureza) nos componentes do Jarvis.
    files: ['apps/jarvis/**/*.ts', 'apps/jarvis/**/*.tsx'],
    plugins: reactHooks.configs.flat.recommended.plugins,
    rules: reactHooks.configs.flat.recommended.rules,
  },
  {
    // O Jarvis é só interface: sem banco, sem fila, sem servidor, sem código da Alfred.
    files: ['apps/jarvis/**/*.ts', 'apps/jarvis/**/*.tsx'],
    ignores: ['apps/jarvis/test/**'], // os testes leem o código-fonte para conferir regras (INV-008)
    rules: restrict(
      [
        ...IO_PATHS,
        { name: '@homefy/db', message: 'O Jarvis nunca acessa o banco; use a API da Alfred.' },
        { name: '@homefy/policy', message: 'Regra de negócio não mora no Jarvis.' },
        {
          name: '@homefy/html',
          message:
            'O HTML é sanitizado na Alfred (ADR-035); o Jarvis recebe pronto e o exibe isolado.',
        },
      ],
      [
        {
          group: ['**/apps/alfred/**', '@homefy/db/*'],
          message: 'O Jarvis só importa @homefy/contracts, @homefy/core e @homefy/ui-tokens.',
        },
      ],
    ),
  },
  {
    // Pacotes puros: sem I/O e sem módulos do Node. O Jarvis importa core, contracts e ui-tokens; um `node:crypto`
    // ali faz o empacotador embutir polyfills de centenas de KB e estoura o orçamento de JavaScript (§12.1).
    files: [
      'packages/core/src/**/*.ts',
      'packages/contracts/src/**/*.ts',
      'packages/policy/src/**/*.ts',
      'packages/ui-tokens/src/**/*.ts',
    ],
    rules: restrict(IO_PATHS, [
      {
        group: ['node:*'],
        message:
          'INV-023: pacote puro/isomórfico, sem módulos do Node (use Web Crypto, URL, TextEncoder…). O navegador também importa este código.',
      },
    ]),
  },
  {
    // O gerador de tokens roda no build (Node) e não é exportado pelo pacote: lê/escreve arquivo.
    files: ['packages/ui-tokens/src/generate.ts'],
    rules: restrict(IO_PATHS.filter((p) => p.name !== 'node:fs')),
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  prettier,
);
