/* ============================================================================================================
 * Estado do projeto e Como usar.
 * ========================================================================================================== */
const MILESTONES = [['M0', 'Fundação', 'done'], ['M1', 'Catálogo', 'done'], ['M2', 'Product Engine', 'done'], ['M3', 'Publicação', 'done'], ['M4', 'WhatsApp e voz', 'done'], ['M5', 'Criativos UGC', 'done'], ['M5a', 'Descoberta', 'done'], ['M5b', 'Ativos da página', 'done'], ['M6', 'Anúncios', 'done'], ['M7', 'Cofre e retro', 'now'], ['M8', 'Operações', 'todo']];
const M5_STEPS = [
  ['a', 'Conceito', 'ADR-041 e as reconciliações G-101 a G-139, com as perguntas para você em Q-13 a Q-17.', 'done'],
  ['b', 'Contratos', 'Brief do A6, proposta de vídeo, eventos e os três tetos (por vídeo, por dia e por produto).', 'done'],
  ['c', 'Banco de dados', 'Tabelas de criativos e de revisões, privilégios por coluna e transições de estado por papel.', 'done'],
  ['d', 'Provedor de vídeo e armazenamento', 'Kling e Veo, um provedor falso de rede, o R2 e um R2 falso, e a sonda que lê o MP4.', 'done'],
  ['e', 'Política e executor de vídeo', 'O gasto só sai dentro dos três tetos; o executor é assíncrono, idempotente e nunca apaga arquivo.', 'done'],
  ['f', 'O A6 e o playbook', 'Brief, auditoria do roteiro, cartão da rodada, produção e revisão, em cinco conceitos por três ganchos.', 'done'],
  ['g', 'Checagens e Auditor por vídeo', 'Onze checagens automáticas, o Auditor em cada vídeo e a revisão por amostragem.', 'done'],
  ['h', 'API de criativos', 'Lista, detalhe, resumo, relatório por provedor, o proxy do vídeo e a revisão do dono.', 'done'],
  ['i', 'Telas do Jarvis', 'A matriz de vídeos por produto, o modo revisão só com o teclado, o painel dos três tetos e o pedido de criativos.', 'done'],
  ['j', 'Infraestrutura', 'Provedor e R2 falsos no Docker Compose e na pilha de testes, segredos e o guia de operação.', 'done'],
  ['k', 'Porta 4: o cartão antes do vídeo', 'Um cartão por rodada com os conceitos e roteiros que o Auditor aprovou, antes de gerar qualquer vídeo (D-10, T-515). Sem resposta no prazo, nada é gerado.', 'done'],
  ['l', 'Aceite em falso', '30 vídeos para 2 produtos, 80% passando nas checagens e o custo por vídeo aprovado medido (US$ 1,0957, abaixo do teto de US$ 1,50 do teste), nas duas pilhas.', 'done'],
  ['m', 'Comparação com contas reais', 'Dez vídeos por provedor, com a licença comercial lida e os tetos definidos.', 'owner'],
];

const M5A_STEPS = [
  ['517', 'Conceito', 'ADR-044, a reconciliação e os nomes de contrato escritos antes do código.', 'done'],
  ['518', 'Contrato', 'IntelBrief v2 (de onde veio, quando, o modo) e o estado NEEDS_DATA para o que falta dado.', 'done'],
  ['519', 'Banco de dados', 'O estágio NEEDS_DATA no banco e no contrato (as tabelas de lote e candidato vão com o lote).', 'done'],
  ['520', 'WinningHunter falso', 'O conector só de leitura (buscas e créditos), falso de rede, com caso de injeção no teste.', 'done'],
  ['521', 'A1 em dois modos', 'O link como hoje; o novo modo recebe candidatos, deduplica e marca o que falta dado.', 'done'],
  ['522', 'Lote semanal e comando', 'Todo domingo (e quando você pedir) o lote busca sob o teto, monta o dossiê de cada candidato e o A1 recomenda os 10 melhores. Sem crédito, entrega o lote menor com o motivo.', 'done'],
  ['523', 'Precedência dos portões', 'Conformidade primeiro, depois dado faltando, depois a nota: a nota alta nunca pula a trava.', 'done'],
  ['524', 'Porta dos concorrentes', 'O cartão com a lista; a extração só roda nos que você marcar; imagem de concorrente só como referência (D-20). Seis portas no total.', 'done'],
  ['525', 'Tela Descoberta', 'O lote ordenado com motivos e evidências, e os cartões pelo mesmo motor do Jarvis, WhatsApp e voz.', 'done'],
  ['527', 'Regras e métricas', 'A seção nova do painel: filtros do Winning Hunter, regras de anúncio e tetos de imagem e vídeo (página e anúncios). Tudo em branco até você definir.', 'done'],
  ['528', 'Escolher candidatos (porta 1)', 'Você marca na tela Descoberta quais candidatos seguem (e o custo, se souber): cada um vira um produto e abre o fluxo de venda. Escolher duas vezes é recusado.', 'done'],
  ['526', 'Aceite em falso', 'Os sete critérios do handoff §6, contra o WinningHunter falso, nas duas pilhas (a Compose passou no GitHub em 22/10).', 'done'],
];

