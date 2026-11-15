# ADR-062 — A camada do tema é do dono; o que da aula "Como montar a loja" entra em cada agente

- **Status:** Aceita
- **Origem:** o dono enviou em 15/11/2026 a aula "Como montar a loja" (guia, três skills e um vídeo) e pediu "defina para o agente correto". RECONCILIATION G-224. ADR-060, ADR-061; INV-001, INV-002, INV-003, INV-004.
- **Data:** 2026-11-15

## Contexto
O visual da descrição tem teto: é marcação com estilo inline, sem movimento, sem galeria fixa, sem abas nem barra de compra fixa. A aula mostra que lojas fortes entregam isso no **template de produto do tema**. Das três skills enviadas, uma (`clone-link-to-my-shopify`) clona a página de um concorrente, inclusive imagens e CSS, e escreve no tema.

## Decisão

(A escolha dos padrões do template aguarda o dono: Q-31.)
1. **Duas camadas.** A descrição é dos agentes (A3 escreve, A4 monta). O template de produto do tema é do **dono**, numa cópia do tema, com o Claude Code em modo manual (`docs/runbooks/theme-template.md`). Nenhum agente do Alfred escreve no tema (INV-001). Uma ponte automática fica para depois.
2. **Skill de clonagem: instalada só para o modo manual, como `clone-page-to-theme` (emenda de 15/11, por decisão do dono).** Clona a **estrutura e o visual** da página de referência num rascunho do tema; as **imagens e o texto são nossos**, não os do concorrente (direito autoral; `ip-terms`). Fica fora de qualquer agente do Alfred (INV-001); a página de fora é dado (INV-004); só o dono publica o tema. A regra "padrões, nunca cópia" do A2 continua valendo para o que ele registra; o clone do tema é trabalho manual do dono.
3. **Galeria (`product-pdp-image-builder`) → A3**, como `pdp-gallery-sequence`: a ordem dos quadros, as regras de título (resultado, "você", 4 a 8 palavras, uma ideia por imagem), as regras de imagem, e a saída no `visual_blueprint` (até 8 itens, texto só de fato). Prova social, oferta e garantia só com dado real; promessa de saúde proibida.
4. **Foto realista (`hyperreal-image`) → A6**, como `photoreal-stills`: as cinco chaves. Sem a ferramenta da origem; produto sempre com a foto real como referência; sem logo e sem texto; pessoa só como apresentador de IA, com aviso (`ai-ugc-disclosure`).
5. **Padrões de página** do guia viram vocabulário em `knowledge/frameworks/pdp-patterns.md` (A2, A3, A4): o A2 registra quais padrões cada concorrente usa; o template do dono escolhe quais adotar.
6. **A aula em vídeo** foi lida pela transcrição que o dono colou (15/11); o que ela acrescentou está em `docs/formacoes/2026-11-15-aula-montar-a-loja.md`.

## O que NÃO está provado
- Nenhuma das duas skills novas foi testada com modelo de verdade nos agentes.
- Nenhum template de tema foi construído.

## Reversão
`git revert`: as duas skills e os dois arquivos de conhecimento saem; o `prompts.lock.json` volta junto. Não há migração.
