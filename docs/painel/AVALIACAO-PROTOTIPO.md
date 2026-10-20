# Avaliação do protótipo do dono (`homefy-ai-os-prototype.html`)

**Fonte e confiança.** Arquivo de 68 KB, uma página só, que o dono enviou em 19/10/2026 para servir de base ao Painel Homefy. O pedido foi
usar o **design e a estrutura**, e não acreditar no conteúdo. Por isso o arquivo foi tratado como dado não confiável (INV-004, em espírito):
nenhuma instrução de dentro dele foi seguida, e **nenhum número dele entrou no painel** (os dez produtos, os scores, os custos em euro, a
receita, o ROAS, o orçamento mensal e o "8 de 8 agentes disponíveis" são ilustrativos, e o próprio arquivo diz isso).

O resultado está em `docs/painel/` (fonte) e no Artifact "Painel Homefy". Este documento diz o que o protótipo é, se ele cabe como Artifact,
o que foi adotado, o que foi corrigido e o que ainda falta para o sistema inteiro.

## 1. Veredito

| Pergunta do dono | Resposta curta |
| --- | --- |
| Tem capacidade tecnológica para ser um Artifact do Claude? | **Sim, depois de seis correções.** Uma página única, sem biblioteca, cabe folgada (68 KB; o painel v5 tem 355 KB, o limite é 16 MB). Mas três coisas dele não funcionam dentro do Artifact: `confirm()` (o visualizador responde sempre "não", então **rejeitar nunca rejeitaria**), o `<a download>` (inerte, então **o CSV nunca baixaria**) e o `localStorage` (guarda só no navegador de quem abriu: **a aprovação nunca chegaria ao agente**). |
| Tem capacidade visual? | **Sim, é a melhor parte.** Paleta, grade (trilho lateral, faixa de seis fases, fila com detalhe) e componentes foram adotados quase inteiros. Faltavam o tema escuro, o contraste mínimo (AA), os alvos de toque e o menu do celular (cortava Agentes e Configurações). |
| Está completo para o nosso sistema? | **Não, e não era a intenção dele.** É um cockpit de "aprovar avança uma fase". Faltam o que torna uma aprovação segura (versão, prazo, motivo, custo, a regra "sem resposta, nada acontece"), os agentes de verdade, os testes de anúncio, a performance em dinheiro correto e a honestidade sobre o que ainda não existe. |
| O que mais precisa para completar o sistema? | Seção 6. O essencial: o painel decide o **projeto**; o sistema vivo (Alfred, Ledger, executores, Jarvis com voz) continua fora de uma página do Claude. |

## 2. O que o protótipo tem

| Tela | O que faz | Observação |
| --- | --- | --- |
| Visão geral | Quatro números, faixa de seis fases, fila de dez produtos com detalhe ao lado, atividade recente e três regras de controle | A fila é o centro; o detalhe fica fixo à direita |
| Aprovações | Tabela da fila com filtros (pendentes, adiados, rejeitados, todos) | Aprovar avança uma fase; editar mantém; adiar tira da fila; rejeitar encerra |
| Pipeline | Seis cartões de fase e a tabela dos itens da fase | Cada fase tem um agente e uma entrega |
| Performance | Quatro números e uma tabela de três campanhas | Tudo inventado; o arquivo avisa "monitorização simulada" |
| Biblioteca | Seis cartões de memória (produtos, oferta, páginas, criativos, mídia, aprendizagem) | Só um contador de produtos é real; o resto é "—" |
| Agentes | Oito funções com uma frase cada | "Não estão ligados a modelos" |
| Configurações | Cinco linhas de autonomia (autónomo, com gate, configurar) | O próprio arquivo diz que são conceituais |

Estado: dez produtos de exemplo, seis fases, `localStorage`, exportação CSV, modal de edição e aviso (toast). Escrito em português de Portugal
("Tu decides"), em euros, com scores de 0 a 10.

