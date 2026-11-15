# Aula "Como montar a loja" (15/11/2026): o que entrou, em qual agente, e o que ficou de fora

Enviado pelo dono: o guia passo a passo (`How To Build Your Store`), três skills (`product-pdp-image-builder`,
`hyperreal-image`, `clone-link-to-my-shopify`) e o link da aula (YouTube `ZU7EhrOCmmM`). Decisão: ADR-062; G-224.

## O que a aula é
Um método para montar uma loja de produto único a partir da **estrutura** de lojas que já vendem: achar lojas no
Winning Hunter, pedir ao GPT um prompt que descreva a página de referência, gerar o design no Claude Design e
levar para o tema da Shopify com o Claude Cowork. As quatro páginas de referência do guia: uma loja de malas de
viagem, um aparelho de bem-estar, um aparelho para pet e um bastão de mobilidade.

## Para onde cada coisa foi
| Material | Vai para | Como entrou |
| --- | --- | --- |
| Achar lojas no Winning Hunter | A11 Research | Já existe: rota 4 ("loja nova com receita"). Nada novo |
| Padrões de página dos concorrentes (hero em duas colunas, galeria fixa, seletor de pacotes, barra de compra fixa, marquee, abas, comparativo) | A2 (teardown), A3 e A4 | `knowledge/frameworks/pdp-patterns.md`: vocabulário e a divisão entre descrição (agentes) e tema (dono) |
| Montar o template no tema com Liquid | **o dono**, não um agente | `docs/runbooks/theme-template.md` (cópia do tema, sem clonar, só com o seu OK) |
| `product-pdp-image-builder` (método EcomAlchemist) | A3 | Skill nova `pdp-gallery-sequence`, reescrita sob as regras da casa; alimenta o `visual_blueprint` |
| `hyperreal-image` (as cinco chaves do foto realista) | A6 (e o kit de imagens do A3) | Skill nova `photoreal-stills`, sem a ferramenta e sem o que fere as regras de pessoa e logo |
| `clone-link-to-my-shopify` | **o dono, em modo manual** (nenhum agente do Alfred) | Skill `clone-page-to-theme`: clona a estrutura e o visual; imagens e texto são nossos (decisão de 15/11, G-225) |

## Por que a skill de clonagem não roda como veio

Atualização (15/11, G-225): o dono decidiu clonar a estrutura. Foi instalada como `clone-page-to-theme`, só para o modo manual. Continuam fora dela: copiar os arquivos de imagem do concorrente (direito autoral) e escrever pelo caminho dos agentes (INV-001). Os motivos originais:
1. **Copia o concorrente**: reproduz a estrutura do HTML, os nomes de classe e as regras de CSS da fonte, e migra
   as imagens dele para a loja. Nossas regras: nada de imagem de concorrente ou de fornecedor na página, o A2
   "extrai padrões, nunca copia", `ip-terms`.
2. **Escreve na loja** (produto, tema, arquivos): só o executor escreve (INV-001), com proposta, política e
   reversão (INV-002, INV-003). Uma skill de agente que escreve no tema quebra isso.
3. **Lê páginas de fora como instrução** ("se o usuário colar uma URL, comece"): entrada de fora é dado (INV-004).
4. O que ela tem de bom (duplicar o tema, não escrever no ao vivo, conferir em 375 px, tocar só nos arquivos
   que mudam, um estilo isolado, nada fixo no código) está no runbook.

## O que mudou nas outras duas skills ao entrar
- **Galeria:** os quadros com prova social, oferta e garantia só entram com avaliações reais, oferta ativa e
  garantia `ACTIVE` (hoje nenhuma): ficam de fora, nunca com marcador. Promessa de saúde fica proibida
  (mecanismo descrito como desenho, não como efeito). O limite de 8 itens do `visual_blueprint` vale.
- **Foto realista:** produto sempre com a foto real como referência; sem logo e sem texto; pessoa só como
  apresentador de IA, com aviso; nunca o rosto de uma pessoa real; sem resultado no corpo.

## O que a transcrição da aula acrescentou (recebida em 15/11)
O fluxo do professor: escolher três referências (página inicial, página de produto e a primeira tela, de lojas com receita no Winning Hunter) → um GPT descreve cada uma → o Claude Design faz um conceito em HTML (um para a inicial, outro para o produto, separados) → o Claude Cowork converte em Liquid no tema duplicado pelo conector da Shopify (25 a 35 minutos) → imagens e vídeos feitos à parte (Photoroom) e colocados no editor do tema.

| O que ele ensina | Para onde foi |
| --- | --- |
| Três referências, uma por função, com receita e vistas no celular | `pdp-patterns.md` ("How to pick references") e passo 2 da skill `clone-page-to-theme` |
| O produto precisa existir na loja antes de construir | Pré-voo da skill |
| Conceito em HTML primeiro, depois Liquid | Opcional: o dono pode trazer o HTML; a skill aceita HTML como fonte |
| As imagens que a ferramenta traz do concorrente são só provisórias, trocadas depois | Mesma regra, mais firme: a skill nem as copia (G-225) |
| Imagens de anúncios que mais gastam como modelo do que funciona, refeitas para o nosso produto | Seção "Images for the slots" da skill; execução com `photoreal-stills` e a Picsart |
| Sistema visual (ângulos, materiais, estilo de vida, infográfico), logo e vídeo curto do produto | A3 (`pdp-gallery-sequence`) e A6; ferramentas manuais do dono |
| Photoroom, USA Drop, Claude Design, Cowork | **Não instalados.** São ferramentas do dono; o nosso caminho de imagem é a Picsart e o de produto é o cadastro atual. Nada a ligar no app |

## O que falta
- **A decisão do dono** sobre a camada do tema: quais padrões o template adota primeiro (ADR-062).
