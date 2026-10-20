# ADR-042 — O Jarvis adota a linguagem visual e a estrutura do Painel Homefy

- **Status:** Proposta
- **Origem:** mensagem do dono de 20/10/2026 ("montar a estrutura da página do Jarvis, com a mesma estética e design" do Painel Homefy, e as aprovações "em blocos de departamento"); `docs/painel/AVALIACAO-PROTOTIPO.md` §4, §5 e §7.4; Especificação §12.1, §12.3, §12.4 e §13.3; ADR-012; INV-002, INV-008, INV-011 e INV-013; RECONCILIATION G-147
- **Data:** 2026-10-20

## Contexto

O dono construiu o Painel Homefy (a página de decisões do projeto) a partir do protótipo dele e quer o Jarvis com a mesma aparência e a mesma estrutura: cartões brancos de cantos largos, azul como cor de ação, Inter, barra lateral com grupos, barra superior, barra inferior no celular e a fila de aprovações em blocos por departamento. O Jarvis de hoje (M4 e M5) tem outro desenho, o da Especificação §12.3: HUD escuro por padrão, Geist, raios de 8 e 12 px, ciano como cor de repouso, uma faixa fixa no alto e um trilho de navegação de cinco itens.

É um pedido do dono sobre algo que a Especificação fixou, então a divergência fica registrada (G-147) e a Especificação é atualizada no mesmo commit (§12.1, §12.3, §12.4 e §13.3). Nada do que o Jarvis **faz** muda: ele continua só interface (§12), sem regra de negócio, sem segredo e sem decidir nada.

O que não pode ser perdido na troca:

- **Acessibilidade e desempenho** (§12.5): contraste WCAG 2.2 AA nos dois temas, foco visível, tudo pelo teclado, 250 KB de JavaScript na primeira carga.
- **O que o dono precisa ver sempre:** "Conectores falsos" (INV-013), a conexão em tempo real e o kill switch.
- **A rota, o contrato e os identificadores de teste** (`nav-decisions-count`, `nav-creatives-count`, `status-strip`…): são contrato (CLAUDE.md).

## Decisão

Proposta:

1. **Os tokens continuam numa só fonte (`packages/ui-tokens`), com os valores do Painel.** Os onze nomes de hoje ficam (`bg`, `surface`, `surface-2`, `border`, `text`, `text-dim`, `idle`, `working`, `speaking`, `ok`, `attention`), para nenhum componente quebrar, e ganham os valores do Painel. Entram dez nomes: `accent`, `accent-hover`, `accent-bg`, `accent-border`, `on-accent` (a cor de ação: botão principal, item selecionado, link, foco; o ponteiro em cima muda a cor, nunca a opacidade, porque a opacidade mistura o texto com o fundo da página e derruba o contraste), `ok-bg`, `working-bg`, `attention-bg` (o fundo suave do selo de cada estado), `demo` e `demo-bg` (o roxo de "Simulado", a marca do dado que não é real). `--radius-card` passa a 16 px e `--radius-control` a 10 px, e entra `--shadow` (a sombra suave dos cartões). Toda cor de estado passa a servir também de TEXTO (4,5:1 sobre as três superfícies, nos dois temas), porque o Painel usa texto colorido sobre o fundo suave do próprio estado. Os pares são medidos no teste de tokens.
2. **O tema segue o sistema.** A base (`:root`) é o tema claro; o escuro vale por `prefers-color-scheme: dark` e por `data-theme="dark"`, e `data-theme="light"` força o claro. Isso troca o "escuro como padrão" da Especificação §12.3: quem usa o sistema escuro continua vendo escuro, e quem não expressa preferência vê o claro, como no Painel.
3. **Inter para a interface e Geist Mono só para códigos.** O Inter (variável) vem do pacote `@fontsource-variable/inter`, empacotado pelo Next e servido da própria origem: nenhuma requisição a terceiros e a CSP (`font-src 'self'`) não muda. Os números ficam em Inter com algarismos tabulares (como no Painel), então as colunas de dinheiro continuam alinhadas; o Geist Mono fica para os códigos (`#214`, `D-12`, chaves técnicas). O pacote `geist` continua, só para o mono.
4. **A casca é a do Painel, com o que o Jarvis precisa a mais.**
   - **Barra lateral** (a partir de 1024 px): marca e nome, dois grupos (*Operação* e *Sistema*) e, no pé, o modo dos conectores e o nível do kill switch. De 640 a 1023 px ela encolhe para só os ícones.
   - **Barra superior:** o caminho da tela ("Homefy / Decisões") e a faixa de status de sempre (ambiente, modo dos conectores, conexão, Comandos, Conversa, Voz e Parar), sem tirar nem esconder nada: a faixa só muda de lugar.
   - **Celular** (abaixo de 640 px): barra inferior com Núcleo, Decisões, Pipeline, Criativos e **Mais** (uma folha com o resto e o "Novo produto").
   - Os contadores de Decisões e de Criativos, os avisos para leitor de tela (`aria-live="polite"`) e o `aria-label="Principal"` ficam como estão.