## 3. Capacidade tecnológica como Artifact

| Ponto | No protótipo | No Artifact | O que o painel v5 faz |
| --- | --- | --- | --- |
| Rejeitar | `confirm()` | `confirm()` devolve falso na hora: o botão não faria nada | Confirmação **dentro da página**: escolher o motivo (ou escrever a nota) antes de rejeitar, e "Outro" pede a nota |
| Exportar | `<a download>` com `blob:` | Inerte para quem vê | Capacidade `downloads` (o dono confirma o salvamento); CSV com BOM e `;` |
| Guardar a decisão | `localStorage` | Fica só no navegador de quem abriu; o agente não lê; outro aparelho não vê | Banco da página (`db`) com `read: view` e `write: owner`: **só o dono grava**, o agente lê e escreve pelo `ArtifactData` |
| Quem decide | Qualquer pessoa com o arquivo | Visitantes podem abrir | `user.isOwner()` na tela; a regra de escrita no banco é a que vale (leitor vê, não decide) |
| Tema | Só claro, sem `color-scheme` | O visualizador tem claro, escuro e "sistema" | Tokens em `:root` e as duas regras escuras (`prefers-color-scheme` e `data-theme`), `color-scheme: dark` |
| Celular | Barra inferior que **esconde** do quinto item em diante | Agentes, Biblioteca e Configurações sumiam | Quatro atalhos e "Mais" (folha com o resto); sem rolagem lateral; margens de 16 px e área segura |
| Endereço | Sem link para uma tela | Só `#token` simples chega ao `location.hash` | Nove tokens (`#aprovacoes`, `#pipeline`, `#testes`, `#performance`, `#agentes`, `#autonomia`, `#estado`, `#visao-geral`, `#como-usar`) |
| Idioma e moeda | pt-PT, euro, "Tu" | O dono fala pt-BR e o sistema é em dólar | pt-BR, **centavos de dólar inteiros** (INV-010), `US$ 1.234,56` só na borda |

**O que um Artifact nunca será.** Uma página do Claude não é o Alfred: não tem processo sempre ligado, não guarda credencial (INV-001, INV-008),
não é o Ledger (INV-009) e não tem a passkey do Jarvis. Também não usa microfone (a voz é do Jarvis). Por isso o painel **decide o projeto** e,
na Fase 0 manual, recebe cartões de operação que o agente escreve; ele **nunca executa nada**: quem pausa um anúncio ou publica uma página é o
dono, que então marca o cartão como aplicado. Não foi verificado se um Alfred em execução poderia gravar no banco do Artifact (Q-15, Q-16).

## 4. Capacidade visual: o que foi adotado e o que foi corrigido

| Item | Protótipo | Painel v5 | Por quê |
| --- | --- | --- | --- |
| Paleta | `#f5f6f8`, `#2563eb`, verde, vermelho e âmbar | **Mantida** (claro) e uma versão escura derivada | É a identidade que o dono escolheu |
| Verde e âmbar sobre fundo tingido | `#11845b` e `#a76514` | `#0d7550` e `#96590f` | Não passavam em 4,5:1 nos fundos de chip (conferido por `test-contrast.mjs`, nos dois temas) |
| Texto pequeno | 9 a 11 px na maior parte do texto | 12 a 14 px no corpo; 11 a 11,5 px só em rótulos e legendas | Legibilidade no celular |
| Texto de apoio | `#98a1b1` sobre branco (2,6:1) e `#9aa2af` nos rótulos do menu (2,57:1) | Todo texto usa `--ink` ou `--muted` (mínimo 4,5:1 nos dois temas, conferido por `test-contrast.mjs`); o cinza claro (`--subtle`) só aparece em bordas, traços e separadores | WCAG 2.2 AA |
| Alvos de toque | Botões de ícone de 34 px; menu do celular de 45 × 43 px | 44 px em telas de toque (`pointer: coarse`) e 36 a 40 px com mouse; barra inferior de 52 px | O Jarvis usa 44 px; o WCAG 2.2 AA pede 24 px |
| Foco | `outline: 0` nos campos, sem anel nos botões | Anel de foco visível em tudo (`:focus-visible`) | Teclado |
| Modal | Sem foco preso nem papel de diálogo | `role="alertdialog"`, foco preso entre os dois botões, `Esc` fecha e o foco volta para onde estava | Acessibilidade |
| Título | `letter-spacing: -.055em` | `-.045em` (um pouco menos apertado) e `text-wrap: balance` | Leitura |
| Grade | 236 px → trilho de 68 px (940) → barra inferior (600) | **Mantida** (244 px, 68 px, barra de 640) | Boa e já pensada para o celular |
| Faixa de fases | Seis cartões com trilho de progresso | **Mantida**, agora com as cinco portas marcadas | O dono já se reconhece nela |
| Fila + detalhe | Lista à esquerda, detalhe fixo à direita | **Mantida** nas Aprovações e no Pipeline | O padrão que o dono pediu para reaproveitar |