const M7_STEPS = [
  ['T-701', 'Cofre: contratos, banco e cifra', 'Cada chave é cifrada para o processo que a usa; a API só consegue cifrar e nunca ler de volta. Revogar é uma linha nova, nada se apaga.', 'done'],
  ['T-705', 'Tela Conexões', 'No Jarvis (menu Sistema): um campo por chave, com a passkey; mostra só os 4 últimos caracteres. Você só vai usar quando a construção terminar.', 'done'],
  ['T-706', 'Os processos leem do cofre', 'O cofre vale mais que a variável de ambiente; chave revogada derruba a integração.', 'done'],
  ['T-707', 'Testar conexão', 'Uma chamada só de leitura (Shopify e Meta) que diz se a chave funciona. Os outros serviços ganham o teste quando houver uma chamada de leitura.', 'done'],
  ['T-708', 'Aceite do cofre', 'Conectar, girar, testar e revogar pela tela, com o segredo ausente de rede, página, console, Ledger e logs. Passou na Compose.', 'done'],
  ['T-709', 'Retro semanal do A8', 'Toda segunda de madrugada o analista explica a semana (segunda a domingo): margem em centavos, comparação com a anterior, o que ele não viu e experimentos propostos. Aparece no briefing de segunda e no topo de Anúncios.', 'done'],
  ['T-714', 'Lições do A8', 'Uma lição só nasce de um experimento ENCERRADO com resultado. Ainda não existe a tabela de experimentos, então o A8 não grava lição nenhuma.', 'blocked'],
  ['Fim', 'Nível 3: pausar, ajustar orçamento, criar campanha', 'Adiado (G-178): as regras de cada ação serão definidas na revisão de cada agente, depois de tudo construído.', 'later'],
  ['T-720', 'A9: os e-mails do Klaviyo', 'O redator escreve 4 fluxos em inglês, para EUA, Canadá, Reino Unido, Nova Zelândia e Austrália: boas-vindas com acesso antecipado, checkout abandonado, pós-compra com pedido de avaliação e reconquista. Sem desconto, prazo ou urgência que não exista de verdade. Nada é enviado.', 'done'],
  ['T-724', 'Tela E-mail no Jarvis', 'Você pede o rascunho, copia assunto, corpo e texto simples e marca "colei no Klaviyo". Quem cria no Klaviyo é você, à mão.', 'done'],
  ['Próx.', 'Klaviyo de verdade', 'O Alfred criar o rascunho direto no Klaviyo e a retro ler a receita de e-mail. Só na fase de conexão.', 'todo'],
  ['Depois', 'SMS e campanhas de Black Friday e Cyber Monday', 'Adiado por você (23/10): primeiro ver o sistema pronto e revisar cada agente.', 'later'],
];

