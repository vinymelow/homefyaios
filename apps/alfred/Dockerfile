# syntax=docker/dockerfile:1.7

# Imagem do Alfred (T-009): UMA imagem para os processos (api, scheduler, agents, executor e, só em desenvolvimento e
# testes, a Shopify, a Evolution, a Ultravox, o provedor de vídeo e o R2 falsos de rede) e para a CLI `alfred` (IMPLEMENTATION.md §4.1 e §4.4).
# O que muda entre eles é só o comando.
# O contexto de build é a RAIZ do repositório:
#   docker build -f apps/alfred/Dockerfile -t alfred:local .
#
# A base fica fixada por digest (cadeia de suprimentos, §16.1): trocá-la é um pull request revisado.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20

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
FROM ${NODE_IMAGE} AS runtime
ARG REVISION=local
LABEL org.opencontainers.image.title="alfred" \
      org.opencontainers.image.source="https://github.com/vinymelow/homefyaios" \
      org.opencontainers.image.revision="${REVISION}"
ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps
WORKDIR /app
# O artefato é só o `dist/` (código empacotado, mapas de fonte e as migrações SQL): sem node_modules, sem código-fonte.
COPY --from=build /repo/apps/alfred/dist ./dist
USER node
EXPOSE 3001
CMD ["node", "dist/main.api.js"]