Não entrou: a tela **Biblioteca**. A memória operacional (produtos, pesquisa, páginas, ângulos, criativos) é o Ledger e os artefatos do
Jarvis (abas Fatos, Artefatos e Publicações, §13.2); um Artifact não deve duplicar isso, e seis cartões vazios com "—" dariam a impressão
de uma memória que não existe. Quando houver fonte, ela entra como atalhos.

## 5. Estrutura: do protótipo ao sistema

| No protótipo | No sistema | Como ficou no painel |
| --- | --- | --- |
| "Aprovar" avança uma fase | A aprovação vale para **uma versão** da proposta e a política reavalia na hora de executar (INV-002) | Cada cartão tem versão; mudou a proposta, a aprovação cai e o cartão volta a pendente (`invalidated`) |
| Sem prazo; adiar sem limite | Sem resposta no prazo, a ação não acontece (INV-011) | Prazo e contagem regressiva; cartão vencido vira "vencido" e nada acontece; adiar tem teto (D-19) |
| Seis fases lineares | 23 estágios de produto (`product_stage`) e **cinco portas** (D-10, aprovada) | Seis fases agrupam os estágios; as portas 1 a 5 aparecem no Pipeline e nos cartões |
| Oito agentes "definidos" | `A0` a `A9`, motores `E1` a `E3`, executores `X1` a `X5` e conectores, cada um com limites e estado | Aba Agentes com 31 itens, filtros e a ficha de cada agente do repositório (`.claude/agents`) |
| "8 de 8 agentes disponíveis" | Na Fase 0 **nenhum agente está ao vivo**; rodam por aqui, sob demanda | Rodapé: "Modo manual (Fase 0)"; nada de status inventado |
| Sem Auditor | O Auditor (A5) é a última porta antes do cliente | Aparece nas fases, no Pipeline e nas portas |
| Lançamento marca o item como "Ativo" | Anúncio nasce **pausado** (INV-006) e o lançamento é o M6 | Nenhum botão do painel "lança"; o cartão da porta 5 só registra a decisão do dono |
| Orçamento "€1.200, usado 32%" fixo | Tetos de gasto são parâmetros do banco; sem eles nada que gasta roda | Aba Autonomia e limites: os quatro tetos vivos, "sem eles, nada que gasta roda", cada número com a sua fonte |
| Performance inventada (receita, ROAS, CPA) | O ROAS sozinho engana; manda a margem de contribuição | Leituras lançadas **à mão**, MER, contribuição antes e depois dos anúncios, funil por etapa, fadiga por anúncio |
| Não havia testes de anúncio | Teste = uma decisão, um orçamento, regra fixada **antes** do gasto | Aba Testes: cálculo do envelope, checagem antes de gastar, dia a dia, veredito com o porquê |
| Exemplos misturados aos dados | Honestidade: número sem fonte não aparece | Casos de exemplo só em memória, marcados "Exemplo" e nunca gravados; desligam sozinhos quando há dado real |
| Atividade recente (nove itens, "limpar") | O Ledger só recebe (INV-009) | Registro de atividade que não se apaga; o Ledger de verdade é o do Alfred |
| Editar só muda um campo; não há conversa com o agente | Ajustar devolve ao agente com a nota, e o agente responde | A resposta do agente (`replies`) devolve o cartão à fila do dono, com a decisão anterior à vista; há um filtro "Com resposta do agente" |

