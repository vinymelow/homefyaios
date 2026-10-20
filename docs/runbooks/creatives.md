# Runbook: criativos (M5, os vídeos UGC)

Quando usar: ligar a geração de vídeo de verdade (provedor, R2, licença, tetos de dinheiro), entender por que uma rodada ou um vídeo
não anda, ou testar os criativos em desenvolvimento. Fontes: `docs/IMPLEMENTATION.md` §4.2, §10.6 e §13.3,
`docs/adr/ADR-041-criativos-ugc-playbook-proprio-proposta-por-video-x5-assincrono-e-revisao-por-amostragem.md`,
`docs/adr/ADR-043-porta-4-um-cartao-por-rodada-de-criativos-antes-de-gerar-qualquer-video.md` e `docs/RECONCILIATION.md` (G-105 a
G-117, G-148, G-149).

O que está pronto **em falso**: o brief auditado a partir da página, a porta 4 (um cartão por rodada), os vídeos pedidos, checados e
auditados, a revisão por amostragem e a tela Criativos do Jarvis, o provedor de vídeo falso (os protocolos da Kling e do Veo) e o R2
falso. O que **só você** consegue fazer está marcado com **[dono]**: ler a licença do provedor (pendência P3), criar as contas e as
chaves, definir os três tetos de dinheiro e o bake-off com contas de verdade (T-514). **Nenhum vídeo de verdade jamais foi gerado nesta
construção, e nenhum centavo foi gasto.**

## 1. As regras que não se negociam

- **Nada é gerado sem você** (INV-002, INV-011). Cada rodada passa pela **porta 4**: um cartão com os conceitos, os roteiros que o
  Auditor aprovou, os vídeos e o custo no **pior caso**. Sem a sua aprovação, ou sem resposta no prazo (2 dias), nenhum vídeo é pedido. A
  aprovação vale para **aquela versão do brief**: se o roteiro mudar, o cartão é outro.
- **Três tetos de dinheiro, seus e sem valor inicial** (P-08): `ai.video_max_cents` (por vídeo), `ai.daily_cap_cents` (IA e vídeo no dia) e
  `ai.cost_per_product_cap_micros` (por produto). Você os define no Jarvis, com a passkey. **Sem os três, nenhum vídeo é gerado.** O gasto
  do dia e do produto inclui o que está em voo, e o executor reavalia tudo no instante de enviar.
- **Nunca se paga duas vezes por dúvida.** O X5 grava o pedido antes de enviar e uma referência única. Se a conexão cair no envio e o
  provedor não souber dizer se recebeu, o vídeo termina `failed` com "não sei se o provedor recebeu" e **não reenvia**: você confere no
  painel dele.
- **Só o executor tem credencial** (INV-001): as chaves de escrita do provedor e do R2 existem só no `executor.env`. O `alfred-api` recebe do
  R2 um token **outro**, só de leitura. Agentes com LLM e o agendador nem sabem que existe provedor de vídeo.
- **O vídeo só sai pelo proxy do Jarvis**, atrás da sessão, como `video/mp4` fixo. O arquivo nunca é apagado pelo Alfred (INV-006): o
  R2 falso nem tem `DELETE`, e a política do bucket de verdade deve ser a mesma.
- **A licença vem antes** (P3): enquanto `commercial_use_ok` for `false` para o provedor, a política não libera e o X5 recusa. Só você a
  confirma, depois de ler os termos.
- **Divulgação de IA** (G-116): pessoa, voz ou cena gerada por IA exige o aviso de IA coerente com o modo de produção (`REAL_UGC`,
  `AI_PRESENTER_DEMO`, `PRODUCT_DEMO`). Criador de verdade o Alfred não gera: o cartão diz isso e nada é enviado.
- **O kill switch no nível 3 congela a geração**: nada novo é enviado ao provedor.

## 2. Em desenvolvimento: o provedor e o R2 falsos

