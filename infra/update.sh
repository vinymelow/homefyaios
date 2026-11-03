#!/usr/bin/env bash
# Homefy AI OS — atualizar pela linha de comando (M11; ADR-051 "Reversão"; IMPLEMENTATION.md §17.6; docs/runbooks/vps-install.md).
#
# A reserva da tela Configurações → Atualizar: o MESMO caminho do alfred-updater, em shell, para quando a interface não responde.
#   cópia do banco → baixar a versão (imagens e pacote) → completar segredos → migrar → subir → saúde; se falhar, volta à anterior.
#
#   sudo bash /opt/homefy/current/infra/update.sh --version 2026.10.29.57 [--dir /opt/homefy] [--dry-run]
#   sudo bash /opt/homefy/current/infra/update.sh --rollback            # volta para a versão anterior (state/previous)
#
# Fica no Ledger? Não: o Ledger recebe a atualização feita pela tela. Esta é a porta de emergência; o que ela fez fica em $DIR/state e no
# log do terminal. Depois, a tela Saúde mostra a versão no ar.
set -Eeuo pipefail
umask 027

readonly VERSION_RE='^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{1,6}$'
readonly IMAGES=(alfred alfred-executor alfred-updater jarvis)
readonly PROJECT=homefy

DIR=/opt/homefy
VERSION=""
ROLLBACK=0
DRY_RUN=0

say() { printf '%s\n' "$*"; }
step() { printf '\n▶ %s\n' "$*"; }
die() {
  printf '✖ %s\n' "$*" >&2
  exit 1
}
run() {
  if [[ $DRY_RUN == 1 ]]; then printf '  + %s\n' "$*"; else "$@"; fi
}
dk() { docker --config "$DIR/docker" "$@"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) VERSION="${2:-}"; shift 2 ;;
    --rollback) ROLLBACK=1; shift ;;
    --dir) DIR="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h | --help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "opção desconhecida: $1" ;;
  esac
done
DIR="${DIR%/}"
[[ $DIR =~ ^/[A-Za-z0-9._/-]+$ && $DIR != *..* ]] || die "--dir inválido"
[[ $DRY_RUN == 1 || "$(id -u)" == 0 ]] || die "rode como root (sudo bash update.sh …)"
[[ -f $DIR/homefy.env && -f $DIR/state/current ]] || die "não achei a instalação em $DIR (rode o install.sh antes)"

CURRENT="$(<"$DIR/state/current")"
PREVIOUS="$( [[ -f $DIR/state/previous ]] && cat "$DIR/state/previous" || true)"
REGISTRY="$(grep -E '^UPDATER_IMAGE_REPO=' "$DIR/secrets/updater.env" 2>/dev/null | cut -d= -f2- || true)"
[[ $REGISTRY =~ ^ghcr\.io/[a-z0-9][a-z0-9-]{0,38}$ ]] || die "UPDATER_IMAGE_REPO ausente em $DIR/secrets/updater.env"
DOCKER_GID="$(grep -E '^DOCKER_GID=' "$DIR/homefy.env" | cut -d= -f2-)"

if [[ $ROLLBACK == 1 ]]; then
  [[ -n $PREVIOUS ]] || die "não há versão anterior registrada"
  VERSION="$PREVIOUS"
fi
[[ $VERSION =~ $VERSION_RE ]] || die "--version no formato AAAA.MM.DD.N (ou --rollback)"
[[ $VERSION != "$CURRENT" ]] || die "o sistema já está na versão $VERSION"

compose_for() { # compose_for <versão>
  local infra="$DIR/releases/$1/infra"
  COMPOSE=(compose --project-name "$PROJECT" --project-directory "$infra"
    --env-file "$DIR/homefy.env" --env-file "$DIR/releases/$1/release.env"
    -f "$infra/compose.yml" -f "$infra/compose.prod.yml" -f "$DIR/compose.resources.yml")
}

backup() {
  step "Cópia do banco (antes de mudar qualquer coisa)"
  local ref
  ref="$(date -u +%Y%m%dT%H%M%SZ)-antes-de-$VERSION.dump"
  compose_for "$CURRENT"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + pg_dump → $DIR/backups/$ref"
    return 0
  fi
  dk "${COMPOSE[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$DIR/backups/$ref.partial"
  [[ -s $DIR/backups/$ref.partial ]] || die "a cópia do banco saiu vazia; nada foi mudado"
  mv "$DIR/backups/$ref.partial" "$DIR/backups/$ref"
  chmod 0640 "$DIR/backups/$ref"
  say "  $DIR/backups/$ref"
}