/* Os sete passos do dono (D-17, 20/10) e onde cada um está. A avaliação completa está em docs/AVALIACAO-DO-PROJETO.md. */
const SEVEN_STEPS = [
  ['1', 'Garimpar produtos', 'O A1 analisa o link que você manda (em falso). Todo domingo o lote procura produtos, o A1 recomenda os melhores e você escolhe na tela Descoberta (porta 1), tudo contra uma fonte falsa. Falta a conta e o crédito do WinningHunter, que são seus.', 'M5a em falso', 's-ok'],
  ['2', 'Links dos concorrentes', 'O A2 lista quem anuncia, você marca quais seguir (porta 2) e só esses são lidos, em falso. Falta a Apify de verdade.', 'pronto em falso', 's-ok'],
  ['3', 'Ativos e copy', 'A copy presa a fatos funciona em falso. As imagens da página (M5b) já são geradas em falso, dentro dos seus tetos, de uma foto real do produto; você marca quais entram e vê todas, com download, na Biblioteca. Falta: o A4 embutir a imagem na página (pede a sua decisão sobre subir para a Shopify) e o provedor de verdade (licença P-09).', 'M5b em falso', 's-ok'],
  ['4', 'Página de venda e home', 'Publicação com cópia de segurança e reversão contra a loja falsa. Página por ângulo (D-21) e home (D-23) esperam você.', 'em falso', 's-ok'],
  ['5', 'Criativos UGC por ângulo', 'T-501 a T-513 e a porta 4 (T-515) aceitos em falso, nas duas pilhas. Vídeo de verdade só com provedor, licença e tetos (T-514, portão seu).', 'M5 em falso', 's-ok'],
  ['6', 'Campanhas de anúncio', 'O A7 monta o plano de teste dentro do orçamento, você aprova o cartão e o X2 cria tudo PAUSADO na Meta falsa; a ingestão traz os números a cada 3 horas. Nada é ativado. Falta a conta da Meta (P1), que é sua.', 'M6 em falso', 's-ok'],
  ['7', 'Pausar e escalar', 'O E1 já mostra o que FARIA (modo sombra) e você diz se concorda; nada pausa nem escala sozinho. O nível 3 (o Alfred agir) ficou para o fim do projeto: você disse que o ponto são as regras de cada ação, que serão definidas na revisão de cada agente (G-178). Os números de corte e escala seguem em branco até o estudo D-18.', 'adiado para o fim', 's-wait'],
];

