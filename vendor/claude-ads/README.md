# vendor/claude-ads

Cópia **fixada, só de leitura e nunca executada** de parte do projeto
[claude-ads](https://github.com/AgriciDaniel/claude-ads) (MIT), commit `ac21644933910419529bcf81efb95a9ca71edf81`.

| Arquivo | O que é | Quem escreve |
| --- | --- | --- |
| `upstream/` | 37 arquivos Markdown, byte a byte como no projeto de origem | ninguém: não se edita |
| `LICENSE` | Licença MIT do projeto de origem | idem |
| `MANIFEST.sha256` | SHA-256 de cada arquivo acima | gerado (comando abaixo) |
| `UPSTREAM.md` | Origem, revisão de segurança, o que ficou de fora e onde cada arquivo foi usado | Homefy |

**Para que serve:** revisão humana, diff quando o projeto de origem mudar e prova de onde cada ideia das skills
`claude-ads`, `ads-meta-preflight`, `ads-experiment-design`, `ads-meta-audit`, `ads-measurement-integrity` e
`ads-creative-specs` veio. **Para que não serve:** nenhum agente lê esta pasta, a imagem do Alfred não a copia e nada daqui
roda. As skills são textos próprios da Homefy (ADR-038); o que um agente precisa está nelas.

Conferir a integridade (o teste `tools/test/vendor-claude-ads.test.ts` faz o mesmo):

```bash
cd vendor/claude-ads && sha256sum -c MANIFEST.sha256
```

Regenerar o manifesto depois de uma atualização revisada (veja `UPSTREAM.md` §6):

```bash
cd vendor/claude-ads && find LICENSE upstream -type f | LC_ALL=C sort | xargs sha256sum > MANIFEST.sha256
```
