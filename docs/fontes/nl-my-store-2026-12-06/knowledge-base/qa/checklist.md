---
doc: qa/checklist.md
versao: 1.2
data: 04/12/2026
dono: Claude (mantém) · Vinycius (aprova)
revisao: depois de cada erro novo (o erro vira controlo)
---

# Checklist de QA

Cada entrega leva uma tabela de QA: **controlo · estado · evidência**. Estados possíveis: OK, OK com ressalva, Falha, Não verificável (com motivo). Sem evidência, não há OK. O checklist é lido na conversa a cada entrega, nunca citado de memória. Os cenários que provam este checklist estão em `qa/testes-regressao.md`.

## 1. Portões

| Portão | Passa quando | Se falhar |
| --- | --- | --- |
| **P0 Identidade** | Cada conector a usar mostra a conta da Homefy (Shopify `homefyshop.online`; Klaviyo `TJT57f`) | Parar; dizer conta lida e esperada; não fazer nenhuma chamada, nem de leitura (D31) |
| **P1 Factos** | Preço, envio, oferta, prazo e destino lidos e datados (`protocolos/shopify.md`, `envio/configuracao.md`) | Marcar [A CONFIRMAR]; o email não passa de "Pronta para revisão" |
| **P2 Ativos** | Cada imagem com origem conhecida: Shopify, fornecedor, foto real com direitos; IA só em cenários, sem produto nem pessoas | Pedir outra imagem; nunca usar foto de produto gerada por IA |
| **P3 Preview** | HTML aprovado pelo Vinycius antes de escrever no Klaviyo | Não escrever no Klaviyo |
| **P4 Escrita verificada** | Depois de cada escrita (Klaviyo ou Shopify), reler e comparar com o esperado | Parar à 1.ª falha; listar o que existe antes de repetir |
| **P5 Aprovação humana** | Agendar, enviar, cancelar, pôr flows live e pausar são sempre do Vinycius | O Claude nunca o faz |

## 2. Estados de uma newsletter

| Estado | Critério para entrar |
| --- | --- |
| 1 Incompleta | Falta objetivo, público, destino do botão ou hero |
| 2 Em desenvolvimento | Ficha e lista de blocos aceites; copy em rascunho |
| 3 Pronta para revisão | HTML completo gerado; render 600 e 375 px feito; só os [A CONFIRMAR] listados |
| 4 Tecnicamente validada | Todos os controlos OK ou "não verificável" justificado; links abertos; preços lidos hoje; preview text do HTML = o da campanha; larguras verificadas no telemóvel ou marcadas "não verificado no telemóvel" |
| 5 Aprovada | Preview aprovado pelo Vinycius; [A CONFIRMAR] = 0 |
| 6 Pronta para envio | Rascunho no Klaviyo relido e igual ao preview; audiência conferida contra `envio/audiencias.md` §4 e confirmada; só o Vinycius agenda |

Uma mudança depois de aprovado volta o email ao estado 3 e refaz os controlos tocados.

## 3. Controlos

### Factos e copy
| # | Controlo | Evidência esperada |
| --- | --- | --- |
| F1 | Cada frase com etiqueta de fonte ([BRIEF], [SITE], [SHOPIFY], [VINYCIUS], [ADAPTADO], [NOVO]); preço, desconto, código, prazo e destino nunca [NOVO]; contradição entre fontes (stock, preço, certificação) dita na resposta com o local exato, nunca resolvida em silêncio | Copy marcado na resposta 1 |
| F2 | Preço = `price` lido hoje; riscado só se `compareAtPrice` > `price` | Tabela produto · variante · preço · riscado · hora da leitura |
| F3 | Produto apto: ACTIVE, publicado na loja online, à venda | Resultado da consulta |
| F4 | Nome do produto igual ao `title` do Shopify | Comparação lado a lado |
| F5 | Oferta de envio = "Free shipping on orders over $19.99" | `envio/configuracao.md` §4 |
| F6 | Sem prazos de entrega nem devoluções enquanto as políticas não forem reescritas | Pesquisa no HTML |
| F7 | Sem escassez nem urgência que a loja não prove (stock, contadores, "ends tonight") | Pesquisa no HTML + regra em `registo/decisoes.md` |
| F8 | Promoção com a mesma % e as mesmas condições no assunto, preview, hero e corpo | Lista das ocorrências |
| F9 | Sem promessas de saúde ou resultado que a página não diz | Frase da página citada |
| F10 | "Back in stock", "available now" ou "ships today" só com disponibilidade confirmada no dia (Shopify ou fornecedor); senão "coming soon", e assunto, hero e faixa mudam com ele | Disponibilidade lida e datada na nota |

