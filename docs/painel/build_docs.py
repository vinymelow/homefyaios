#!/usr/bin/env python3
"""Gera `docs/HANDOFF-RECONCILIACAO.md` a partir das MESMAS listas que alimentam o painel (decisions.json e components.json),
copia o handoff do dono (byte a byte) e registra a fonte em `docs/RECONCILIATION.md`. Idempotente."""
import datetime
import hashlib
import json
import pathlib
import zoneinfo

SP = pathlib.Path(__file__).resolve().parent
REPO = SP.parents[1]

decisions = json.loads((SP / 'decisions.json').read_text())
components = json.loads((SP / 'components.json').read_text())

# O commit que foi auditado em 19/10/2026 (a verificação do §1 é daquele estado). Não muda quando o gerador roda de novo.
head = '77aa1be'

# 1) O handoff entrou no repositório como o dono o escreveu e não se edita: aqui só se confere o hash.
dest = REPO / 'docs' / 'HANDOFF-2026-10-19.md'
sha = hashlib.sha256(dest.read_bytes()).hexdigest()
assert sha == '69ff94338c6047315a92ba63efa2ad10198617066e653359e0450cef25b32910', sha

LABEL = {
    'implemented': ('Pronto em falso', 'IMPLEMENTED'),
    'partial': ('Parcial', 'PARTIAL'),
    'specified': ('Só especificado', 'SPECIFIED_ONLY'),
    'missing': ('Falta', 'MISSING'),
    'conflict': ('Conflito', 'CONFLICT'),
    'owner': ('Decisão do dono', 'NEEDS_OWNER_DECISION'),
}


def cell(text: str) -> str:
    return (text or '—').replace('|', '\\|').replace('\n', ' ')


out: list[str] = []
w = out.append

w('# Handoff de 19/10/2026: reconciliação com o código')
w('')
w(f'**Fonte:** [`docs/HANDOFF-2026-10-19.md`](HANDOFF-2026-10-19.md), cópia exata do documento do dono (SHA-256 `{sha}`). '
  'Este arquivo responde ao §22 do handoff: o que foi auditado, o estado real, as diferenças, as decisões que dependem do dono, '
  'o backlog e o primeiro marco pequeno. **Ele não muda código.** As decisões do dono entram no painel Homefy (um Artifact) e '
  f'quem as aplica nos documentos e no roteiro é o agente de código. A lista de decisões (D-01 a D-{len(decisions):02d}) e a matriz abaixo são geradas '
  'das mesmas fontes que alimentam o painel, para os dois nunca divergirem. D-18 e D-19 nasceram da avaliação do protótipo do dono '
  '(`docs/painel/AVALIACAO-PROTOTIPO.md`); D-20 a D-24 nasceram da nota do dono na D-17, em 20/10/2026. As respostas já dadas estão em §4.')
w('')
w('## 1. O que foi auditado')
w('')
w(f'- **Ramo e commit:** `claude/jarvis-ai-foundation-ruoget` em `{head}`.')
w('- **Como:** leitura do código, dos contratos, dos testes e do registro de agentes, não da documentação escrita no presente '
  '(§0 do handoff). Cada linha da matriz cita onde olhar na coluna de notas.')
w('- **Verificação desta data:** tipos, lint, formatação, `pnpm check:rules` e 6.143 testes verdes, rodados sem o cache do Turbo '
  '(8 pacotes de teste mais o do Jarvis; 9 testes só rodam à noite contra o schema oficial da Shopify).')
w('- **Hierarquia adotada** (§1.1 do handoff): código e testes, depois ADRs e contratos aprovados, depois o Blueprint e a Especificação, '
  'depois o handoff, depois ideias novas. Registrada em `docs/RECONCILIATION.md` §1.')
w('- **O que o handoff pede para repetir:** os achados da revisão anterior eram provisórios (§1.2). Foram repetidos aqui, e o '
  'principal mudou: os IDs de agente `A0` a `A9` já existem nos contratos.')
w('')
w('## 2. Estado real por componente')
w('')
w('Rótulos do §3 do handoff. **Pronto em falso** quer dizer que o código e os testes existem e passam contra conectores falsos de '
  'rede; nada disso foi provado com contas reais (§22: "não afirmar feito quando há apenas stubs, mocks ou fake connectors").')