`pnpm infra:init && pnpm infra:up` sobe, junto da pilha, dois serviços (`infra/compose.fake.yml`; só local e testes, ADR-041 ponto 14):

| Serviço      | Porta | O que faz                                                                                                                                                                                                      |
| ------------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fake-video` | 4040  | O provedor de vídeo, com os protocolos da **Kling** (`/v1/videos/...`) e do **Veo** (`/v1beta/models/...`). Devolve MP4 de verdade, pequenos, e injeta defeito.                                                |
| `fake-r2`    | 4050  | O armazenamento S3 (PUT, HEAD, GET com `Range`; **sem** `DELETE`). O executor escreve com o par de chaves de escrita e o `alfred-api` lê com o de leitura; as duas conferem assinatura SigV4, como o R2 de verdade. |

O executor local sobe com `VIDEO_PROVIDER=kling` + `VIDEO_FAKE_URL=http://fake-video:4040` e `R2_ENDPOINT=http://fake-r2:4050`: o
**adaptador de verdade** da Kling (JWT, protocolo, schema estrito) fala com a falsa, e o escritor S3 de verdade (SigV4) guarda o arquivo
nela. O `alfred-api` recebe só `R2_ENDPOINT` para ler. Nenhuma chave de verdade existe nesses ambientes: as que as falsas conferem são
constantes do código delas, claramente falsas. Os dois serviços recusam subir fora de `ALFRED_ENV=local` e com `CONNECTORS_MODE=real`
(INV-013), não falam com o banco e **não existem** em `infra/compose.prod.yml`.

