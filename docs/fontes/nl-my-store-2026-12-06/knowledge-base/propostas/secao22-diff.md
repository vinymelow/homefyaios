# Proposta: secção 22 → docs da KB (04/12/2026)
Nada foi gravado. Só método; nenhum dado da Piranha entra.

## 1. qa/checklist.md (v1 → v1.1)

**Cabeçalho:** `versao: 1` → `versao: 1.1`, `data: 03/12/2026` → `04/12/2026`.

**§2 Estados** (linha 4 e linha 6):
- 4 Tecnicamente validada: "...links abertos; preços lidos hoje" + `; preview text do HTML = o da campanha; larguras verificadas no telemóvel ou marcadas "não verificado no telemóvel"`
- 6 Pronta para envio: "...audiência confirmada; só o Vinycius agenda" + `; audiência conferida contra envio/configuracao.md §2`

**§3 Factos e copy** (+1 linha):
| F10 | "Back in stock", "available now" ou "ships today" só com disponibilidade confirmada no dia (Shopify ou fornecedor); senão "coming soon", e assunto, hero e faixa mudam com ele | Disponibilidade lida e datada na nota |
Mais: F1 ganha no fim "Contradição entre fontes (stock, preço, certificação) dita na resposta com o local exato; nunca resolvida em silêncio".

**§3 HTML e visual** (+3 linhas):
| H10 | Cada bloco sem imagem à largura toda (texto, ficha, barra, rodapé) termina com linha de imagem transparente 600 × 1, alojada na conta Klaviyo da Homefy | Pesquisa no HTML; URL em biblioteca/imagens.md. Enquanto a imagem não existir na biblioteca: "Não verificável" |
| H11 | Teste enviado ao telemóvel e visto na app do Gmail (iPhone se possível); o render do navegador não apanha defeitos de largura | Capturas do teste; sem elas a nota diz "não verificado no telemóvel" |
| H12 | Frase escondida de pré-visualização no HTML = preview text da campanha; se um muda, o outro também | As duas frases lado a lado |

**§3 Klaviyo** — K5 passa a: "Audiência = a definida para o objetivo em envio/configuracao.md §2 e confirmada pelo Vinycius; ao clonar uma campanha, a audiência foi trocada e relida | Leitura da campanha + nome da audiência na nota".

**§4 Nota de aprovação** (+2 itens): "Audiência esperada (nome e contagem)." e "Verificação no telemóvel: feita (com capturas) ou 'não verificado no telemóvel'."

## 2. envio/configuracao.md (v1 → v1.1)

**Cabeçalho:** versao 1.1, data 04/12/2026.

**§2 Listas e audiências**, depois do parágrafo "Audiências:" acrescentar:
> **Audiência fixa por objetivo.** Cada objetivo de envio tem a sua audiência (tabela em `envio/audiencias.md` §4). A nota de aprovação diz sempre qual é a esperada e a contagem lida. Ao clonar uma campanha ou flow, a audiência tem de ser trocada e relida depois da escrita (P4). Nunca reutilizar a audiência do original sem conferir.

(Sem mudar §4, §5 nem factos de envio.)

## 3. protocolos/shopify.md (v1 → v1.1)

**Cabeçalho:** versao 1.1, data 04/12/2026.

**§6 Nomes e campos**, depois da linha "Stock:" acrescentar:
> - **Disponibilidade nos emails.** "Back in stock", "available now" e "ships today" só com a disponibilidade confirmada no dia, no Shopify (`availableForSale`) ou no fornecedor. Se o produto ainda não está disponível, o copy diz "coming soon" e o assunto, o hero e a faixa mudam com ele; nunca se escreve primeiro e se corrige depois.
> - **Fontes que se contradizem** (stock, preço, certificação): dizer na resposta, com o local exato de cada uma; nunca resolver em silêncio.

## 4. claude/mapa-do-sistema.md (v1 → v1.1)

**§5 Plano da Leva 3**, nova subsecção no fim:
> ### Regras da secção 22 pendentes para docs da Leva 3 (anotadas a 04/12/2026)
> | Regra (método) | Doc destino | Estado |
> | --- | --- | --- |
> | Imagem transparente 600 × 1 em cada bloco sem imagem à largura toda; subir à biblioteca Klaviyo da Homefy e registar o URL em `biblioteca/imagens.md` | `biblioteca/blocos.md` + `biblioteca/imagens.md` | Pendente: a imagem ainda não existe na conta |
> | Texto com foto em 3 formatos: foto + lista (foto a 70%, texto centrado, um item por linha a 375 px), foto + ficha, duas colunas só até 3 itens de 2 a 4 palavras | `biblioteca/blocos.md` | Pendente |
> | Task-modelo no ClickUp (campos, descrição fixa, anexos com nomes fixos, estados), versão simples | `protocolos/clickup.md` | Pendente (ClickUp ligado não é da Homefy) |
> | Imagens e GIFs: o Klaviyo só importa por URL público; biblioteca fixa subida uma vez, nomes fixos | `protocolos/klaviyo.md` (e `biblioteca/imagens.md` já cobre as imagens) | Pendente |
> | Reler a versão atual do template antes de cada escrita (o Vinycius pode ter gravado depois) | `protocolos/klaviyo.md` | Pendente |

**§1 Estado da KB**, linha Leva 3: acrescentar "; regras da secção 22 pendentes em §5".

## 5. registo/decisoes.md (v1 → v1.1) — 4 linhas novas no topo da tabela

| D27 | 04/12/2026 | Regras da secção 22 destinadas a docs da Leva 3 (blocos, ClickUp, Klaviyo) ficam anotadas como pendentes no mapa | Vinycius | Chat 04/12 | `claude/mapa-do-sistema.md` §5 |
| D26 | 04/12/2026 | Disponibilidade confirmada no dia para "back in stock"/"available now"/"ships today"; senão "coming soon" com assunto, hero e faixa alinhados; contradições entre fontes ditas, nunca resolvidas em silêncio | Vinycius (secção 22, instruções v1.1) | Chat 04/12 | `protocolos/shopify.md` §6; `qa/checklist.md` F1, F10 |
| D25 | 04/12/2026 | Audiência fixa por objetivo, escrita na nota de aprovação; ao clonar, trocar e reler | Idem | Chat 04/12 | `envio/configuracao.md` §2; `qa/checklist.md` K5, §2, §4 |
| D24 | 04/12/2026 | QA: teste obrigatório no telemóvel (Gmail), linha 600 × 1 nos blocos sem imagem à largura toda, preview text do HTML igual ao da campanha | Idem | Chat 04/12 | `qa/checklist.md` H10 a H12, §2, §4 |

Aviso: H10 fica "Não verificável" até a imagem 600 × 1 existir na conta Klaviyo da Homefy (nada da Piranha é reutilizado).