w('')
counts: dict[str, int] = {}
for c in components:
    counts[c['status']] = counts.get(c['status'], 0) + 1
w('| Rótulo | Quantos |')
w('| --- | ---: |')
for key, (pt, token) in LABEL.items():
    w(f'| {pt} (`{token}`) | {counts.get(key, 0)} |')
w('')
group = None
for c in components:
    if c['group'] != group:
        group = c['group']
        w('')
        w(f'### {group}')
        w('')
        w('| ID | Componente | Papel | Limites | Estado | Marco | Decisão | Notas |')
        w('| --- | --- | --- | --- | --- | --- | --- | --- |')
    pt, token = LABEL[c['status']]
    w(f"| {cell(c.get('id', ''))} | {cell(c['name'])} | {cell(c['role'])} | {cell(c['limits'])} | {pt} (`{token}`) | "
      f"{cell(c['milestone'])} | {cell(c.get('decision', ''))} | {cell(c.get('note', ''))} |")
w('')
w('## 3. Diferenças entre o handoff, os documentos e o código')
w('')
w('| # | Assunto | O que o handoff diz | O que os documentos e o código dizem | Tratamento |')
w('| ---: | --- | --- | --- | --- |')
diffs = [
    ('IDs de agente', 'A revisão anterior achou os IDs restritos a um dígito e o runtime só até A6 (§1.2, §6.1).',
     '`AGENT_IDS` já tem `A0` a `A9` (`packages/contracts/src/primitives.ts`) e o catálogo de eventos também. O runtime com modelo roda A1 a A6; A7 a A9 só têm ficha, skills e ID.',
     'Resolvido, sem mudança. Um A10 para ativos exigiria mudar o contrato: D-08 recomenda não criar.'),
    ('Descoberta do A1', 'Dois modos (link e proativo), lote semanal de pelo menos 10 candidatos (§4.3).',
     'Só o modo link. Não existem `source_mode`, lote, fila de candidatos, tarefa agendada de descoberta nem tela.',
     'Requisito novo: D-04 (aprovada).'),
    ('Estado NEEDS_DATA', 'Cinco recomendações, com `NEEDS_DATA` para custo ausente (§4.1, §4.4).',
     '`PRODUCT_DECISIONS` = TEST, KIT_ONLY, ASK_OWNER, REJECT. Custo desconhecido é parada com pedido do custo (skill `product-scoring`).',
     'Mudança de contrato: D-07 (aprovada).'),
    ('Régua de pontuação', 'Pesos 20, 15, 10, 20, 10, 10, 5, 10 e cortes 70, 55, US$ 15 (§4.4).',
     'Iguais na skill `product-scoring` e no A1.', 'Sem diferença.'),
    ('Cinco portas de aprovação', 'Seleção, ativos, oferta e página, criativos, campanha (§7).',
     'Existem a página (`POL-PAGE-001`) e o vídeo por teto com revisão por amostragem; seleção só em `ASK_OWNER`; ativos e campanha não existem.',
     'Decisão: D-10 (aprovada); a porta dos concorrentes é a D-20.'),
    ('Horário silencioso', '22:00 às 08:00 (§12.5).',
     'Blueprint §5.3: 22:00. `limits.yaml`: 23:00, adotado até o dono decidir (P-01, Q-12 d).', 'Decisão: D-12 (aprovada na versão revista; ticket T-411).'),
    ('Roteamento por presença', 'Cartão no Jarvis se o dono está ativo, senão no WhatsApp (§12.4).',
     'O cartão vai nas janelas dos cartões (18:30 e 20:00, D-12), até 5 por dia, fora do silêncio (ADR-039, G-84). Não há detecção de presença.', 'Decisão: D-11.'),
    ('Conector WinningHunter', 'Conector no servidor, só leitura, com lista de ferramentas (§5).',
     'Não existe. O MCP da conta pessoal do dono não vale para o VPS.', 'Decisão: D-05 e D-06 (aprovadas: o TikTok vem só pelo WinningHunter).'),
    ('Ativos da página', 'Capacidade separada do A6, com `PageVisualBlueprint` (§6.2, §10).',
     'Não existe. O A4 usa a mídia que já existe; o A6 faz vídeo de anúncio (M5).', 'Decisão: D-08, D-09.'),
    ('Pipeline de tema', 'Capacidade separada do A4 e do X1 (§9).',
     'Não existe. O app Shopify de escrita do X1 não tem escopos de tema (Q-06).', 'Decisão: D-14, rejeitada (nada é feito no tema).'),
    ('Base de conhecimento', '27 arquivos previstos e três documentos novos (§11).',
     '29 arquivos em `knowledge/` (incluem `meta-audit-controls.md`, `creatives.yaml`, `video-providers.yaml` e os playbooks). Os três novos não existem.',
     'Decisão: D-15.'),
    ('Foto da loja de 8/10', '68 produtos, 66 ativos, 2 rascunhos; reauditar antes de agir (§17).',
     'O projeto usa 68, 26 sem HTML e 29 sem texto como números históricos (C-13). Ninguém os conferiu na loja real.', 'Decisão: D-16.'),
    ('Entrega em PRs pequenos', 'Implementar em pequenos PRs e commits coerentes (§22).',
     'O repositório trabalha em commits pequenos no ramo de trabalho. Pedido de mesclagem só quando o dono pedir (CLAUDE.md).', 'Sem mudança.'),
    ('Regras de teste, kill e escala', 'Heurísticas do Blueprint como parâmetros iniciais (§8.3).',
     'Iguais às do Blueprint, em `knowledge/ops/limits.yaml`; os motores E1 e E2 chegam no M6.', 'Sem diferença.'),
    ('Kill switch, voz e WhatsApp', 'Três níveis; voz V1 por Ultravox; WhatsApp com número autenticado (§12, §14.1).',
     'Iguais ao M0 e ao M4 (ADR-039 e ADR-040).', 'Sem diferença.'),
    ('Credenciais de escrita nos agentes', 'O build deve falhar se o processo de agentes herdar credencial de escrita (§18.6).',
     'INV-001 já impõe isso com barreira de lint e testes de ambiente por processo.', 'Sem diferença.'),
]
for i, (topic, handoff, docs, handling) in enumerate(diffs, start=1):
    w(f'| {i} | {cell(topic)} | {cell(handoff)} | {cell(docs)} | {cell(handling)} |')
