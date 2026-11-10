# syntax=docker/dockerfile:1.7

# Imagem do Alfred (T-009): UMA imagem para os processos (api, scheduler, agents, executor e, só em desenvolvimento e
# testes, a Shopify, a Evolution, a Ultravox, o provedor de vídeo e o R2 falsos de rede) e para a CLI `alfred` (IMPLEMENTATION.md §4.1 e §4.4).
# O que muda entre eles é só o comando.
# O contexto de build é a RAIZ do repositório:
#   docker build -f apps/alfred/Dockerfile -t alfred:local .
#
# A base fica fixada por digest (cadeia de suprimentos, §16.1): trocá-la é um pull request revisado.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20
# A arquitetura de destino (`TARGETARCH`) escolhe o binário da CLI da Dreamina do estágio `executor`. O BuildKit a oferece sozinha no
# escopo global; declarar `ARG TARGETARCH` aqui a esvaziaria e o nome do estágio (`dreamina-${TARGETARCH}`) viraria `dreamina-`.

# ---------------------------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
# Só quando uma rede reassina o TLS (proxy corporativo, CI com inspeção): a CA entra como SEGREDO de build
# (`--secret id=extra_ca,src=ca.pem`) e não fica na imagem. Sem o segredo, `with-ca` não muda nada.
RUN printf '#!/bin/sh\n[ -f /run/secrets/extra_ca ] && export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca\nexec "$@"\n' > /usr/local/bin/with-ca \
    && chmod +x /usr/local/bin/with-ca
# pnpm na versão fixada em package.json; o lockfile fixa todo o resto (--frozen-lockfile: nada de "resolver de novo").
RUN --mount=type=secret,id=extra_ca,required=false \
    with-ca npm install --global pnpm@10.28.0

# Só os manifestos primeiro: a instalação fica em cache enquanto as dependências não mudam.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/alfred/package.json apps/alfred/
COPY apps/jarvis/package.json apps/jarvis/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/html/package.json packages/html/
COPY packages/policy/package.json packages/policy/
COPY packages/ui-tokens/package.json packages/ui-tokens/
COPY tools/package.json tools/
COPY e2e/package.json e2e/
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,target=/root/.local/share/pnpm/store \
    with-ca pnpm install --frozen-lockfile --filter "@homefy/alfred..."

COPY apps/alfred apps/alfred
COPY packages packages
# O que o Alfred LÊ em tempo de execução (playbooks, políticas, léxicos, os agentes e as skills, e o lock dos prompts) vai junto
# do código, em `dist/resources` (apps/alfred/build.ts). O `.dockerignore` deixa de fora só os ganchos e as configurações locais.
COPY knowledge knowledge
COPY .claude/agents .claude/agents
COPY .claude/skills .claude/skills
COPY .claude/prompts.lock.json .claude/prompts.lock.json
RUN pnpm --filter @homefy/alfred build

# ---------------------------------------------------------------------------------------------------------------
# O Claude Agent SDK (ADR-007; G-200). O `dist/` é um pacote só, mas o SDK não entra nele: é carregado em tempo de execução
# (`agents/runner.sdk.ts`) e traz um binário próprio. Sem ele o `alfred-agents` em modo real não sobe (auditoria de 10/11/2026: nenhuma imagem
# o tinha). A versão é a fixada no lockfile (INV-007). Só o binário da libc desta base (glibc) fica: o da musl é peso morto.
FROM build AS agent-sdk
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter @homefy/alfred deploy --legacy --prod /out/deploy \
    && find /out/deploy/node_modules -maxdepth 6 -type d -name 'claude-agent-sdk-*-musl*' -prune -exec rm -rf {} + \
    && test -f /out/deploy/node_modules/@anthropic-ai/claude-agent-sdk/package.json

# ---------------------------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG REVISION=local
# A versão da publicação (M11; T-1113): `AAAA.MM.DD.N`, a tag que o CI dá à imagem. O updater lê este rótulo na imagem do canal `stable`.
ARG VERSION=local
LABEL org.opencontainers.image.title="alfred" \
      org.opencontainers.image.source="https://github.com/vinymelow/homefyaios" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps \
    HOMEFY_VERSION=${VERSION}
WORKDIR /app
# O artefato é só o `dist/` (código empacotado, mapas de fonte e as migrações SQL): sem node_modules, sem código-fonte.
COPY --from=build /repo/apps/alfred/dist ./dist
# As dependências de execução que NÃO estão no pacote: hoje, o Claude Agent SDK. O build falha aqui se ele não carregar (G-200).
COPY --from=agent-sdk /out/deploy/node_modules ./node_modules
RUN ["node", "-e", "import('@anthropic-ai/claude-agent-sdk').then((m)=>{if(typeof m.query!=='function')throw new Error('SDK sem query()')}).catch((e)=>{console.error(e);process.exit(1)})"]
# O pacote de infraestrutura desta versão (M11; ADR-051): a VPS não tem o repositório; o instalador e o updater o tiram daqui (Compose,
# Caddy, o gerador de segredos e os scripts da VPS). Os segredos nunca entram (.dockerignore).
COPY infra/ ./infra/
USER node
EXPOSE 3001
CMD ["node", "dist/main.api.js"]

