# ADR-067 — Caixa de texto e anexos na conversa do Jarvis

- **Status:** Aceita
- **Origem:** o dono pediu em 02/12/2026: uma caixa de texto na conversa por voz, para colar um link ou mandar o que é difícil de falar, e um ícone de anexo para imagens (png, jpeg) e vídeos nos formatos mais conhecidos. Motivo: a voz pedia "me mande o link", e o Jarvis não tinha onde recebê-lo.
- **Data:** 2026-12-02

## Contexto

A conversa por voz (ADR-040, ADR-066) só recebia a fala. Não havia chat de texto, e a API não aceitava arquivo nenhum. Duas regras pesam sobre o desenho: **INV-001** (a API só tem a credencial de **leitura** do R2; escrever no armazenamento é do executor) e **INV-004** (tudo que vem de fora é dado, nunca instrução: um texto colado de uma página pode trazer uma ordem escondida).

## Decisão

**Texto**

1. A conversa ganha uma **caixa de texto**. O que o dono digita (ou cola) entra na chamada pelo mesmo caminho da fala (`sendText` do SDK da Ultravox), e aparece na conversa como "Você (texto)".
2. **Texto digitado nunca vale como prova de fala (INV-026 não muda).** Só a fala final do dono, relatada pelo Jarvis, confirma um `decide`. Escrever "confirmo 214" não confirma nada: o texto não passa pela rota `heard`.
3. **Texto colado é dado (INV-004).** Antes de o texto entrar na chamada, a tela o declara ao servidor (`POST /api/voice/session/:id/typed`). O servidor aplica a mesma regra da fala com citação e mais duas, determinísticas e sem modelo: mais de uma linha, ou mais de 280 caracteres, é conteúdo de fora. Nessa vez as ferramentas de **proposta** da voz ficam desligadas; a próxima mensagem curta as religa. Um link sozinho, ou uma frase curta, é do próprio dono (é o argumento de `submit_product`). O texto não é guardado.

**Anexos**

4. **Formatos (fechados, por assinatura do arquivo, nunca pelo nome nem pelo tipo declarado):** imagens PNG, JPEG, WebP e GIF; vídeos MP4, MOV (QuickTime) e WebM. O tipo declarado pelo navegador precisa bater com a assinatura, senão o envio é recusado. SVG, HEIC, AVI, MKV e qualquer outro formato ficam de fora (SVG executa código; os demais ainda não têm uso). No iPhone, a tela só oferece os formatos acima, e o sistema converte a foto HEIC para JPEG sozinho.
5. **Limites em configuração** (`ATTACHMENT_MAX_IMAGE_BYTES` 10 MiB, `ATTACHMENT_MAX_VIDEO_BYTES` 64 MiB, `ATTACHMENT_MAX_TOTAL_BYTES` 2 GiB). Acima do limite do arquivo: 413. Acima do total: 507 e o aviso "o espaço dos anexos acabou" (INV-011: o padrão seguro é parar).
6. **Onde o arquivo fica.** A API não escreve no R2 (INV-001), então o arquivo vai para o **Postgres** (`owner_attachments`, coluna `bytea`, somente acréscimo: sem `UPDATE` nem `DELETE`, INV-006). Mover para o R2 é um passo futuro do executor, sem mudar a API. Nenhum nome de arquivo é guardado (o nome nunca vem de fora, como no proxy do vídeo). O mesmo conteúdo enviado duas vezes é uma linha só (`sha256` único).
7. **Toda entrada vira evento:** `owner.attachment.received` no Ledger (id, tipo, tamanho, `sha256`, a chamada; nunca o conteúdo), na mesma transação do `INSERT` (INV-009).
8. **Leitura segura.** `GET /api/attachments/:id/content` devolve o tipo FIXO da assinatura guardada (nunca o que veio de fora), com `nosniff`, `Content-Security-Policy: sandbox`, `Content-Disposition: inline` sem nome e cache `private`. O Jarvis só mostra a miniatura da imagem e o ícone do vídeo; não executa nada.
9. **Borda.** O Caddy do domínio limita o corpo a 2 MB em toda a API; só `POST /api/attachments` passa a aceitar até 70 MB. O resto do limite não muda.
10. **O modelo da voz não vê o arquivo.** Depois do envio, durante a chamada, a tela diz ao modelo uma linha curta ("o dono anexou uma imagem PNG de 1,2 MB"), tratada como texto de fora. O uso do anexo pelos agentes (a página, os criativos) é uma decisão seguinte (T-1527) e entra com o limite de que o conteúdo é dado não confiável.

## Riscos e o que não está provado

- **Metadados da imagem** (como o GPS da foto) ficam no arquivo guardado. Ele só sai para a sessão do dono; nenhum agente o lê ainda.
- **Vídeo grande pelo celular** depende da rede; o envio é um pedido único (sem retomada). Se falhar, o dono reenvia.
- **Banco maior:** vídeos no Postgres aumentam o backup. O teto total (2 GiB) limita isso; a migração para o R2 é o fim planejado.
- **Safari no iPhone** (seletor de arquivos, câmera, tamanho): só provado no Chromium.

## Reversão

`git revert`: saem a caixa de texto, as rotas e a regra do Caddy. A migração `0046` é reversível, mas **falha de propósito** se já houver anexo guardado (nada se apaga, INV-006); nesse caso exporte os arquivos antes. O evento fica no catálogo.
