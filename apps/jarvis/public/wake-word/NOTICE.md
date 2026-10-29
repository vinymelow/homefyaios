# Palavra de ativação local — modelos e atribuição

Os três modelos ONNX em `models/` vêm do projeto **openWakeWord** (David Scripka e colaboradores), licença **Apache-2.0**
(https://github.com/dscripka/openWakeWord, versão dos modelos: release v0.5.1). Rodam só no navegador do dono (WASM), sem rede.

| Arquivo                | Papel                                                                             | SHA-256                                                            |
| ---------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `melspectrogram.onnx`  | áudio 16 kHz → 32 bandas mel                                                      | `ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f` |
| `embedding_model.onnx` | 76 quadros mel → 96 traços (derivado do `speech_embedding` do Google, Apache-2.0) | `70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f` |
| `hey_jarvis_v0.1.onnx` | 16 vetores de traços → pontuação de "hey Jarvis"                                  | `94a13cfe60075b132f6a472e7e462e8123ee70861bc3fb58434a73712ee0d2cb` |

Origem da cópia: os arquivos foram obtidos em 29/10/2026 pela redistribuição no pacote npm `openwakeword-wasm-browser@0.1.1`
(mesmos nomes e tamanhos da release upstream), porque o GitHub não era alcançável a partir do ambiente de construção. **Passo a conferir**
na primeira máquina com acesso: baixar os três arquivos de
`https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/<arquivo>` e comparar o SHA-256 com a tabela; se divergir, substituir
pelos da release e atualizar esta tabela.

A licença Apache-2.0 do openWakeWord vale para estes arquivos; o código do detector (`apps/jarvis/lib/voice/wake/`) é do Homefy AI OS.

O runtime (`ort/`, `onnxruntime-web`, licença MIT, Microsoft) NÃO é versionado: `pnpm --filter @homefy/jarvis build` (e `dev`) o copia de
`node_modules` para `ort/` (`scripts/sync-ort-wasm.mjs`), para a app servir o WASM da própria origem (sem CDN).