w('')
LISBON = zoneinfo.ZoneInfo('Europe/Lisbon')
STATUS_PT = {'approved': 'Aprovada', 'rejected': 'Rejeitada', 'adjust': 'Devolvida para ajuste', 'deferred': 'Adiada'}


def when(iso: str) -> str:
    dt = datetime.datetime.fromisoformat(iso.replace('Z', '+00:00')).astimezone(LISBON)
    return dt.strftime('%d/%m/%Y %H:%M') + ' (Lisboa)'


answered = [d for d in decisions if d.get('answered')]
open_ids = [d['id'] for d in decisions if not d.get('answered')]
w('## 4. Decisões que dependem do dono')
w('')
w('Agrupadas para não interromper o dono por detalhes (§21). Cada uma traz o que o handoff pede, o que existe hoje, a recomendação e o '
  'padrão seguro se ficar sem resposta. Sem resposta, nada é construído nem gasto: o desenvolvimento do resto segue.')
w('')
w(f'**{len(decisions)} decisões: {len(answered)} respondidas no painel, {len(open_ids)} aguardando** ({", ".join(open_ids)}).')
w('')
w('### Respostas do dono e o que foi feito com elas')
w('')
w('| ID | Decisão | Resposta | Nota | Quando | O que foi aplicado |')
w('| --- | --- | --- | --- | --- | --- |')
for d in answered:
    a = d['answered']
    w(f"| {d['id']} | {cell(d['title'])} | {STATUS_PT.get(a['status'], a['status'])} | {cell(a.get('note'))} | {when(a['at'])} | {cell(d.get('applied'))} |")
w('')
w('Uma resposta de "ajustar" ou "rejeitar" não é aplicada como aprovação: vale o padrão seguro da decisão até o dono responder de novo. '
  'Quando o agente responde depois disso, o cartão volta à fila do dono. O que voltou para ele:')
w('')
for d in decisions:
    if d.get('followUp'):
        w(f"- **{d['id']}** ({STATUS_PT.get(d['answered']['status'], d['answered']['status']).lower()}): {d['followUp']}.")