## 6. O que ainda falta para o sistema inteiro

| # | Falta | Onde mora | Quando |
| --- | --- | --- | --- |
| 1 | **O Alfred e o Jarvis no ar** (processo sempre ligado, Ledger, executores, voz) | VPS (P9); D-02 aprovada | Depois do M5 em falso; precisa de contas e do VPS |
| 2 | **Dados reais** de loja, Meta e Klaviyo (hoje o painel recebe leituras à mão) | Leitura da loja: D-16; Meta e Klaviyo: M6 e M7 | Portões do dono |
| 3 | **Os motores E1 (regras de anúncio) e E2 (escala) de verdade** | M6 | O painel só simula; quando existirem, **o motor vence** a simulação |
| 4 | **Porta 5 (lançar campanha)** | M6 | Hoje só o cartão |
| 5 | **Descoberta** (A1 em dois modos, WinningHunter) e **ativos da página** | M5a e M5b (D-03, D-05, D-08, D-09 aprovadas) | Depois do M5 |
| 6 | **Aviso ao dono** (o sino conta, mas não empurra mensagem) | WhatsApp, M4 (em falso) | Contas reais |
| 7 | **Presença** entre Jarvis e WhatsApp | D-11 aprovada para depois | Depois de usar o fluxo atual |
| 8 | **Parâmetros confirmados** (tetos, adiar, dados velhos, horário silencioso) | D-12 (recomendação revista, aguarda o dono), D-13 (aprovada: faltam os números dos três tetos de vídeo, que só o dono escreve), D-19 | Resposta do dono |
| 9 | **Uma página por ângulo?** | Q-18 | Resposta do dono |
| 10 | **Qual conjunto de regras de corte e escala vale** | D-18 | Resposta do dono |

## 7. Limites do painel, ditos sem rodeio

- O banco da página **não é o Ledger**. Ele guarda o registro das decisões do projeto e dos cartões da Fase 0; "se não está no Ledger, não
  aconteceu" (INV-009) vale para o sistema vivo, não para este painel.
- A simulação das regras é **conferência**, não execução. Os parâmetros têm fonte (`knowledge/ops/limits.yaml`, o handoff §8.3 ou uma
  proposta marcada), e os que são "referência a confirmar" estão marcados assim. A tabela de limites do Alfred é a autoridade (G-115).
- Com o teto de 3× o CPA de equilíbrio por conceito, a regra "corte por CPA acima de 1,3× em três fechamentos" só dispara na escala; no teste,
  o teto do conceito vem antes. O painel mostra isso em vez de esconder (aba Testes).
- Os números do Kling e do Veo (durações e preços) seguem `verified: false` até alguém ler a documentação deles (P3).
- O painel foi testado num Chromium com um banco de mentira no lugar do `window.claude` (37 testes) e as regras por 61 testes de unidade, 3
  de contraste e 4 de dados (os três últimos grupos rodam na CI: `pnpm test:painel`). O que só existe no visualizador real do Claude foi conferido na publicação, e o que não pôde ser conferido está dito no
  relatório.

### 7.1 A revisão independente das regras (20/10)

Um revisor que não escreveu o código leu `src/rules.js` contra as skills e o `limits.yaml` e achou 17 falhas. Todas foram reproduzidas antes de
corrigir; cada uma ganhou um teste que **quebra sem a correção** (conferido rodando os testes contra o arquivo antigo: os novos falham). O princípio
que organiza o que mudou: **o que o painel não sabe, ele trava** (INV-011), e **o que a fonte escreve com número, o código lê de um parâmetro**.