**A licença da Kling é o que impede o vídeo local de sair sozinho.** Em `knowledge/ops/video-providers.yaml` os dois provedores de
verdade nascem com `commercial_use_ok: false`, e o X5 recusa gerar assim (o vídeo termina `failed` com "a licença de uso comercial ainda
não foi confirmada por você (pendência P3)"). Isso vale também com o provedor falso, que é alcançado pela entrada da Kling. Por isso o teste de ponta a
ponta **não mexe no arquivo do repositório**: monta uma **cópia** dos recursos com a licença da Kling confirmada
(`node infra/scripts/licensed-resources.mjs --dir <pasta>`; só a Kling muda, e o script recusa apagar o repositório) e a entrega aos quatro
processos da Alfred que leem o arquivo (api, agendador, agentes e executor) por `RESOURCES_DIR`. Só `infra/compose.e2e.yml` faz isso. Quem
quiser ver vídeo no Compose local, sem o teste, faz a mesma coisa e monta a pasta nesses quatro serviços.

Rotas de teste dos dois serviços (só na rede interna do Compose; no e2e as portas são publicadas em `127.0.0.1:4140` e `127.0.0.1:4150`):

- `fake-video`: `GET /__fake/jobs` (os jobs aceitos), `GET /__fake/requests` (o que recebeu e se a credencial conferiu),
  `GET /__fake/counts` (o que **seria cobrado**: jobs e segundos, por protocolo), `GET` e `POST /__fake/config` (o comportamento) e
  `POST /__fake/reset`.
- `fake-r2`: `GET /__fake/objects` (o que está guardado, com o `sha256`), `GET /__fake/raw?key=` (os bytes), `GET /__fake/requests`,
  `GET` e `POST /__fake/config` (falha de `PUT` programada, arquivo cortado, espera) e `POST /__fake/reset`.

O comportamento do `fake-video` vem de variáveis opcionais (`FAKE_VIDEO_POLLS`, `FAKE_VIDEO_DEFECT_EVERY`, `FAKE_VIDEO_DEFECT_KINDS`,
`FAKE_VIDEO_DELAY_MS`, `FAKE_VIDEO_PUBLIC_URL`, tabela de `docs/IMPLEMENTATION.md` §4.2) e é mudado em tempo de teste por
`POST /__fake/config`. Os defeitos que ele injeta são os que as checagens e o Auditor têm de pegar: `landscape`, `too_short`, `no_audio`,
`not_mp4`, `wrong_product`, `garbled_text`, `brand_visible` e `provider_failed`.

No ritmo de teste (`infra/compose.e2e.yml`, e `e2e/stack/executor.ts` na pilha nativa) o X5 consulta o provedor a cada segundo
(`X5_POLL_SECONDS=1`); no padrão são 30 s, o da Especificação §10.6.

## 3. Ligar o vídeo de verdade **[dono]**

Nada disto foi feito, e o executor sobe sem nada disto: sem `VIDEO_PROVIDER` ele **sobe normalmente e se recusa a gerar** (cada pedido de
vídeo liberado termina `failed` com "sem provedor configurado", sem enviar nem cobrar; INV-011). A ordem importa, porque cada passo
fecha uma porta que o seguinte abre:

1. **Leia a licença e confirme (P3).** Leia os termos de uso comercial para anúncios pagos do provedor que vai usar (Kling: a licença
   da API; Veo: os termos da API Gemini/Veo). Se permitirem, mude `commercial_use_ok` para `true` na entrada dele em
   `knowledge/ops/video-providers.yaml` num pull request (a entrada traz um `TODO(owner)` para isso). Enquanto for `false`, a política
   não libera e o X5 recusa. Os preços (`price_per_second_usd_micros`) e as durações vêm de documentação pública e **nenhum foi
   conferido em chamada de verdade** (`verified: false`): confira na primeira chamada.
2. **Conta e chaves do provedor.** Kling: uma chave de acesso e uma secreta (o JWT é assinado com a secreta); Veo: uma chave da API.
   Guarde no cofre.
3. **O R2.** Crie o bucket dos vídeos e **dois tokens**: um **só de escrita** nesse bucket (do executor) e outro **só de leitura** (do
   `alfred-api`). Não use o mesmo para os dois (G-106). O endereço é `https://<conta>.r2.cloudflarestorage.com`; só `https`, sem
   redirecionamento.
4. **Os arquivos de segredos** (cifrados com sops, `infra/secrets/README.md`). No `executor.env`, descomente e preencha só o provedor
   escolhido e o R2: `VIDEO_PROVIDER`, as chaves do provedor, `R2_ENDPOINT`, `R2_BUCKET` e o par de escrita do R2. No `api.env`:
   `R2_ENDPOINT`, `R2_BUCKET` e o par de **leitura**. Na API o armazenamento é tudo ou nada: com `R2_ENDPOINT`, o que faltar vem
   listado de uma vez no boot. Uma chave de escrita no `api.env` derruba o boot (INV-001).
5. **Defina os três tetos no Jarvis** (tela Criativos, painel dos tetos), com a passkey. Comece pequeno: um vídeo de 10 s da Kling custa
   cerca de US$ 0,84 pela referência do arquivo. Sem os três, nenhum vídeo é gerado, e o painel avisa.
6. **A primeira rodada.** Peça criativos para **um** produto, abra o cartão da rodada (Decisões → Criativos, ou o aviso no WhatsApp) e leia
   o custo no pior caso antes de aprovar. Depois de aprovado, os vídeos seguem pelos três tetos, um a um.
7. **Compare a conta.** Para cada vídeo gerado, o custo entra no livro (`cost_ledger`) como estimativa; compare com a fatura do provedor
   e ajuste o preço em `video-providers.yaml` se divergir. O relatório por provedor (custo por vídeo aprovado, tempo, taxa de
   aprovação) é o que o bake-off (T-514) pede.
8. **O bake-off (T-514).** Dez vídeos por caminho, com contas de verdade, e a licença comercial lida. É a decisão de qual provedor fica
   como padrão (`default_provider` em `knowledge/ops/creatives.yaml`).

Para **parar**: tire `VIDEO_PROVIDER` do `executor.env` e reinicie o executor (ele passa a recusar), ou suba o kill switch para o nível 3.
Para **gastar menos**: baixe um teto. O que já foi gerado fica guardado.

## 4. Se algo não funciona

| Sintoma                                                                                       | O que é e o que fazer                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O cartão da rodada não abre; a execução para (`BLOCKED`) com uma frase                        | O motor confere antes de perguntar o que a política negaria sempre, e a frase diz qual: um dos três tetos sem valor; a licença do provedor não confirmada (P3); uma duração que o provedor não gera; um vídeo mais caro que o teto por vídeo; ou "Nenhum conceito desta rodada gera vídeo: todos pedem um criador de verdade". |
| O vídeo terminou `failed`: "A licença de uso comercial de ... ainda não foi confirmada"       | P3 (§3, passo 1). Confirme `commercial_use_ok` e reinicie api, agendador e executor (o arquivo é lido no boot).                                                                                                           |
| `failed`: "O executor não tem um provedor de vídeo configurado (VIDEO_PROVIDER)"              | O executor não tem `VIDEO_PROVIDER`: é a recusa de propósito (INV-011). Siga o §3.                                                                                                                                         |
| `failed`: "O vídeo pede X, mas o executor está configurado para Y"                            | O criativo foi pedido para um provedor e o executor gera com outro. Peça de novo com o provedor do executor, ou troque `VIDEO_PROVIDER`.                                                                                  |
| `failed`: "O preço de ... subiu depois da proposta"                                           | `video-providers.yaml` mudou entre a proposta e o envio. Nada foi cobrado; o Alfred precisa propor de novo.                                                                                                                |
| `failed`: "Não sei se ... recebeu este pedido"                                                | A conexão caiu no envio e o provedor não deixa conferir. **Não reenvie sem conferir**: veja o painel do provedor; se não houver cobrança, peça de novo.                                                                    |
| `failed`: "... não terminou em N min"                                                         | Passou de `X5_MAX_WAIT_MINUTES` (30). Confira o painel do provedor: se o vídeo sair depois, o custo é cobrado mesmo assim.                                                                                                 |
| `failed`: "O armazenamento recusou o vídeo" / "O executor não tem armazenamento configurado"  | O R2 recusou a escrita (token, bucket ou endereço) ou faltam `R2_*` no `executor.env`. **O custo já foi contado**: o vídeo foi gerado e pago, só não foi guardado.                                                         |
| `failed`: "O kill switch está no nível 3"                                                     | O kill switch congelou a geração. Depois de liberá-lo o Alfred precisa propor de novo.                                                                                                                                    |
| O Jarvis não mostra o vídeo (503 `creatives.media_unavailable`)                               | O `alfred-api` não tem `R2_ENDPOINT` (ou o R2 está fora do ar). O resto do Jarvis funciona. Confira o `api.env` e o token de leitura.                                                                                       |
| O executor não sobe: "R2_ENDPOINT é obrigatória com CONNECTORS_MODE=real"                     | Há `VIDEO_PROVIDER` e falta o R2: o boot lista tudo o que falta de uma vez. Tire `VIDEO_PROVIDER` ou complete o R2.                                                                                                        |
| Um vídeo ficou em `generating` sem andar                                                      | A varredura do X5 (`X5_SWEEP_SECONDS`, 30 s) o retoma até `X5_MAX_RESUMES` (3) vezes e depois o encerra com "A geração travou N vezes". Parar o executor é seguro (INV-011): o que estava liberado espera.                 |
| No e2e: o `up` não termina, ou o X5 recusa "licença"                                          | O `compose.e2e.yml` exige `E2E_RESOURCES_DIR` (o `e2e/stack` monta a pasta com a licença da Kling confirmada). Rodando `docker compose` à mão, defina-a (`node infra/scripts/licensed-resources.mjs --dir <pasta>`).        |