w('')
for d in decisions:
    w('')
    w(f"### {d['id']} · {d['title']}")
    w('')
    w(f"- **Área:** {d['area']}")
    w(f"- **O que o handoff pede:** {d['ask']}")
    w(f"- **O que existe hoje:** {d['today']}")
    w(f"- **Recomendação:** {d['rec']}")
    w(f"- **Se não decidir:** {d['fallback']}")
    w(f"- **Onde:** {d['refs']}")
    if d.get('answered'):
        a = d['answered']
        w(f"- **Resposta do dono ({when(a['at'])}):** {STATUS_PT.get(a['status'], a['status'])}" + (f". Nota: \"{a['note']}\"" if a.get('note') else '.'))
        if d.get('applied'):
            w(f"- **O que foi feito:** {d['applied']}")
    else:
        w('- **Resposta do dono:** ainda sem resposta (vale o padrão seguro acima).')
w('')
w('## 5. Backlog priorizado por dependência e risco')
w('')
w('| Ordem | Item | Depende de | Risco | Marco |')
w('| ---: | --- | --- | --- | --- |')
backlog = [
    ('Terminar o M5 em falso: infra (T-512), a porta 4 como cartão ANTES de gerar vídeo (T-515, D-10) e o aceite (T-513)', 'T-501 a T-511 (prontos); D-03 e D-10 (aprovadas)', 'Baixo: só provedor, R2 e loja falsos', 'M5'),
    ('Esqueletos de conhecimento (estratégia da marca, regras de design sem o tema, lista do dono) e ADRs propostas (descoberta, ativos, presença, conector MCP)', 'D-01 e D-15 (aprovadas)', 'Nenhum: só documentos', 'H0'),
    ('Janela dos cartões do dono (D-12): o briefing das 08:30 só informa; os cartões saem a partir das 18:30 e no briefing das 20:00, até 5 por dia', 'D-12 (aprovada); D-24 para o alerta grave', 'Baixo: só o planejador de avisos e `channels.yaml`', 'T-411'),
    ('A1 em dois modos, `NEEDS_DATA`, lote semanal, tela Descoberta e WinningHunter falso', 'D-03, D-04, D-05, D-06 e D-07 (aprovadas); teto de pesquisa (limite novo); a porta dos concorrentes depende da D-20', 'Baixo em falso; custo real só com a conta', 'M5a'),
    ('Ativos da página: contrato, executor de imagens falso, auditoria do A5 e cartão de ativos; uma página por ângulo (D-21) e a home como rascunho (D-23), se aprovadas', 'D-08, D-09 e D-10 (aprovadas); D-21 e D-23 aguardam', 'Médio: fidelidade ao produto e IA', 'M5b'),
    ('Estudo das regras de corte e escala (EUA e Europa; simulação com pouco dado) antes de fixar os números do E1 e do E2', 'D-18 (devolvida: o estudo vem primeiro)', 'Nenhum: só pesquisa e documento', 'Antes do M6'),
    ('Anúncios em sombra: X2 pausado, E1, E2, A7, portão da campanha', 'M5, D-10, D-13, estudo da D-18', 'Alto: dinheiro e conta da Meta', 'M6'),
    ('Tema e homepage: **não será feito** (a D-14 foi rejeitada em 19/10/2026; nada é feito no tema)', 'D-14 (rejeitada)', '—', 'Fora do roteiro'),
    ('Autonomia limitada, Klaviyo, operações e TikTok', 'M6 aceito', 'Alto', 'M7 e M8'),
    ('TikTok Ads e Google Ads com campanhas (e não só leitura)', 'D-22 aguarda; a Meta provar o ciclo primeiro', 'Alto: uma conta e uma política por canal', 'M9 e M10 (se aprovados)'),
    ('Presença Jarvis e WhatsApp; conector MCP do Alfred; Jarvis no VPS com voz', 'VPS (P9), D-02, D-11', 'Médio: nova superfície de entrada', 'Depois do VPS'),
]
for i, (item, dep, risk, milestone) in enumerate(backlog, start=1):
    w(f'| {i} | {cell(item)} | {cell(dep)} | {cell(risk)} | {cell(milestone)} |')
w('')
w('## 6. Primeiro marco pequeno depois do M5: M5a, A1 em dois modos (em falso; a ordem foi aprovada em D-03)')
w('')
w('**Critérios de aceitação** (todos contra uma fonte falsa de rede; nenhuma conta real):')
w('')
w('1. O contrato `IntelBrief` ganha `source_mode` (`owner_submission` ou `proactive_discovery`), `source_urls`, `retrieved_at` e '
  '`NEEDS_DATA`, com nova versão, teste e consumidores atualizados no mesmo commit.')
