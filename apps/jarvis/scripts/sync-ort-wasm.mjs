// Copia o runtime WASM do `onnxruntime-web` para `public/wake-word/ort/` (M12; ADR-054 ponto 3): a app serve o WASM da própria origem
// (CSP `'self'`, nenhum CDN de terceiros). Roda antes de `next build` e de `next dev`; a pasta não é versionada (.gitignore).
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// O pacote não exporta o package.json (exports fechado), então o caminho é o do node_modules do próprio Jarvis (pnpm o liga ali).
const dist = join(here, '..', 'node_modules', 'onnxruntime-web', 'dist');
const target = join(here, '..', 'public', 'wake-word', 'ort');
mkdirSync(target, { recursive: true });

// Só o backend WASM de um fio (sem COEP não há threads) e o seu carregador; nada de JSEP/WebGPU.
const wanted = readdirSync(dist).filter((f) => /^ort-wasm-simd-threaded\.(wasm|mjs)$/.test(f));
if (wanted.length !== 2) {
  throw new Error(
    `esperava ort-wasm-simd-threaded.{wasm,mjs} em ${dist}; achei: ${wanted.join(', ') || 'nada'}`,
  );
}
for (const file of wanted) copyFileSync(join(dist, file), join(target, file));
console.log(`wake-word: runtime copiado para public/wake-word/ort (${wanted.join(', ')})`);