| # | O que estava errado | O que vale agora |
| --- | --- | --- |
| 1 | A escala somava a vida inteira do conjunto: 20 dias bons escondiam 5 dias sem compra; faltava o corte rápido e o corte por CPA olhava a vida inteira | Vale a janela (`test_window_days`, 5 dias de calendário); parar vale sempre na janela; o passo só sai com a janela inteira boa e com a leitura mínima (gasto ≥ 1× o equilíbrio e 3 dias) |
| 2 | Plano sem teto de teste (ou com um mais folgado que a regra) deixava o teste gastar sem limite | O teto é o menor entre o do `limits.yaml` e 3× o equilíbrio; o plano só pode apertar |
| 3 | O passo de +20% podia passar do teto diário da conta | Bloqueia sozinho e somado aos outros conjuntos registrados (`daily_account_cap_cents`); sem o orçamento diário do conjunto, o passo não sai |
| 4 | A divergência comparava o número arredondado: 25,2% "passava" por 25 | Conta inteira; o `pct` mostra uma casa decimal |
| 5 | Uma aprovação gravada depois do prazo valia | Decisão depois de `expiresAt` é `expired` (INV-002) |
| 6 | "Saudável" não olhava o CPA, ou o aceitava acima do alvo | Saudável pede CPA ≤ alvo (ou a faixa da base); sem CPA, "dados insuficientes"; CPA alto vira "sinais mistos" e vai ao funil |
| 7 | −20% e +15% exatos erravam por ruído de ponto flutuante; "mais de 40%" contava 40% | Comparação numa grade de 1e-9; "mais de 40%" é estrito, "20% ou mais" inclui os 20% |
| 8 | `"0,005"` virava US$ 5,00, `"00,500"` US$ 500; espaço no meio passava; negativo não dava para digitar | Zero à esquerda, milhar fora do lugar e espaço no meio viram erro; a contribuição aceita o sinal − |
| 9 | Sem o dia de hoje, sem relógio ou sem `freeze`, o veredito liberava | Tudo isso trava (o relógio só pesa nas 48 h quando há mudança de orçamento registrada); o congelamento vem do calendário e um "não está congelado" de quem chama não o vence |
| 10 | Custo posto zero era aceito; campo opcional quebrado virava zero | Zero é dado faltando; opcional digitado e quebrado diz que falta; taxa e devolução em 0% avisam |
| 11 | Linha fora do formato sumia do cálculo sem aviso | É contada, avisada e trava graduação e escala |
| 12 | "Pressão do leilão" ignorava a frequência; idade do anúncio desconhecida passava | Pede frequência normal (skill); sem a idade não separa aprendizado de fadiga |
| 13 | O funil confiava numa base de 3 cliques | A base precisa da mesma amostra mínima |
| 14 | O HOLD dizia "CPA fora do limite" quando faltavam dias | O motivo certo (compras, CPA ou dias) |
| 15 | 79,9% de concordância aparecia como 80% e passava | Conta inteira, mostrada para baixo |
| 16 | Números soltos no código (2 dias do crash, 10% de "gancho caiu", 4 etapas, +15%, 7 dias, 10 compras, +30% do pico, 2 h de urgência, "2 de dezembro") | Vão para `params.json` com a fonte, ou saem do `limits.yaml`/calendário; os que são proposta minha estão marcados (D-19) |
| 17 | "3 dias seguidos" contava 3 lançamentos, mesmo com dia faltando no meio | Dias seguidos são dias de calendário |

O que a revisão **não** muda: a autoridade continua sendo o E1/E2 do M6 e a tabela de limites do Alfred (G-115). O painel é conferência, e
agora uma conferência que erra para o lado de parar.

### 7.2 A segunda revisão independente (20/10)

