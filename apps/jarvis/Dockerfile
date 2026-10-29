# syntax=docker/dockerfile:1.7

# Imagem do Jarvis (T-009): Next.js em modo `standalone` (servidor Node mínimo, sem node_modules inteiro).
# O contexto de build é a RAIZ do repositório:
#   docker build -f apps/jarvis/Dockerfile -t jarvis:local .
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
    with-ca pnpm install --frozen-lockfile --filter "@homefy/jarvis..."

COPY apps/jarvis apps/jarvis
COPY packages packages
# Onde está o alfred-api na rede do Compose. As reescritas de /api e /auth do `next.config.ts` são resolvidas no BUILD;
# atrás do Caddy elas nem chegam a valer (ele manda /api e /auth direto à Alfred), mas sem o Caddy (local, testes de
# ponta a ponta) são o caminho. É um endereço interno, nunca vai ao navegador (INV-008).
ARG ALFRED_INTERNAL_URL=http://alfred-api:3001
ENV NEXT_TELEMETRY_DISABLED=1 \
    ALFRED_INTERNAL_URL=${ALFRED_INTERNAL_URL}
RUN pnpm --filter @homefy/jarvis build
# O Next leva o `sharp` (e o libvips, ~40 MB e histórico de CVEs) só para o otimizador de imagens, que o Jarvis não usa
# (`images.unoptimized` no next.config.ts). Sai ANTES da cópia para a imagem final (apagar depois não encolhe a imagem).
# O teste de ponta a ponta contra a imagem prova que nada depende dele.
RUN rm -rf apps/jarvis/.next/standalone/node_modules/.pnpm/@img* apps/jarvis/.next/standalone/node_modules/.pnpm/sharp* \
    apps/jarvis/.next/standalone/node_modules/sharp apps/jarvis/.next/standalone/node_modules/@img

# ---------------------------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG REVISION=local
# A versão da publicação (M11; T-1113), a mesma tag que o CI dá às imagens do Alfred.
ARG VERSION=local
LABEL org.opencontainers.image.title="jarvis" \
      org.opencontainers.image.source="https://github.com/vinymelow/homefyaios" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"
# HOSTNAME=0.0.0.0: o Docker define HOSTNAME como o id do contêiner e o Next escutaria só nesse nome.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/jarvis/.next/standalone ./
COPY --from=build /repo/apps/jarvis/.next/static ./apps/jarvis/.next/static
# Os estáticos da escuta local (modelos ONNX versionados e o runtime WASM copiado no build): o `standalone` não os leva sozinho.
COPY --from=build /repo/apps/jarvis/public ./apps/jarvis/public
USER node
EXPOSE 3000
CMD ["node", "apps/jarvis/server.js"]
