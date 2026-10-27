# ADR-048 — Visual Apple (iOS e macOS) no Jarvis e no Painel

- **Status:** Aceita
- **Aceite:** 26/10/2026, pedido do dono ("quero o meu app, tanto o Painel como o Jarvis, com essa interface") e escolha dele entre três caminhos: visual Apple na web (escolhido), app nativo em SwiftUI, ou os dois.
- **Origem:** ADR-042 (o Jarvis usa a estética do Painel); `docs/RECONCILIATION.md` G-180; skill `swiftui-patterns` (instalada pelo dono em `.claude/skills/`, referência de padrões da Apple, não de código web).
- **Data:** 2026-10-26

## Contexto

A ADR-042 fixou a paleta e a forma do Painel (azul `#2563EB`, Inter, raio 16 px) para os dois apps. O dono pediu a interface da Apple. A skill que ele trouxe é de código SwiftUI, para apps nativos; o Jarvis e o Painel são web (Next.js e uma página única). Um app nativo seria um marco novo (Mac com Xcode, conta de desenvolvedor, nada compila nesta máquina). O dono escolheu o visual Apple **na web**.

## Decisão

1. **Paleta:** as cores do sistema da Apple (fundo agrupado `#F2F2F7`/`#000000`, superfícies `#FFFFFF`/`#1C1C1E`, azul, verde, laranja, vermelho e roxo do sistema), ajustadas para **AA (4.5:1)** em todos os pares que `packages/ui-tokens/test/tokens.test.ts` confere. Onde a cor original da Apple não passa (o azul `#007AFF` com texto branco, o verde `#34C759` como texto), vale a versão de contraste alto da própria Apple ou a mais próxima que passa (`#0066CC`, `#1A7F37`, `#D70015`, `#B34700`, `#8944AB`). Os nomes dos tokens não mudam.
2. **Fonte:** a do sistema da Apple primeiro (`-apple-system`, SF Pro) e a Inter como reserva nos outros aparelhos. Nenhuma fonte nova é baixada nem embarcada (a SF não pode ser redistribuída).
3. **Forma:** raio dos cartões 14 px, controles 10 px, selos em cápsula; título grande (34 px) com etiqueta discreta; abas como controle segmentado; botão secundário preenchido em cinza; barras (lateral, de cima e de abas) translúcidas com desfoque (token `--bar`), fundo desfocado atrás das janelas, e no celular as janelas sobem de baixo como folhas.
4. **A paridade Jarvis × Painel continua** (ADR-042, decisão 7): um teste confere que as cores, a sombra, o raio e o `--bar` são os mesmos dos dois lados.
5. **App nativo:** fora deste escopo. Se o dono quiser, vira um marco à parte, no fim, falando com o Alfred pela mesma API.

## Consequências

- Nada muda em comportamento, rota, contrato ou dado: só aparência. O orçamento de JavaScript não muda (só CSS).
- O `--bar` é fundo de barra, nunca de texto: o contraste do texto é o da superfície sólida que aparece através dele.
- **Reversão:** voltar `packages/ui-tokens/src/tokens.ts`, `docs/painel/src/style.css` e as poucas classes dos componentes (`Nav`, `StatusStrip`, `TabBar`, `PageHead`, `Tabs`, `Button`, `badges`) ao commit anterior.

## Emenda de 27/10/2026: vidro ("glassy dashboard")

O dono achou o resultado "perto, mas nada perto do efeito Apple de componentes em vidro" e mandou uma referência: cartões translúcidos sobre uma foto desfocada, borda clara, navegação em cápsula com o item ativo em preto e destaques em amarelo. Mudou:

1. **Fundo:** manchas de luz quente geradas em CSS (`--backdrop`), sem baixar imagem. Se o dono mandar uma foto própria, ela pode entrar no lugar (com licença dele).
2. **Vidro:** cartões, barras e janelas translúcidos com desfoque (`--glass`, `--glass-2`, `--glass-line`, `--bar`). No Jarvis, `bg-surface` e `bg-surface-2` passam a ser o vidro; as cores sólidas `surface`, `surface-2` e `border` seguem como a cor EFETIVA do vidro sobre o fundo, e o contraste AA é conferido contra elas.
3. **Cores:** a ação vira a cápsula preta (`accent` `#1C1C1E`; no escuro, a cápsula clara `#F5F2EC`) e o destaque, amarelo (`accent-bg` `#F6D45A`). Estado (ok, atenção, trabalhando, simulado) continua com cor própria, ícone e texto.
4. **Forma:** cartões 24 px, campos 14 px, botões, abas e selos em cápsula; item ativo da navegação e aba ativa em cápsula preta.

Reversão: a mesma do texto acima (tokens, `style.css` do Painel e as classes dos componentes).