function renderStatus(root, cards) {
  const answered = cards.filter((c) => c.kind === 'project' && c.decision && c.decision.status !== 'pending').length;
  const totalProj = cards.filter((c) => c.kind === 'project').length;
  const pendingProj = cards.filter((c) => c.kind === 'project' && isOpen(c));
  const withReply = pendingProj.filter((c) => c.replies && c.replies.length);
  const others = pendingProj.filter((c) => !(c.replies && c.replies.length));
  const ruler = h('ol', { class: 'ruler', 'aria-label': 'Os ' + MILESTONES.length + ' marcos' }, MILESTONES.map(([id, name, st]) =>
    h('li', { style: 'min-width:0' }, h('span', { style: 'display:block;height:8px;border-radius:4px;background:' + (st === 'done' ? 'var(--green)' : st === 'now' ? 'var(--amber)' : 'var(--line)') }), h('span', { class: 'mono', style: 'display:block;margin-top:8px;font-size:12px;color:' + (st === 'now' ? 'var(--amber)' : 'var(--muted)') + ';font-weight:' + (st === 'now' ? '600' : '400') }, id), h('span', { class: 'dim', style: 'display:block;font-size:12px;line-height:1.3' }, name))));
  const stepsM7 = h('ol', { class: 'step-list' }, M7_STEPS.map(([l, t, d, st]) => h('li', { style: 'grid-template-columns:48px minmax(0,1fr) auto' }, h('span', { class: 'who mono', style: 'font-size:12px' }, l), h('span', null, h('b', null, t), h('span', { class: 'd' }, d)), st === 'done' ? chip('pronto', 's-ok') : st === 'blocked' ? chip('bloqueado', 's-stop') : st === 'later' ? chip('adiado', 's-wait') : chip('a fazer', 's-wait'))));
  const stepsA = h('ol', { class: 'step-list' }, M5A_STEPS.map(([l, t, d, st]) => h('li', { style: 'grid-template-columns:40px minmax(0,1fr) auto' }, h('span', { class: 'who mono', style: 'font-size:12px' }, 'T-'+l), h('span', null, h('b', null, t), h('span', { class: 'd' }, d)), st === 'done' ? chip('pronto', 's-ok') : st === 'wip' ? chip('em obra', 's-warn') : chip('a fazer', 's-wait'))));
  const steps = h('ol', { class: 'step-list' }, M5_STEPS.map(([l, t, d, st]) => h('li', { style: 'grid-template-columns:30px minmax(0,1fr) auto' }, h('span', { class: 'who' }, l), h('span', null, h('b', null, t), h('span', { class: 'd' }, d)), st === 'done' ? chip('pronto', 's-ok') : st === 'now' ? chip('próximo', 's-warn') : st === 'owner' ? chip('portão seu', 's-stop') : chip('depois', 's-wait'))));
  const issues = [
    ['Documentos que se contradizem', 'precisa de você', 's-stop', 'Contradições entre as fontes ficam em docs/RECONCILIATION.md, cada uma com a decisão adotada. As perguntas que precisam de você estão em Aprovações, no tipo Projeto.'],
    ['Teste que dependia da data de hoje', 'resolvida', 's-ok', 'Achada e corrigida em 19/10, com um teste que protege contra a volta. A verificação com cache não percebe a passagem do tempo, por isso a cadeia roda sem cache antes de cada marco.'],
    ['Documentação dos provedores de vídeo fora do meu alcance', 'precisa de você', 's-stop', 'O ambiente só acessa os domínios liberados, e ai.google.dev (Veo) e kling.ai não estão. Para eu conferir formatos, durações e preços, libere os dois em Configurações do ambiente, Acesso à rede, Domínios permitidos.'],
    ['O que só o navegador de verdade mostra', 'resolvida', 's-ok', 'O aceite do M5 achou três defeitos que os testes de componente não viam: o selo "Simulado" sumia nos vídeos de um provedor falsificado na rede, o botão "Teclas" roubava o Enter do modo revisão, e o modo revisão decidia com o retrato da tela, então teclas e respostas rápidas repetiam um vídeo ou deixavam o painel de fim em "gravando". Os três foram corrigidos, com testes que falham sem a correção.'],
    ['Protótipo do painel × sistema real', 'resolvida', 's-ok', 'O protótipo servia de base visual e de estrutura. O que ele não tinha (kill switch, prazo, versão da aprovação, custos, regras de teste, medição) entrou neste painel. A avaliação está em docs/painel/AVALIACAO-PROTOTIPO.md.'],
    ['O que teste em modo falso não prova', 'precisa de você', 's-stop', 'A qualidade do modelo real, os "menos de 10 minutos seus por produto", os 15 vídeos revisados em menos de 5 minutos e o comportamento real da loja só aparecem com as contas reais e com você decidindo.'],
  ];
  add(root, [
    pageHead('Construção', 'Estado do projeto', 'Nove dos onze marcos estão aceitos em falso, isto é, provados contra lojas e contas simuladas, nas duas pilhas de teste. O M7 está em obra: o cofre de credenciais, a retro semanal e os e-mails do Klaviyo (só rascunho) já estão prontos em falso. As contas reais só serão conectadas quando a construção terminar (decisão sua, 23/10). Nenhuma loja, anúncio, mensagem, chamada de voz, vídeo pago ou cliente real foi tocado.', null),
    h('section', { class: 'panel', style: 'margin-bottom:16px' }, panelHead('Estamos indo bem?', 'A avaliação completa, com o que está medido e o que é estimativa, está em docs/AVALIACAO-DO-PROJETO.md (20/10).'),
      h('div', { class: 'panel-pad' },
        h('p', { style: 'max-width:78ch' }, h('b', null, 'Sim: o sistema dos sete passos é viável e o projeto está bem encaminhado, com uma ressalva. '), 'O que está feito é a parte difícil de refazer depois: os agentes só propõem, a política decide, só o executor escreve, todo gasto tem teto e fica no Ledger, e o kill switch para tudo. O que falta provar não é principalmente código: é se o que os agentes produzem vende (só dados reais mostram), um tempo que não se comprime (14 dias em modo sombra e 30 sem incidente antes de qualquer autonomia sobre anúncios) e as contas, licenças e decisões que só você pode dar.')),
      h('div', { class: 'panel-pad grid-2', style: 'border-top:1px solid var(--line)' },
        h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Está provado (em falso)'), bullets([
          'Nada acontece sem a política e sem o prazo: sem resposta, o cartão vence e nada é feito.',
          'Aprovar não executa; só o executor escreve, com cópia de segurança e reversão.',
          'Todo gasto tem teto, e o kill switch para tudo em segundos, pelo WhatsApp, pela voz e pelo Jarvis.',
          'Mais de seis mil testes automáticos verdes, inclusive ponta a ponta com navegador de verdade.',
        ])),
        h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Ainda não está provado'), bullets([
          'Que a copy, a página e os roteiros de um modelo de verdade são bons: só rodamos com roteiros de teste.',
          'Como a Shopify de verdade mostra as páginas, e qual a qualidade e o custo dos vídeos de IA.',
          'Que um teste de US$ 30 a US$ 75 dê sinal: compram-se de uma a nove vendas, e as plataformas pedem cerca de 50 para sair do aprendizado (pesquisa preliminar, a confirmar no estudo D-18).',
          'O resultado de dinheiro de verdade em anúncio: o M6 só roda em falso e em modo sombra.',
        ]))),
      h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' }, h('h4', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Os sete passos, um por um'),
        h('ol', { class: 'step-list' }, SEVEN_STEPS.map(([n, t, d, label, cls]) => h('li', { style: 'grid-template-columns:30px minmax(0,1fr) auto' }, h('span', { class: 'who' }, n), h('span', null, h('b', null, t), h('span', { class: 'd' }, d)), chip(label, cls))))),
      h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' }, h('h4', { class: 'eyebrow', style: 'color:var(--muted)' }, 'O que eu recomendo'), bullets([
        'Do M0 ao M6 estão aceitos em falso. O que falta para o real é conectar as contas, que você deixou para o fim: o cofre (tela Conexões do Jarvis) já está pronto para recebê-las.',
        'Rodar a Fase 0 manual em paralelo, já, com um ou dois produtos reais: é a forma mais barata de trocar suposição por dado.',
        'Os portões do real, na ordem: leitura da loja (D-16), chave da Anthropic e a rodada de 10 produtos, depois a escrita na loja de testes.',
        'Fazer o estudo D-18 com o orçamento real que você pretende gastar por teste, antes de qualquer número do M6.',
        'Segurar TikTok e Google Ads (M9 e M10) até a Meta provar o ciclo de 14 dias em modo sombra.',
      ]))),
    h('div', { class: 'panel' }, h('div', { class: 'panel-pad' }, h('p', { class: 'dim', style: 'font-size:13px' }, 'Atualizado em ' + DATA.meta.date + '. Fonte: docs/ROADMAP.md e os testes rodados.'), ruler,
      h('div', { class: 'tags' }, h('span', { class: 'tag' }, 'verde: aceito em falso'), h('span', { class: 'tag' }, 'âmbar: em obra'), h('span', { class: 'tag' }, 'cinza: a fazer'))),
      h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' }, h('div', { class: 'numbers' }, [
        { label: 'Marcos aceitos em falso', value: '9 de 11' }, { label: 'Tickets do M7 prontos', value: '14 de 16', compare: 'falta o T-714 (lições, bloqueado) e o nível 3 (adiado)' }, { label: 'Testes automáticos verdes', value: 'Mais de 6.200', compare: 'unitários, de integração e do painel; mais 108 de ponta a ponta na Compose (23/10)' }, { label: 'Commits no GitHub', value: DATA.meta.commits }, { label: 'Decisões de projeto respondidas', value: answered + ' de ' + totalProj },
      ].map((n) => h('div', { class: 'stat' }, h('span', null, n.label), h('strong', null, n.value), n.compare ? h('small', null, n.compare) : null))))),
    h('section', { class: 'panel', style: 'margin-top:16px' }, panelHead('Aceito em falso: M5 · Criativos UGC', 'Uma página publicada vira um brief de vídeos, o Auditor lê os roteiros antes de qualquer gasto, os vídeos são pedidos ao provedor, checados e auditados, e você revisa uma amostra. Sem os três tetos de gasto definidos por você, nenhum vídeo é gerado.'), h('div', { class: 'panel-pad' }, steps, h('p', { class: 'dim', style: 'font-size:13px;margin-top:8px' }, 'Os números de formato, duração e preço de Kling e Veo vêm de documentação pública e estão marcados como não conferidos.'))),
    h('section', { class: 'panel', style: 'margin-top:16px' }, panelHead('Em obra: M7 · Cofre, retro semanal e e-mails', 'O M7 começou pelo que não depende de conta real: o cofre onde você cola as chaves (só escreve, nunca mostra de volta), o relatório que o analista (A8) escreve toda segunda com a margem da semana e os e-mails que o redator (A9) escreve para você colar no Klaviyo. Tudo em falso.'), h('div', { class: 'panel-pad' }, stepsM7, h('p', { class: 'dim', style: 'font-size:13px;margin-top:8px' }, 'Os códigos T-7xx são os tickets do docs/ROADMAP.md (seção M7).'))),
    h('section', { class: 'panel', style: 'margin-top:16px' }, panelHead('Aceito em falso: M5a · Descoberta', 'O sistema procura produtos sozinho (além do seu link) e traz a lista de concorrentes para você aprovar antes de qualquer extração. Tudo contra uma fonte falsa de rede; nenhuma conta nem crédito real.'), h('div', { class: 'panel-pad' }, stepsA, h('p', { class: 'dim', style: 'font-size:13px;margin-top:8px' }, 'Para a descoberta de verdade: conta e crédito do WinningHunter e o teto de pesquisa, que só você define.'))),
    h('div', { class: 'grid-2', style: 'margin-top:16px' },
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('div', null, h('h3', null, 'GitHub: enviado, privado e com verificação')), chip('verificação local verde', 's-ok')),
        h('div', { class: 'panel-pad' }, h('dl', { class: 'kv' },
          h('div', null, h('dt', null, 'Repositório'), h('dd', null, h('code', null, 'vinymelow/homefyaios'), ', privado. Ramo de trabalho: ', h('code', null, 'claude/jarvis-ai-foundation-ruoget'), '. Nenhum pedido de mesclagem foi aberto; só abro se você pedir.')),
          h('div', null, h('dt', null, 'Último envio'), h('dd', null, h('code', null, DATA.meta.commit))),
          h('div', null, h('dt', null, 'Verificação'), h('dd', null, DATA.meta.ci))))),
      h('section', { class: 'panel' }, panelHead('Dificuldades até aqui'), h('div', { class: 'panel-pad' }, h('ul', { class: 'step-list' }, issues.map((i) => h('li', { style: 'grid-template-columns:minmax(0,1fr)' }, h('span', null, h('span', { style: 'display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap' }, h('b', null, i[0]), chip(i[1], i[2])), h('span', { class: 'd' }, i[3])))))))),
    h('section', { class: 'panel', style: 'margin-top:16px' }, panelHead('O que depende de você'),
      h('div', { class: 'panel-pad grid-2' },
        h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Agora'), bullets([
          withReply.length ? 'Ler a resposta do agente em ' + withReply.map((c) => c.id).join(', ') + ' (Aprovações, filtro "Com resposta do agente") e decidir de novo. Sem a sua resposta, nada é construído, gasto ou publicado.' : null,
          others.length ? 'Responder as outras decisões de projeto pendentes: ' + others.map((c) => c.id).join(', ') + '.' : null,
          'Conectar as contas reais SÓ no fim da construção, pela tela Conexões do Jarvis (decisão sua, 23/10).',
          'Definir os três tetos de vídeo na aba Autonomia e limites (D-13). Sem eles nenhum vídeo é gerado.',
          'Escolher o conjunto de regras de teste (D-18) depois de ver o mesmo teste julgado pelos três na aba Testes.',
          'Dizer na conversa se posso ler a loja real, só leitura (D-16): o ambiente bloqueou a leitura de produção, e preciso da sua confirmação aqui.',
        ].filter(Boolean))),
        h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Para tocar o real'), bullets([
          'VPS com Tailscale e DNS (P9), a passkey testada num celular e num notebook reais e a chave age do servidor.',
          'App Shopify de leitura instalado, com token no cofre; e, para escrever, o app de escrita e uma loja de desenvolvimento (Q-06).',
          'Chave da Anthropic com limite mensal; WhatsApp e voz (número dedicado, Evolution pareada, chave da Ultravox).',
          'Vídeo: o provedor e a licença comercial (P3), os três tetos de gasto (P8) e a conta do R2.',
        ])))),
  ]);
}