5. **A navegação mostra o que existe e o que o roteiro promete.** O que ainda não existe aparece num grupo **Em breve**, desativado, com o marco que o entrega, para o dono ver a forma final sem clicar no vazio. Só entra o que a Especificação e o ROADMAP já nomeiam:

   | No Painel | No Jarvis | Estado |
   | --- | --- | --- |
   | Visão geral | Núcleo (`/`) | existe |
   | Aprovações | Decisões (`/decisions`), em blocos de departamento | existe |
   | Pipeline | Pipeline (`/pipeline`) | existe |
   | (dentro do pipeline) | Criativos (`/creatives`) | existe (M5) |
   | Testes e Performance | Anúncios (`/ads`, §13.4) | em breve: M6 |
   | Autonomia e limites | Governança (`/governance`, §13.6) | em breve: M7 |
   | (exceções de pedido e estoque) | Operações (`/ops`, §13.6) | em breve: M8 |
   | Agentes, Estado do projeto, Como usar | — | ficam no Painel: são do projeto, não da operação |

   **Custos** (§13.6) não entra: o ROADMAP não diz em que marco chega. Aparece quando um marco o reivindicar.
6. **Decisões em blocos de departamento.** A lista de cartões abertos e a de decididos se agrupam nos nove departamentos do Painel (Produtos, Concorrentes, Copy e ativos, Páginas e loja, Criativos, Anúncios, Testes e escala, Canais e voz, Plataforma e regras), com o mesmo nome, o mesmo ícone e a mesma frase de cada um. O departamento sai do **tipo da ação** do cartão (`shopify.*` é Páginas e loja, `video.*` é Criativos…), numa tabela em `apps/jarvis/lib/departments.ts`; um tipo que a tabela não conhece cai em **Outras decisões**, e um cartão nunca some por falta de departamento. Os blocos seguem sempre a ordem do Painel (a do caminho do produto, de Produtos a Plataforma e regras, com Outras decisões por último), para o dono achar cada departamento no mesmo lugar; dentro de cada bloco a ordem é a de sempre (o prazo que vence primeiro), e o cabeçalho do bloco diz quantos cartões tem e quando vence o primeiro. Cada bloco recolhe e o navegador lembra. O departamento é **só apresentação**: quem decide o quê continua sendo a política da Alfred (INV-002), e nenhum contrato muda.
7. **O Painel e o Jarvis não podem se afastar sem ninguém ver.** Um teste compara a paleta do Jarvis com a do Painel (`docs/painel/src/style.css`) e a tabela de departamentos com `docs/painel/pipeline.json`. Se o dono mudar uma cor ou o nome de um departamento no Painel, o teste falha e obriga a atualizar o outro lado de propósito. O teste sai junto com o Painel, quando o Jarvis assumir as decisões.

## Consequências

- O Jarvis fica com a cara do Painel nos dois temas, em computador, tablet e celular, e o dono acha os cartões por departamento nos dois lugares.
- A Especificação §12.3 deixa de dizer "tema escuro como padrão" e "Geist Sans"; o anel do Núcleo passa de ciano para o azul do Painel. Foi pedido pelo dono; a tabela de tokens da Especificação é reescrita.
- **O que não muda:** rotas, contratos, a API, o comportamento dos componentes, os identificadores de teste, o orçamento de 250 KB e as regras de acessibilidade. Os testes de tela existentes continuam valendo; os de navegação ganham os casos novos.
- **O que custa:** uma dependência (`@fontsource-variable/inter`, licença OFL, só arquivos de fonte; versão fixada) e os arquivos da fonte no build (os subconjuntos que o navegador não pede não são baixados).
- **O que isto não prova:** a aparência no aparelho do dono. As capturas de tela do desenvolvimento são em Chromium, nos dois temas e em 1440 px e 390 px; o dono vê no dele e pede os ajustes.
- **Reversão:** reverter o commit. Os tokens estão num arquivo só e nenhum dado ou contrato foi tocado.

## Alternativas descartadas

- **Manter o HUD escuro e emprestar só a estrutura.** Deixaria as duas superfícies com cara de produtos diferentes, o contrário do pedido.
- **Incorporar o Painel dentro do Jarvis (iframe ou cópia da página).** O Painel é uma página única, sem os dados da Alfred, com banco próprio; misturar os dois trocaria a fonte da verdade dos cartões (o Ledger) por um segundo registro.
- **Um CSS compartilhado entre os dois.** O Painel é um arquivo único publicado fora do monorepo e não importa pacote do workspace. A paridade vem do teste (decisão 7), não de código compartilhado.
- **Pôr o departamento no contrato do cartão (`ApprovalCard`).** Mudaria o contrato e a Alfred para um agrupamento que só existe na tela; se um dia o WhatsApp também agrupar, o campo entra com a sua versão de contrato.
- **Mostrar todas as telas do Painel no menu como se existissem.** Prometeria o que ainda não está construído; o grupo *Em breve* diz o marco.