# ---------------------------------------------------------------------------------------------------------------
# A CLI oficial da Dreamina (M11; ADR-050 ponto 1; INV-007), FIXADA: a 1.2.0 do diretório de instalação versionado da Dreamina
# (`canvas-cli/install/2_0_0_22`), conferida pelo sha256 publicado ao lado (`payload.sha256` do mesmo diretório; o binário instalado à mão em
# 28/10 tem o mesmo hash). Só o binário, baixado e conferido pelo BuildKit (`ADD --checksum`), um por
# arquitetura (o instalador não é usado). Trocar de versão = trocar a URL e os dois hashes, `DREAMINA_CLI_VERSION` em @homefy/contracts/dreamina e rodar os testes de
# contrato (apps/alfred/test/connectors/dreamina.contract.test.ts). Ela vai SÓ para a imagem do executor (o estágio `executor`, abaixo).
FROM ${NODE_IMAGE} AS dreamina-amd64
ADD --checksum=sha256:afa4e9ad16fc521a92bf1a65425bf0bfe21df87d089fc4151eb63cf7d70fe436 \
    https://dreamina.capcut.com/canvas-cli/install/2_0_0_22/dreamina-canvas_linux_amd64 /out/dreamina-canvas
FROM ${NODE_IMAGE} AS dreamina-arm64
ADD --checksum=sha256:b171c8930d1433867b62b7f57a13cb1fe57973fe50f0095ec1828298ea1be61a \
    https://dreamina.capcut.com/canvas-cli/install/2_0_0_22/dreamina-canvas_linux_arm64 /out/dreamina-canvas
FROM dreamina-${TARGETARCH} AS dreamina-cli
# O volume privado da sessão (`DREAMINA_HOME`): nasce vazio e do usuário node; o Compose monta o volume nomeado por cima.
RUN mkdir -p /out/home && chmod 0700 /out/home

# A imagem do `alfred-executor`: a mesma do runtime, mais a CLI fixada (o único processo que fala com a Dreamina, INV-001).
#   docker build -f apps/alfred/Dockerfile --target executor -t alfred-executor:local .
FROM runtime AS executor
# Os certificados HTTPS do sistema (G-196). A base `node:*-slim` não os traz (`/etc/ssl/certs` nem existe) e a CLI da Dreamina é um programa à
# parte, que lê o pacote do SISTEMA, não o do Node: sem ele o login falha em `cli.passport_request_failed`, sem dizer a causa. O pacote sai do
# próprio Node (as CAs da Mozilla que ele traz, fixadas pelo digest da base, INV-007), sem apt e sem rede no build. Falha o build se vier vazio.
USER root
RUN ["node", "-e", "const fs=require('node:fs'),tls=require('node:tls');const list=tls.rootCertificates;if(list.length<100)throw new Error('pacote de CAs vazio');fs.mkdirSync('/etc/ssl/certs',{recursive:true});fs.writeFileSync('/etc/ssl/certs/ca-certificates.crt',list.join('\\n')+'\\n')"]
COPY --from=dreamina-cli --chmod=0755 /out/dreamina-canvas /usr/local/bin/dreamina-canvas
COPY --from=dreamina-cli --chown=node:node /out/home /var/lib/dreamina
# A versão instalada é a fixada (o boot do executor confere de novo, INV-007).
RUN ["/usr/local/bin/dreamina-canvas", "--format", "json", "version"]
USER node
CMD ["node", "dist/main.executor.js"]

# ---------------------------------------------------------------------------------------------------------------
# A CLI do Docker e o plugin do Compose (M11; ADR-051), FIXADOS pelo digest da imagem oficial `docker:29.8.2-cli` (INV-007, INV-024). Vão SÓ
# para a imagem do `alfred-updater`, o único processo que fala com o daemon (pelo socket montado em compose.prod.yml).
FROM docker:29.8.2-cli@sha256:35cfcf893c20f2931f4909151b5407aaaeab711277de7ce8b8f521f095d54c32 AS docker-cli

#   docker build -f apps/alfred/Dockerfile --target updater -t alfred-updater:local .
FROM runtime AS updater
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
RUN ["/usr/local/bin/docker", "--version"]
USER node
CMD ["node", "dist/main.updater.js"]

# O padrão (sem `--target`): a imagem dos outros processos, SEM a CLI da Dreamina.
FROM runtime AS app