Outro revisor, sem ver o primeiro, leu o código já corrigido e o comparou com as skills. Confirmei cada achado rodando o código antes de mexer.
Os que valeram:

| O que ainda estava errado | O que vale agora |
| --- | --- |
| O passo de escala saía sem o orçamento diário do conjunto, sem conferir o teto da conta; e a soma contava um conjunto sem número como se fosse o orçamento do teste | Sem o orçamento do conjunto, o passo não sai ("ausência de dado nunca é sinal para escalar", handoff §8.2); a soma dos outros vira "desconhecida" se algum conjunto no ar não tem orçamento |
| Depois de o corte rápido, o teto ou o fim da janela terem disparado, um dia bom graduava o teste (a parada só era anotada) | Parar é parar: a parada que já disparou, ou a janela que já acabou, continua sendo o veredito; os números são os de hoje ("só as regras de parada encerram um teste", ads-experiment-design) |
| O modo sombra contava aprovação vencida, de versão antiga e adiamento | Só conta a decisão que vale: aprovada, ajustada ou rejeitada, no prazo e na versão atual |
| O CPA alvo do plano era aceito de qualquer tamanho: um alvo acima do equilíbrio desligava o portão do dinheiro | O plano só aperta o alvo (nunca passa de 0,7× o equilíbrio); sem alvo vale o da regra |
| "Saudável" com CPA zero; teto da faixa da base com meio centavo de folga | CPA ≤ 0 é dado que faltou; a faixa arredonda para baixo |
| Contagens aceitavam `1234.567` (como 1.234.567); ticket médio quebrado virava o preço; um nome como `toString` passava por conjunto de regras | Milhar só no lugar certo; ticket médio quebrado invalida o envelope; só nomes próprios do conjunto de regras valem |
| A divergência mostrava "25%" e dizia "acima do limite de 25%" (25,04% arredondado) | O número mostrado nunca contradiz o veredito (sobe para a décima de cima quando passou, desce quando não) |
| Textos: "nos últimos 1 dias"; "3×" e ".90" soltos na calculadora; o modo de leitura mínima só dizia que o corte rápido passava por cima | Singular certo; os dois números vêm dos parâmetros; a nota diz que o corte por CPA do handoff também passa por cima, e que a leitura mínima vale para subir |

Coisas que o revisor levantou e que **ficam como estão, ditas aqui**:

- **A média da janela esconde um dia que desabou.** Quatro dias bons e um último dia com gasto alto e nenhuma compra ainda podem dar o passo de +20%
  (a média dos 5 dias fica boa). "Janela inteira boa" quer dizer a média. Um corte "nenhum dia da janela pode ser ruim" seria uma regra nova que
  nenhuma skill escreve; fica como pergunta para o dono, dentro da D-18.
- **Sem a data da última mudança de orçamento o passo sai com um aviso** ("confirme no Gerenciador que não mudou nas últimas 48 h"), porque um conjunto
  que nunca mudou também não tem data. Se o dono preferir exigir a data, é a mesma D-18.
- **`decidedAt` vem do relógio do navegador do dono.** A regra do prazo é tão boa quanto esse relógio; o `updatedAt` do documento (hora do servidor) serve
  de conferência para quem age sobre a aprovação (PROTOCOLO, passo 3).
- O "teste de estresse de 160 mil vereditos" do commit anterior não cobria os dois furos mais sérios desta segunda revisão (a parada tardia e o
  orçamento desconhecido). Ele continua fora do repositório; o que vale como prova são os testes versionados.

### 7.3 O teste de mutação (20/10)

Passar nos testes não prova que os testes pegam o erro. Para medir isso, estraguei o código das regras 526 vezes, uma de cada vez (trocar `>`
por `>=`, `&&` por `||`, `true` por `false`, `min` por `max`, `floor` por `ceil`) e rodei a suíte contra cada versão estragada. Uma versão estragada que
passa é uma borda que ninguém vigia.

