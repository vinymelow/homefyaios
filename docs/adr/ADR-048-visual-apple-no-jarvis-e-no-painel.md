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