### Estilo (`marca-voz.md`)
| # | Controlo | Evidência |
| --- | --- | --- |
| E1 | Inglês dos EUA; sentence case em títulos, assunto e botões | Leitura |
| E2 | Sem travessões; sem itálico; sem marcas de IA ("Elevate", "Unleash", "It's not just X") | Pesquisa por `—`, `<em>`, `<i>` e pela lista |
| E3 | No máximo um emoji, só no assunto ou no preview | Pesquisa |
| E4 | Assunto de 4 a 7 palavras; preview acrescenta um facto | Contagem |

### HTML e visual
| # | Controlo | Evidência |
| --- | --- | --- |
| H1 | 600 px, tabelas, estilos inline; blocos a `width:100%;max-width:600px`; colunas em % | Leitura do código |
| H2 | Render a 600 px e a 375 px com a mesma ordem e as mesmas colunas, sem nada mais largo do que a janela | Duas capturas (Chromium) + verificação de transbordo do `montar_templates.py --render` |
| H3 | Botões ≥ 44 px; um botão cheio por bloco; ≤ 4 botões de ação | Medida nas capturas; contagem do gerador |
| H4 | Verde `#66BF01` só em preenchimento, com texto `#1A1A1A`; texto verde = `#3B7300` | Pesquisa das cores |
| H5 | Logotipo só dos ficheiros `homefy-logo-*` / `homefy-icone-*`, sem alterações | Nomes dos ficheiros |
| H6 | `alt` único e descritivo em cada imagem; a mensagem lê-se sem imagens | Lista de `alt` |
| H7 | Imagens a 2× do tamanho mostrado; peso total razoável | Lista de ficheiros e tamanhos |
| H8 | Nada que pareça um controlo que não funciona | Leitura |
| H9 | Contraste de texto ≥ 4,5:1 | Tokens usados |
| H10 | Cada bloco sem imagem à largura toda (texto, ficha, barra, rodapé) termina com linha de imagem transparente 600 × 1, alojada na conta Klaviyo da Homefy | Pesquisa no HTML; URL em `biblioteca/imagens.md`. Enquanto a imagem não existir na biblioteca: "Não verificável" |
| H11 | Teste enviado ao telemóvel e visto na app do Gmail (iPhone se possível); o render do navegador não apanha defeitos de largura | Capturas do teste; sem elas a nota diz "não verificado no telemóvel" |
| H12 | Frase escondida de pré-visualização no HTML = preview text da campanha; se um muda, o outro também | As duas frases lado a lado |
| H13 | HTML gerado por `biblioteca/gerador/montar_templates.py` a partir dos blocos HB; nenhum bloco editado à mão no email (D30); blocos locais marcados `BLOCO LOCAL` | Comentários `BLOCO HBxx` no HTML + comando usado |

### Links, rodapé e conformidade
| # | Controlo | Evidência |
| --- | --- | --- |
| L1 | Cada link abre (200) e aponta para `homefyshop.online`; nenhum `[A CONFIRMAR]` nem `[A PREENCHER]` em `href` ou `src` | Lista de URLs com estado + pesquisa dos marcadores |
| L2 | Rodapé completo: morada, contacto, motivo, `{% unsubscribe_link %}` | `envio/configuracao.md` §3 |
| L3 | Remetente e assunto verdadeiros | Nota de aprovação |

### Klaviyo (quando houver escrita)
| # | Controlo | Evidência |
| --- | --- | --- |
| K1 | Conta = Homefy `TJT57f` (P0) | `get_account_details` |
| K2 | Template no Klaviyo igual ao aprovado: termina em `</html>`, mesma contagem de `<a>` e `<img>` | Comparação |
| K3 | Template editado = o ligado à campanha (campanha → mensagem → template) | IDs |
| K4 | Campanha em rascunho, nome com `[RASCUNHO Claude] DD/MM/AA Tema` | Leitura da campanha |
| K5 | Audiência = a definida para o objetivo em `envio/audiencias.md` §4 e confirmada pelo Vinycius; ao clonar uma campanha, a audiência foi trocada e relida | Leitura da campanha + nome da audiência na nota |
| K6 | Tags aplicadas: objetivo, categoria, oferta, fase (`envio/tags.md`) e `claude-built` | Leitura das tags da campanha ou do flow |
| K7 | Versão atual do template relida antes de escrever; se diferir da última conhecida, diferença mostrada ao Vinycius | Comparação antes da escrita (`protocolos/klaviyo.md` §3.3) |

## 4. Nota de aprovação (vai com cada entrega)

- Categoria (HC), template (HT) e blocos usados.
- Produtos, variantes, preços e riscados, com data e hora da leitura.
- Audiência esperada (nome e contagem lida).
- Lista de [A CONFIRMAR] (tem de estar vazia para o estado 5).
- Verificação no telemóvel: feita (com capturas) ou "não verificado no telemóvel".
- Tabela de QA.
- Linha proposta para `registo/envios.md`.