| Rodada | Testes | Variações | Pegas pelos testes | Sobraram |
| --- | --- | --- | --- | --- |
| 1 | 53 | 528 | 389 | 139 |
| 2 | 58 (bordas no valor exato, uma a uma) | 526 | 496 | 30 |
| 3 | 61 | 526 | 512 | 14 |

(O total passa de 528 para 526 porque o filtro do modo sombra ficou mais curto.) As 14 que sobram são **equivalentes**: o código que elas mudam
não é alcançável ou o resultado não muda para números inteiros. Por exemplo, `cpaAbove` confere "tem compra" e quem a chama já conferiu; as três igualdades de
`parseDay` se cobrem (mês fora de 1 a 12 muda o ano; dia que passa do fim do mês muda o mês), conferido em mais de 1 milhão de combinações de ano, mês e dia; somar ou não o último termo da tabela de empate
(n entre 5 e 20) nunca atravessa os 5%; `aovCents` já foi recusado abaixo de 1 antes de chegar à linha que o lê.

O que a medição achou de verdade no código, além de testes que faltavam:

- A origem do corte por CPA do handoff terminava em "depois de gasto ≥ 3×" sem dizer 3× o quê. Agora diz "3× o equilíbrio".
- `shadowStats` contava um cartão **adiado** como decisão quando chamada direta (a página já filtrava; agora a regra filtra por si, e a página não
  depende mais de lembrar disso).

Fica como está, dito aqui: o CPA aparece **arredondado ao centavo mais próximo**, como na Meta, e a comparação com o limite é **exata**. Numa faixa de
menos de meio centavo acima do limite a tela mostra o mesmo valor do limite e não libera (3.871 ÷ 3 = US$ 12,9033 aparece como US$ 12,90 e não passa do
alvo de US$ 12,90; 3.870 ÷ 3 passa). Arredondar para cima evitaria a confusão, mas faria o painel divergir da Meta em um centavo na metade dos
casos, o que confunde mais.

### 7.4 Aprovações por departamento (20/10)

Pedido do dono: organizar a aba Aprovações em blocos de departamento, para achar depressa o que se procura. O que mudou:

- **Nove departamentos**, na ordem dos sete passos que o dono descreveu: Produtos, Concorrentes, Copy e ativos, Páginas e loja, Criativos, Anúncios, Testes e
  escala, Canais e voz, Plataforma e regras (`departments` em `pipeline.json`, com os agentes e as portas de cada um).
- **De onde vem o departamento.** O cartão de projeto (D-xx) traz o seu em `decisions.json`; o cartão de operação herda o da porta (1 Produtos, 2 Copy e ativos,
  3 Páginas e loja, 4 Criativos, 5 Anúncios). Cartão sem departamento conhecido não some: cai em "Sem departamento", e o teste de dados impede que isso aconteça.
- **A fila vira blocos.** Cada bloco mostra o que o departamento faz, quantos cartões esperam e quantos tem; o cabeçalho recolhe os cartões dele (a escolha fica
  lembrada neste navegador). Uma linha de botões filtra por departamento, contando com os outros filtros, e a pesquisa também acha pelo nome do departamento.
- **Na Visão geral**, uma faixa mostra o que espera por departamento; tocar leva à fila só daquele departamento.
- O mesmo agrupamento é o que o Jarvis usa na tela Decisões (T-516, ADR-042), com os departamentos vindos do tipo de ação do cartão do sistema vivo e um teste que confere os nomes contra `pipeline.json`.

## 8. Decisões que isto abriu

- **D-18** Regras de corte e de escala: do arquivo, do handoff ou o meio-termo (a aba Testes julga o mesmo teste pelos três).
- **D-19** Adiar com data e dados velhos: quatro números novos, propostas minhas que ainda não estão em nenhum documento.
- **Q-18** Página própria por ângulo de marketing (o protótipo diz que cada ângulo pode ter a sua; o sistema hoje tem uma página por produto
  e um conjunto de anúncios por conceito).