w('2. O A1 analisa um link sem depender do agendador; o agendador abre um lote semanal e o comando manual abre outro, ambos com '
  'estado auditável no Ledger.')
w('3. Deduplicação entre fontes e entre lotes; cada candidato leva fonte, URL, data da consulta e os filtros aplicados.')
w('4. Sem custo posto, o candidato vira `NEEDS_DATA` e não abre caminho para anúncios.')
w('5. Cota ou crédito esgotado, ou erro da fonte, entrega o lote menor com o motivo, sem sucesso falso e sem laço de custo '
  '(INV-011); o teto de pesquisa é um limite novo e, sem ele, nada roda.')
w('6. Conteúdo da fonte (texto de anúncio, transcrição, descrição) entra como dado não confiável, e há caso de injeção no teste (INV-004).')
w('7. A tela Descoberta mostra o lote ordenado, com motivos, evidências, confiança e limitações, e o cartão "selecionar candidatos" '
  'usa o mesmo motor de cartões do Jarvis, WhatsApp e voz.')
w('')
w('**Testes:** unitário (contrato e precedência dos portões), de contrato (o WinningHunter falso contra o cliente), de banco '
  '(lote, deduplicação, migração reversível), de integração (agendador, quota) e e2e do Jarvis nas duas pilhas.')
w('')
w('## 7. O que não será tocado por falta de autorização ou de dados')
w('')
for line in [
    'A loja real: nenhuma escrita (produto, página, tema, preço, estoque). A D-16 autorizou UMA leitura só de leitura, mas o ambiente bloqueou a leitura de produção; ela só acontece com a confirmação do dono na conversa.',
    'WinningHunter, Meta, TikTok, Klaviyo, Apify, Ultravox, Evolution e provedores de vídeo e imagem reais: nenhuma conta é usada.',
    'Qualquer gasto: nada de crédito de pesquisa, vídeo, imagem ou anúncio sem os tetos definidos.',
    'Qualquer mensagem a cliente, anúncio ativo, tema publicado, reembolso, cancelamento ou mudança de preço.',
    'Os valores marcados `TODO(owner)`: seguem sem semente até o dono definir.',
    'Pedidos de mesclagem no GitHub: só se o dono pedir.',
]:
    w(f'- {line}')
w('')

(REPO / 'docs' / 'HANDOFF-RECONCILIACAO.md').write_text('\n'.join(out))

# 2) RECONCILIATION: a fonte nova, o hash e as perguntas Q-17 (as decisões D-01 a D-19) e Q-18.
p = REPO / 'docs' / 'RECONCILIATION.md'
s = p.read_text()

src_anchor = "| `.claude/`, `knowledge/` (pacote `homefy-agents`) | 8/10/2026 | Implementa o Manual. Sua configuração de execução manual não é a da app. |"
src_row = ("| `docs/HANDOFF-2026-10-19.md` (handoff) | 19/10/2026 | **Camada de atualização** do dono: requisitos novos (descoberta proativa, ativos da página, "
           "pipeline de tema, cinco portas de aprovação, presença) e a instrução de auditar antes de mudar. Fica abaixo do código, das ADRs, do Blueprint e da "
           "Especificação e acima de ideias novas (§1.1 do próprio documento); não apaga decisões anteriores. A reconciliação está em `docs/HANDOFF-RECONCILIACAO.md`. |")
if src_row not in s:
    assert s.count(src_anchor) == 1
    s = s.replace(src_anchor, src_anchor + '\n' + src_row)

hash_anchor = "| `AGENTS-MANUAL.md` | `b5f5ec647c5f4a65d15a40beca3670c12bbce3c2c36733d74b177090a99a6971` |"
hash_row = f"| `HANDOFF-2026-10-19.md` | `{sha}` |"
if hash_row not in s:
    assert s.count(hash_anchor) == 1
    s = s.replace(hash_anchor, hash_anchor + '\n' + hash_row)

