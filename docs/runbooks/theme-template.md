# Template de produto no tema (modo manual, com o dono)

Para: o dono, com o Claude Code em modo manual (skill `clone-page-to-theme`). Fundamento: ADR-062; `knowledge/frameworks/pdp-patterns.md`;
a aula "Como montar a loja" (15/11/2026). **Nenhum agente do Alfred escreve no tema** (INV-001): isto é
trabalho do dono, numa cópia do tema, e o Alfred não participa.

## Para que serve
A descrição do produto (o que os agentes montam) não tem movimento, galeria fixa, abas nem barra de compra
fixa. Isso mora no **tema**. Um template alternativo de produto (Online Store 2.0) entrega essas partes,
alimentado pelos mesmos fatos e imagens.

## O que NÃO fazer (regras da casa)
- **Clonar a estrutura, não os arquivos do concorrente.** Decisão do dono em 15/11/2026: o objetivo é
  clonar a página (ordem das seções, grade, visual, componentes) e fazer melhor. Skill:
  `.claude/skills/clone-page-to-theme` (modo manual). **Não** copiamos as fotos, vídeos, logos nem os
  textos do concorrente: as imagens são nossas (a foto real do produto e o nosso kit) e o texto vem do
  CopyDoc e dos fatos. Motivo: direito autoral; uma notificação derruba a loja.
- **Não escrever no tema ao vivo.** Sempre numa cópia (rascunho); quem publica é o dono.
- **Nada fixo no código:** preço, promoção, garantia, contagem de avaliações, texto de frete vêm de dados
  reais da loja (campos do produto, metacampos, app de avaliações).
- **Cabeçalho e rodapé do tema ficam como estão.** O template é só o corpo do produto.
- Estilo isolado por um prefixo único (`hf-`), sem sobrescrever o tema inteiro.

## Procedimento
1. **Duplicar o tema ao vivo** no admin da Shopify (Temas → Ações → Duplicar). Trabalhar só na cópia.
2. **Partir do template de produto atual**, não de um arquivo solto. O cabeçalho e o rodapé continuam vindo
   do layout do tema.
3. **Definir o que o template leva** a partir de `pdp-template.md` (a ordem dos blocos, o kit de imagens) e de
   `pdp-patterns.md` (os padrões que o dono escolheu). Primeiro um padrão de cada vez: a barra de compra fixa
   no celular, depois o seletor de pacotes, depois o resto.
4. **Seções editáveis no editor do tema** (texto, imagem, cor), sem endereço de imagem fixo no código. A galeria
   percorre as mídias do produto.
5. **Conferir antes de publicar**, em 375 px e em 1280 px: sem rolagem lateral, imagens carregando, a barra
   de compra não cobre o botão, o preço e a variante certos, o carrinho funcionando, o cabeçalho igual ao de
   outra página de produto.
6. **Publicar só com o seu OK.** Depois de publicar, o tema publicado fica travado: para mexer de novo, duplicar
   de novo.

## O que o Alfred faz por esta camada
Nada que escreva. Os agentes entregam o conteúdo (a cópia, os fatos, as imagens, o diário de lições) e o dono o
coloca no template. Uma ponte automática (campos do produto lidos pelo tema) é uma decisão futura (ADR-062).