function renderHelp(root) {
  const coll = [
    ['decisions', 'Você (aqui)', 'A sua decisão sobre cada cartão: estado, nota, versão, ajustes, motivos e data de volta.'],
    ['cards', 'O agente', 'Os cartões das portas 1 a 6: o que será feito, números, recomendação, risco, dados em falta, custo, prazo e versão.'],
    ['replies', 'O agente', 'A resposta do agente a uma nota sua, mostrada no próprio cartão.'],
    ['products', 'O agente', 'Cada produto e a fase em que está.'],
    ['tests', 'O agente (e você, ao marcar como pausado)', 'Os planos de teste e de escala, com o envelope, o desenho e a estrutura.'],
    ['testdays', 'Você (ou o agente, quando ler a Meta)', 'O gasto e as compras de cada dia de um teste.'],
    ['perf', 'Você ou o agente', 'As leituras de dinheiro por semana.'],
    ['limits', 'Você', 'Os tetos que você definiu, até eu aplicá-los.'],
    ['activity', 'Os dois', 'O que aconteceu, em uma linha. Não é o Ledger do sistema vivo.'],
  ];
  add(root, [
    pageHead('Guia', 'Como usar', 'O painel é onde você decide e acompanha. Ele não executa nada: quem executa, no modo manual, é você, com a minha ajuda na conversa.', null),
    h('div', { class: 'grid-2' },
      h('section', { class: 'panel' }, panelHead('Em três passos'), h('div', { class: 'panel-pad' }, h('ol', { class: 'step-list' }, [
        ['1', 'Leia o cartão', 'Ele começa com uma explicação em palavras simples e depois traz o que será feito, os números, a recomendação, o risco e o prazo.'],
        ['2', 'Decida', 'Aprovar vale para a versão que você leu. Ajustar devolve com a sua nota. Adiar volta numa data que você escolhe. Rejeitar encerra esse caminho. Para mudar de ideia, use Voltar a pendente.'],
        ['3', 'Eu aplico', 'Eu leio as suas respostas no banco desta página, registro cada uma nos documentos do projeto e conto na conversa o que mudou. Nada é construído, gasto ou publicado antes.'],
      ].map((r) => h('li', null, h('span', { class: 'who' }, r[0]), h('span', null, h('b', null, r[1]), h('span', { class: 'd' }, r[2]))))))),
      h('section', { class: 'panel' }, panelHead('Onde cada coisa se decide'), h('div', { class: 'panel-pad' }, h('dl', { class: 'kv' },
        h('div', null, h('dt', null, 'Este painel'), h('dd', null, 'As decisões do projeto, as portas do modo manual, os limites e os números dos testes. Só o dono grava; quem abrir como leitor só lê.')),
        h('div', null, h('dt', null, 'Jarvis, WhatsApp e voz'), h('dd', null, 'As decisões do sistema vivo, com passkey quando o valor pede. Existem em falso e ligam no VPS.')),
        h('div', null, h('dt', null, 'A conversa'), h('dd', null, 'Perguntas, estudo dos documentos e mudanças de rumo. Tudo o que for decidido vira registro no repositório.')),
        h('div', null, h('dt', null, 'Mais adiante'), h('dd', null, 'Um conector do Alfred para decidir também daqui (Q-16), depois do VPS.')))))),
    h('div', { class: 'grid-2', style: 'margin-top:16px' },
      h('section', { class: 'panel' }, panelHead('De onde vêm os números', 'Esta página não lê a loja nem a Meta. Cada número tem dia e fonte.'), h('div', { class: 'panel-pad' }, bullets([
        'Os agentes escrevem aqui, quando trabalham numa conversa: cartões, produtos, planos de teste e respostas.',
        'Você escreve aqui: decisões, o gasto e as compras de cada dia, as leituras da semana e os tetos.',
        'O que está marcado como Exemplo vem das skills do projeto e nunca é gravado. Desligue em Exemplos, no alto da página.',
        'Quando o Alfred estiver num servidor, ele passa a alimentar isto pelo conector (Q-16). Até lá, nada é lido sozinho.',
      ]))),
      h('section', { class: 'panel' }, panelHead('O que este painel não faz'), h('div', { class: 'panel-pad' }, h('dl', { class: 'kv' },
        h('div', null, h('dt', null, 'Loja e anúncios'), h('dd', null, 'Não lê nem escreve na Shopify, na Meta ou em qualquer plataforma. Não envia mensagem nem liga para ninguém.')),
        h('div', null, h('dt', null, 'Credenciais'), h('dd', null, 'Não guarda chave, token nem senha. O que se grava é texto e números: estado, nota, data e valores.')),
        h('div', null, h('dt', null, 'Pausar'), h('dd', null, 'O veredito de um teste diz o que a regra manda. Quem pausa é você, no Gerenciador de Anúncios.')),
        h('div', null, h('dt', null, 'Compartilhar'), h('dd', null, 'Quem abrir o link como visualizador lê tudo, inclusive as suas notas. Compartilhe só com quem deve ver.')))))),
    h('section', { class: 'panel', style: 'margin-top:16px' }, panelHead('Palavras do andamento', 'O que significam os códigos e termos que aparecem no Estado do projeto e nas minhas respostas. O detalhe de cada ticket está em docs/ROADMAP.md, no repositório.'),
      h('div', { class: 'panel-pad' }, h('dl', { class: 'kv' },
        h('div', null, h('dt', null, 'T-714, T-707...'), h('dd', null, 'O número de um ticket (uma tarefa de construção). Cada um tem uma linha no docs/ROADMAP.md com o que faz e quando está aceito. Aqui no painel, a seção "Em obra" do Estado do projeto lista os do marco atual.')),
        h('div', null, h('dt', null, 'M0, M5a, M7...'), h('dd', null, 'Os marcos: etapas da construção, uma de cada vez. Um marco só começa quando o anterior foi provado.')),
        h('div', null, h('dt', null, 'Aceito em falso'), h('dd', null, 'Provado por testes contra lojas e contas SIMULADAS. Nada real foi tocado. "Aceito no real" só acontece depois de você conectar as contas.')),
        h('div', null, h('dt', null, 'e2e (ponta a ponta)'), h('dd', null, 'Um teste que abre o Jarvis num navegador de verdade e faz o que você faria (clicar, decidir, ver o resultado), contra o sistema inteiro rodando. É o mais exigente.')),
        h('div', null, h('dt', null, 'Pilha nativa × Compose'), h('dd', null, 'As duas formas de subir o sistema para esse teste: a nativa roda os programas direto na máquina de quem desenvolve (precisa de Docker para o banco); a Compose roda as imagens de produção. Já provei na Compose, no GitHub. A nativa só roda numa máquina com Docker, então fica para quando você (ou outra sessão com Docker) rodar; não muda o que você precisa decidir.')),
        h('div', null, h('dt', null, 'Bloqueado'), h('dd', null, 'Falta algo que ainda não existe. T-714, por exemplo, precisa da tabela de experimentos: uma lição só vale depois de um experimento encerrado, e ainda não houve nenhum.')),
        h('div', null, h('dt', null, 'Portão seu'), h('dd', null, 'Algo que só você pode dar: conta, chave, licença ou decisão. Quando um portão é seu, aparece em "O que depende de você".')),
        h('div', null, h('dt', null, 'Onde acompanhar'), h('dd', null, 'Estado do projeto (este painel) para o resumo; docs/ROADMAP.md para os tickets; docs/RECONCILIATION.md (G-xxx) para as decisões e as contradições resolvidas; o GitHub, aba Actions, para o resultado dos testes.'))))),
    h('section', { class: 'panel', style: 'margin-top:16px' }, panelHead('Atalhos e protocolo', 'Cada tela tem um link próprio: o endereço da página mais #token.'),
      h('div', { class: 'panel-pad stack' },
        h('div', { class: 'tags' }, VIEWS.map((v) => h('span', { class: 'tag mono' }, '#' + v.id))),
        h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' }, h('thead', null, h('tr', null, ['Coleção', 'Quem escreve', 'O que guarda'].map((x) => h('th', null, x)))), h('tbody', null, coll.map((r) => h('tr', null, h('td', { class: 'mono nw' }, r[0]), h('td', null, r[1]), h('td', null, r[2])))))),
        h('p', { class: 'dim', style: 'font-size:13px' }, 'Os campos de cada coleção estão em ', h('code', null, 'docs/painel/PROTOCOLO.md'), '. Só o dono escreve: o banco recusa qualquer outra pessoa.'))),
  ]);
}