ids = lambda status: ', '.join(d['id'] for d in answered if d['answered']['status'] == status)
q17 = (f"| Q-17 | **As {len(decisions)} decisões do projeto** (D-01 a D-{len(decisions):02d} em `docs/HANDOFF-RECONCILIACAO.md` §4, as mesmas do painel Homefy): a hierarquia do handoff, "
       "o painel com poder de decisão e o Jarvis no VPS, a ordem dos marcos, a descoberta com WinningHunter, `NEEDS_DATA`, os ativos da página, as cinco portas, a presença, "
       "o horário silencioso, os tetos, o pipeline de tema, os documentos de estratégia, a leitura da loja real, as ADRs antigas, da avaliação do protótipo (D-18 e D-19) as regras "
       "de corte e escala e os números de adiar e, da nota do dono em 20/10 (D-20 a D-24), a porta dos concorrentes, a página por ângulo, os canais de anúncio, a home como rascunho e o alerta grave de madrugada | "
       "Nada é construído antes da resposta; cada decisão tem um padrão seguro (não gastar, não publicar, não escalar) | "
       f"**{len(answered)} de {len(decisions)} respondidas no painel (19/10 e 20/10/2026).** Aprovadas: {ids('approved')} (aplicadas no `docs/ROADMAP.md` e aqui; a D-10 veio com uma nota sobre a pesquisa de concorrentes, que a D-20 transforma em porta; a D-12 virou o ticket T-411). "
       f"**Rejeitada: {ids('rejected')}**, sem nota (vale o padrão seguro: nada no tema). "
       f"**Devolvidas para ajuste: {ids('adjust')}**: a D-17 trouxe o objetivo do sistema em sete passos (mapeado na resposta do agente; gerou as D-20 a D-24) e a D-18 pediu um estudo dedicado das regras de anúncio, nos EUA e na Europa, antes de fixar números. "
       f"Aguardam: {', '.join(open_ids)}. **D-16**: o dono autorizou UMA leitura da loja real, só leitura; o ambiente bloqueou a leitura de produção e ela não foi feita (a autorização precisa ser dada também na conversa). "
       "As respostas viram ADRs e tickets no roteiro quando o marco delas abrir |")
q18 = ("| Q-18 | **Uma página própria por ângulo de marketing?** O protótipo do dono diz que um produto pode ter vários ângulos e que cada um pode gerar um conjunto isolado de página, criativos e campanha. "
       "O sistema tinha **uma página por produto** (o A3 escolhe um ângulo principal e um de reserva) e **um conjunto de anúncios por conceito**, com os seus 3 ganchos, para os resultados não se misturarem. "
       "Opções: (a) manter uma página por produto e isolar só os anúncios; (b) uma página por ângulo, o que pede versões de página, URL de destino e etiqueta de análise por ângulo, e muda o A4, o X1 e o cartão da porta 3 | "
       "Mantém-se (a) até a decisão | **Respondida em princípio em 20/10/2026**, na nota da D-17 (passo 4): páginas com ângulos diferentes para testar, todas as opções para aprovação. "
       "O cartão D-21 pede o sim ao princípio (até 3 ângulos) e o desenho de como guardar cada página na Shopify, que pede uma permissão nova de criar produtos (Q-06), antes do M5b |")

lines = s.split('\n')
i17 = [i for i, l in enumerate(lines) if l.startswith('| Q-17 |')]
if i17:
    assert len(i17) == 1
    lines[i17[0]] = q17
else:
    i16 = [i for i, l in enumerate(lines) if l.startswith('| Q-16 |')]
    assert len(i16) == 1
    lines.insert(i16[0] + 1, q17)
i18 = [i for i, l in enumerate(lines) if l.startswith('| Q-18 |')]
if i18:
    assert len(i18) == 1
    lines[i18[0]] = q18
else:
    i17 = [i for i, l in enumerate(lines) if l.startswith('| Q-17 |')]
    lines.insert(i17[0] + 1, q18)
s = '\n'.join(lines)

integrity_old = "Integridade: os três documentos em `docs/` são cópias byte a byte dos arquivos enviados."
integrity_new = ("Integridade: os três documentos em `docs/` são cópias byte a byte dos arquivos enviados, e o handoff de 19/10/2026 também é (não se edita: "
                 "uma versão nova entra como arquivo novo).")
if integrity_new not in s:
    assert s.count(integrity_old) == 1
    s = s.replace(integrity_old, integrity_new)

p.write_text(s)
print('ok', head, sha[:12])