prepare() {
  step "Baixando a versão $VERSION"
  local name
  for name in "${IMAGES[@]}"; do run dk pull --quiet "$REGISTRY/$name:$VERSION"; done
  local release="$DIR/releases/$VERSION"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + pacote de infraestrutura em $release; segredos novos completados sem rede"
    return 0
  fi
  if [[ ! -f $release/release.env ]]; then
    rm -rf "$release"
    mkdir -p "$release"
    local id
    id="$(dk create "$REGISTRY/alfred:$VERSION")"
    dk cp "$id:/app/infra" "$release/" >/dev/null
    dk rm -f "$id" >/dev/null
    {
      printf 'HOMEFY_VERSION=%s\n' "$VERSION"
      printf 'ALFRED_IMAGE=%s/alfred:%s\n' "$REGISTRY" "$VERSION"
      printf 'ALFRED_EXECUTOR_IMAGE=%s/alfred-executor:%s\n' "$REGISTRY" "$VERSION"
      printf 'ALFRED_UPDATER_IMAGE=%s/alfred-updater:%s\n' "$REGISTRY" "$VERSION"
      printf 'JARVIS_IMAGE=%s/jarvis:%s\n' "$REGISTRY" "$VERSION"
    } >"$release/release.env"
    chgrp -R "$DOCKER_GID" "$release"
    chmod -R g+rX "$release"
  fi
  dk run --rm --network none --user 0:0 -v "$DIR:$DIR" --entrypoint node "$REGISTRY/alfred:$VERSION" \
    /app/infra/scripts/init-secrets.mjs --profile vps --dir "$DIR/secrets" --group-id "$DOCKER_GID"
}

healthy() { # healthy <versão>
  compose_for "$1"
  local deadline=$((SECONDS + ${HOMEFY_HEALTH_TIMEOUT:-180}))
  while ((SECONDS < deadline)); do
    if dk "${COMPOSE[@]}" ps --format json 2>/dev/null | python3 -c '
import json, sys
text = sys.stdin.read().strip()
rows = json.loads(text) if text.startswith("[") else [json.loads(l) for l in text.splitlines() if l.strip()]
bad = [r.get("Service") for r in rows if r.get("Service") not in ("migrate",)
       and (r.get("State") != "running" or r.get("Health") not in ("", "healthy"))]
sys.exit(0 if rows and not bad else 1)
'; then
      return 0
    fi
    sleep 5
  done
  return 1
}

switch_to() { # switch_to <versão>: migrar e subir (o updater junto: aqui ninguém está dentro dele)
  compose_for "$1"
  run dk "${COMPOSE[@]}" run --rm migrate
  run dk "${COMPOSE[@]}" up -d --remove-orphans
}

commit() {
  printf '%s\n' "$CURRENT" >"$DIR/state/previous"
  printf '%s\n' "$VERSION" >"$DIR/state/current"
  ln -sfn "releases/$VERSION" "$DIR/current"
}

main() {
  say "De $CURRENT para $VERSION."
  [[ $DRY_RUN == 1 ]] && say "Modo --dry-run: nada será mudado."
  backup
  prepare
  step "Migrar e subir a versão $VERSION"
  if switch_to "$VERSION" && { [[ $DRY_RUN == 1 ]] || healthy "$VERSION"; }; then
    [[ $DRY_RUN == 1 ]] || commit
    say ""
    say "✔ Versão $VERSION no ar. Cópia do banco em $DIR/backups."
    local jarvis_domain
    jarvis_domain="$(grep -E '^JARVIS_PUBLIC_HOST=' "$DIR/secrets/caddy.env" 2>/dev/null | cut -d= -f2- || true)"
    if [[ -n $jarvis_domain && $jarvis_domain != jarvis.localhost ]]; then
      say "  Jarvis no domínio: https://$jarvis_domain (atrás do login Google; crie o DNS A antes e depois siga docs/runbooks/jarvis-dominio.md)"
    fi
    return 0
  fi
  step "A versão $VERSION não ficou saudável: voltando para a $CURRENT"
  switch_to "$CURRENT"
  if healthy "$CURRENT"; then
    die "atualização desfeita: o sistema segue na versão $CURRENT. Mande este log ao agente de código"
  fi
  die "a volta para a $CURRENT também falhou. Restaure a cópia do banco (docs/runbooks/vps-install.md) e chame o agente de código"
}

main
