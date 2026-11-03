#!/usr/bin/env bash
# Homefy AI OS — instalação na VPS do dono (M11; ADR-051 ponto 1, ADR-053 ponto 6; IMPLEMENTATION.md §17.6; docs/runbooks/vps-install.md).
#
# Roda UMA vez, como root, numa VPS Ubuntu (22.04 ou 24.04; o plano mínimo é o KVM 2: 2 vCPU, 8 GB, 100 GB). Rodar de novo é seguro:
# nada que existe é trocado (senhas, chaves do cofre, sessões, banco), só o que falta é feito.
#
#   1. confere a máquina (sistema, CPU, memória, disco, portas 80 e 443);
#   2. instala o Docker (repositório oficial) e a Tailscale, se faltarem; entra na Tailscale (o Jarvis só abre dentro dela, ADR-016);
#   3. entra no GHCR com um token SÓ de leitura de pacotes (nunca gravado no repositório; fica em $DIR/docker, 0640);
#   4. baixa as imagens da versão (nada é compilado na VPS) e tira delas o pacote de infraestrutura;
#   5. gera na própria máquina a senha de cada papel do banco, o segredo de sessão, o segredo do webhook da Evolution e o par de chaves de
#      cada processo do cofre. NADA de loja, WhatsApp, R2, Meta ou healthchecks.io: isso é na tela Conexões (ADR-053);
#   6. escreve os limites de memória e CPU desta máquina (compose.resources.yml);
#   7. sobe a pilha com HTTPS no domínio (Caddy) e espera a saúde;
#   8. imprime o link de convite do primeiro acesso (uso único) — só se ainda não há passkey.
#
# Uso (o agente de código monta o comando com você):
#   sudo bash install.sh --domain alfred.homefyshop.online --ghcr-user vinymelow [--email voce@exemplo.com] [--version 2026.10.29.57]
#        [--jarvis-host jarvis.homefyshop.online | off] [--tailscale-authkey tskey-…] [--dir /opt/homefy] [--registry ghcr.io/vinymelow] [--dry-run]
#
# --jarvis-host (M13; ADR-056): o endereço do Jarvis no domínio, atrás do login Google. Sem a opção, `jarvis.<domínio-pai>` (de alfred.homefyshop.online:
# jarvis.homefyshop.online); `off` desliga. Crie o DNS A dele (o mesmo IP do --domain) antes de usar; docs/runbooks/jarvis-dominio.md.
#
# Só o que sobe a interface: o domínio (webhooks e voz), a Tailscale (o Jarvis) e o token de leitura do GHCR (as imagens). O e-mail é opcional
# (o Let's Encrypt avisa por ele quando um certificado está para vencer). Loja, WhatsApp, R2, Meta, Anthropic… vão na tela Conexões.
#
# O token do GHCR (classic, só `read:packages`): reaproveita o `docker login ghcr.io` do comando do runbook; senão pela entrada
# (`--token-stdin`), pela variável HOMEFY_GHCR_TOKEN ou digitado quando o script pede (sem eco). Nunca por argumento (ficaria no
# histórico do terminal). Se já está logado em $DIR/docker, não pede de novo.
#
# --dry-run mostra o que faria, sem mudar nada. --skip-checks pula a conferência da máquina (só para testes).
set -Eeuo pipefail
umask 027

readonly VERSION_RE='^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{1,6}$'
readonly IMAGES=(alfred alfred-executor alfred-updater jarvis)
readonly PROJECT=homefy

DIR=/opt/homefy
REGISTRY=ghcr.io/vinymelow
GHCR_USER=""
DOMAIN=""
EMAIL=""
JARVIS_HOST=""
VERSION=""
TS_AUTHKEY=""
HQ_HOST=""
TOKEN_STDIN=0
DRY_RUN=0
SKIP_CHECKS=0

say() { printf '%s\n' "$*"; }
step() { printf '\n▶ %s\n' "$*"; }
warn() { printf '⚠ %s\n' "$*" >&2; }
die() {
  printf '✖ %s\n' "$*" >&2
  exit 1
}

# Executa, ou só mostra no modo --dry-run. Nunca recebe segredo em argumento.
run() {
  if [[ $DRY_RUN == 1 ]]; then
    printf '  + %s\n' "$*"
  else
    "$@"
  fi
}

usage() {
  sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --domain) DOMAIN="${2:-}"; shift 2 ;;
      --email) EMAIL="${2:-}"; shift 2 ;;
      --jarvis-host) JARVIS_HOST="${2:-}"; shift 2 ;;
      --whatsapp | --shop | --healthchecks-url)
        die "$1 não é mais do instalador: conecte na tela Conexões depois de instalar (ADR-053)" ;;
      --ghcr-user) GHCR_USER="${2:-}"; shift 2 ;;
      --version) VERSION="${2:-}"; shift 2 ;;
      --tailscale-authkey) TS_AUTHKEY="${2:-}"; shift 2 ;;
      --hq-host) HQ_HOST="${2:-}"; shift 2 ;;
      --dir) DIR="${2:-}"; shift 2 ;;
      --registry) REGISTRY="${2:-}"; shift 2 ;;
      --token-stdin) TOKEN_STDIN=1; shift ;;
      --dry-run) DRY_RUN=1; shift ;;
      --skip-checks) SKIP_CHECKS=1; shift ;;
      -h | --help) usage; exit 0 ;;
      *) die "opção desconhecida: $1 (use --help)" ;;
    esac
  done
  local problems=()
  [[ $DOMAIN =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
    problems+=("--domain (ex.: alfred.homefyshop.online)")
  [[ -z $JARVIS_HOST || $JARVIS_HOST == off || $JARVIS_HOST =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
    problems+=("--jarvis-host (um domínio, ex.: jarvis.homefyshop.online, ou off)")
  [[ -z $EMAIL || $EMAIL =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || problems+=("--email (contato do certificado HTTPS)")
  [[ $REGISTRY =~ ^ghcr\.io/[a-z0-9][a-z0-9-]{0,38}$ ]] || problems+=("--registry (só ghcr.io/<dono>, em minúsculas)")
  [[ -z $VERSION || $VERSION =~ $VERSION_RE ]] || problems+=("--version (AAAA.MM.DD.N)")
  [[ $DIR =~ ^/[A-Za-z0-9._/-]+$ && $DIR != *..* ]] || problems+=("--dir (caminho absoluto simples)")
  [[ -z $GHCR_USER || $GHCR_USER =~ ^[A-Za-z0-9-]{1,39}$ ]] || problems+=("--ghcr-user")
  if [[ ${#problems[@]} -gt 0 ]]; then
    printf '✖ Falta ou está errado:\n' >&2
    printf '  - %s\n' "${problems[@]}" >&2
    exit 2
  fi
  DIR="${DIR%/}"
}

need_root() {
  [[ $DRY_RUN == 1 ]] && return 0
  [[ "$(id -u)" == 0 ]] || die "rode como root (sudo bash install.sh …)"
}

# --- 1. A máquina -----------------------------------------------------------------------------------------------------------
check_machine() {
  step "Conferindo a máquina"
  if [[ $SKIP_CHECKS == 1 ]]; then
    say "  (pulado: --skip-checks)"
    return 0
  fi
  local id="" version=""
  if [[ -r /etc/os-release ]]; then
    id="$(. /etc/os-release && printf '%s' "${ID:-}")"
    version="$(. /etc/os-release && printf '%s' "${VERSION_ID:-}")"
  fi
  if [[ $id != ubuntu ]]; then
    die "sistema não suportado: $id $version (use Ubuntu 22.04 ou 24.04)"
  fi
  [[ $version == 22.04 || $version == 24.04 ]] || warn "Ubuntu $version não foi testado (o testado é 24.04)"
  case "$(uname -m)" in
    x86_64 | aarch64) ;;
    *) die "arquitetura não suportada: $(uname -m)" ;;
  esac
  local cpus mem_kb disk_kb
  cpus="$(nproc)"
  mem_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  disk_kb="$(df -Pk "$(dirname "$DIR")" | awk 'NR == 2 {print $4}')"
  say "  $cpus vCPU · $((mem_kb / 1024 / 1024)) GB de RAM · $((disk_kb / 1024 / 1024)) GB livres"
  [[ $cpus -ge 2 ]] || die "precisa de pelo menos 2 vCPU"
  [[ $mem_kb -ge 3500000 ]] || die "precisa de pelo menos 4 GB de RAM (o plano mínimo é o KVM 2, 8 GB)"
  [[ $mem_kb -ge 7300000 ]] || warn "menos de 8 GB de RAM: a pilha roda apertada (o plano mínimo é o KVM 2)"
  [[ $disk_kb -ge 20000000 ]] || die "precisa de pelo menos 20 GB livres em $(dirname "$DIR")"
  if command -v ss >/dev/null 2>&1; then
    local busy
    busy="$(ss -Hltn '( sport = :80 or sport = :443 )' 2>/dev/null | wc -l)"
    if [[ $busy -gt 0 ]] && ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q "^${PROJECT}-caddy"; then
      die "as portas 80/443 já estão em uso por outro programa (o Caddy precisa delas para o HTTPS)"
    fi
  fi
}

# --- 2. Docker e Tailscale ----------------------------------------------------------------------------------------------------
install_docker() {
  step "Docker"
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    say "  já instalado ($(docker --version 2>/dev/null | cut -d, -f1))"
    return 0
  fi
  say "  instalando do repositório oficial (download.docker.com)"
  run apt-get update -qq
  run apt-get install -y -qq ca-certificates curl
  run install -m 0755 -d /etc/apt/keyrings
  run curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  run chmod a+r /etc/apt/keyrings/docker.asc
  local arch codename
  arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
  codename="$(. /etc/os-release 2>/dev/null && printf '%s' "${VERSION_CODENAME:-noble}")"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + escreve /etc/apt/sources.list.d/docker.list ($arch, $codename)"
  else
    printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
      "$arch" "$codename" >/etc/apt/sources.list.d/docker.list
  fi
  run apt-get update -qq
  run apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  run systemctl enable --now docker
}

json_field() { # json_field <python-expression-over-d> (lê JSON da entrada)
  python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"
}

setup_tailscale() {
  step "Tailscale (o Jarvis só abre dentro da sua rede privada)"
  if [[ -n $HQ_HOST ]]; then
    say "  endereço do Jarvis informado: $HQ_HOST"
    TS_IP="${TS_IP:-}"
    return 0
  fi
  if ! command -v tailscale >/dev/null 2>&1; then
    say "  instalando (pacote oficial da Tailscale)"
    if [[ $DRY_RUN == 1 ]]; then
      say "  + curl -fsSL https://tailscale.com/install.sh | sh"
    else
      curl -fsSL https://tailscale.com/install.sh | sh
    fi
  fi
  if [[ $DRY_RUN == 1 ]]; then
    say "  + tailscale up --hostname homefy"
    HQ_HOST="homefy.sua-rede.ts.net"
    TS_IP="100.64.0.1"
    return 0
  fi
  local state
  state="$(tailscale status --json 2>/dev/null | json_field "d.get('BackendState','')" || true)"
  if [[ $state != Running ]]; then
    say "  entrando na Tailscale: abra o link que aparecer e autorize esta máquina"
    if [[ -n $TS_AUTHKEY ]]; then
      tailscale up --hostname homefy --auth-key "$TS_AUTHKEY"
    else
      tailscale up --hostname homefy
    fi
  fi
  HQ_HOST="$(tailscale status --json | json_field "d['Self']['DNSName'].rstrip('.')")"
  TS_IP="$(tailscale ip -4 | head -n 1)"
  local certs
  certs="$(tailscale status --json | json_field "len(d.get('CertDomains') or [])")"
  if [[ $certs == 0 ]]; then
    die "ative 'HTTPS Certificates' em https://login.tailscale.com/admin/dns e rode o comando de novo"
  fi
  say "  Jarvis em https://$HQ_HOST ($TS_IP)"
}

# --- 3. Pastas e GHCR -----------------------------------------------------------------------------------------------------------
docker_gid() {
  local gid
  gid="$(getent group docker 2>/dev/null | cut -d: -f3 || true)"
  [[ -n $gid ]] || gid="$(stat -c %g /var/run/docker.sock 2>/dev/null || true)"
  [[ -z $gid && $DRY_RUN == 1 ]] && gid=999 # o Docker ainda não foi instalado: só para mostrar o plano
  [[ $gid =~ ^[0-9]+$ ]] || die "não achei o grupo do Docker"
  printf '%s' "$gid"
}

prepare_dirs() {
  step "Pastas em $DIR"
  DOCKER_GID="$(docker_gid)"
  local d
  for d in "$DIR" "$DIR/secrets" "$DIR/releases" "$DIR/state" "$DIR/backups" "$DIR/docker"; do
    run mkdir -p "$d"
    run chown "root:$DOCKER_GID" "$d"
  done
  # O updater roda com o grupo do Docker: escreve versões, estado e cópias; lê os segredos (o Compose precisa) e nada mais.
  run chmod 2750 "$DIR" "$DIR/secrets"
  run chmod 2770 "$DIR/releases" "$DIR/state" "$DIR/backups" "$DIR/docker"
}

dk() { docker --config "$DIR/docker" "$@"; }

ghcr_login() {
  step "Registro de imagens (GHCR, só leitura)"
  if [[ -f $DIR/docker/config.json ]] && grep -q '"ghcr.io"' "$DIR/docker/config.json" 2>/dev/null; then
    say "  já logado"
    return 0
  fi
  # O comando do runbook já fez `docker login ghcr.io` (para baixar este instalador): reaproveita, sem pedir o token de novo.
  local own="${HOME:-/root}/.docker/config.json"
  if [[ -f $own ]] && grep -q '"ghcr.io"' "$own" 2>/dev/null; then
    run cp "$own" "$DIR/docker/config.json"
    run chgrp "$DOCKER_GID" "$DIR/docker/config.json"
    run chmod 0640 "$DIR/docker/config.json"
    say "  logado (o mesmo login do comando de instalação)"
    return 0
  fi
  [[ -n $GHCR_USER ]] || die "falta --ghcr-user (o usuário do GitHub dono do token)"
  local token="${HOMEFY_GHCR_TOKEN:-}"
  if [[ -z $token && $TOKEN_STDIN == 1 ]]; then
    IFS= read -r token || true
  fi
  if [[ -z $token && $DRY_RUN == 0 ]]; then
    [[ -r /dev/tty ]] || die "sem terminal para pedir o token: use --token-stdin"
    printf 'Cole o token do GitHub (read:packages) e tecle Enter: ' >/dev/tty
    IFS= read -rs token </dev/tty || true
    printf '\n' >/dev/tty
  fi
  if [[ $DRY_RUN == 1 ]]; then
    say "  + docker --config $DIR/docker login ghcr.io -u $GHCR_USER --password-stdin"
    return 0
  fi
  [[ -n $token ]] || die "token do GHCR vazio"
  printf '%s' "$token" | dk login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
  unset token
  chgrp "$DOCKER_GID" "$DIR/docker/config.json"
  chmod 0640 "$DIR/docker/config.json"
  say "  logado (token guardado só em $DIR/docker, legível pelo grupo do Docker)"
}

# --- 4. Versão, imagens e pacote --------------------------------------------------------------------------------------------------
resolve_version() {
  step "Versão"
  local current=""
  [[ -f $DIR/state/current ]] && current="$(<"$DIR/state/current")"
  if [[ -z $VERSION ]]; then
    if [[ -n $current ]]; then
      VERSION="$current"
    elif [[ $DRY_RUN == 1 ]]; then
      VERSION="2026.01.01.1"
    else
      run dk pull --quiet "$REGISTRY/alfred:stable" >/dev/null
      VERSION="$(dk image inspect --format '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$REGISTRY/alfred:stable")"
    fi
  fi
  [[ $VERSION =~ $VERSION_RE ]] || die "versão publicada inválida: '$VERSION'"
  if [[ -n $current && $current != "$VERSION" ]]; then
    die "já instalado na versão $current. Para mudar de versão: Jarvis → Configurações → Atualizar (ou infra/update.sh --version $VERSION)"
  fi
  say "  $VERSION"
}

pull_release() {
  step "Baixando as imagens da versão $VERSION (nada é compilado aqui)"
  local name
  for name in "${IMAGES[@]}"; do
    run dk pull --quiet "$REGISTRY/$name:$VERSION"
  done
  local release="$DIR/releases/$VERSION"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + tira o pacote de infraestrutura de $REGISTRY/alfred:$VERSION para $release/infra"
    return 0
  fi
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
  say "  pacote em $release"
}

# --- 5. Segredos ---------------------------------------------------------------------------------------------------------------------
generate_secrets() {
  step "Segredos (gerados aqui, nunca saem da máquina)"
  local args=(
    --profile vps --dir "$DIR/secrets" --public-host "$DOMAIN" --hq-host "$HQ_HOST"
    --homefy-dir "$DIR" --image-repo "$REGISTRY" --group-id "$DOCKER_GID"
  )
  [[ -n $EMAIL ]] && args+=(--acme-email "$EMAIL")
  [[ -n $JARVIS_HOST ]] && args+=(--jarvis-host "$JARVIS_HOST")
  [[ -n ${TS_IP:-} ]] && args+=(--tailscale-ip "$TS_IP")
  run dk run --rm --network none --user 0:0 -v "$DIR:$DIR" --entrypoint node "$REGISTRY/alfred:$VERSION" \
    /app/infra/scripts/init-secrets.mjs "${args[@]}"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + escreve $DIR/homefy.env"
    return 0
  fi
  {
    printf 'COMPOSE_PROJECT_NAME=%s\n' "$PROJECT"
    printf 'SECRETS_DIR=%s/secrets\n' "$DIR"
    printf 'HOMEFY_DIR=%s\n' "$DIR"
    printf 'DOCKER_GID=%s\n' "$DOCKER_GID"
  } >"$DIR/homefy.env"
  chgrp "$DOCKER_GID" "$DIR/homefy.env"
  chmod 0640 "$DIR/homefy.env"
  # O endereço do Jarvis no domínio que o gerador escolheu (o pedido, o que já havia ou o padrão): para o resumo. Inerte = desligado.
  JARVIS_DOMAIN="$(grep -E '^JARVIS_PUBLIC_HOST=' "$DIR/secrets/caddy.env" 2>/dev/null | cut -d= -f2- || true)"
}

# --- 6. Limites desta máquina ------------------------------------------------------------------------------------------------------
# Para 8 GB e 2 vCPU (KVM 2): ~5,4 GB para a pilha, o resto para o sistema e o cache do disco. Escala com a RAM e a CPU da máquina.
write_resources() {
  step "Limites de memória e CPU"
  local mem_kb cpus
  mem_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 8000000)"
  cpus="$(nproc 2>/dev/null || echo 2)"
  local text
  text="$(
    awk -v mem="$mem_kb" -v cpus="$cpus" 'BEGIN {
      scale = mem / 8000000; if (scale < 0.5) scale = 0.5; if (scale > 2) scale = 2
      cscale = cpus / 2; if (cscale < 1) cscale = 1; if (cscale > 4) cscale = 4
      n = split("postgres:1536:1.5 alfred-api:768:1.0 alfred-scheduler:512:0.75 alfred-agents:1024:1.5 alfred-executor:768:1.0 jarvis:512:1.0 caddy:128:0.5 alfred-updater:256:0.5", rows, " ")
      print "# Gerado pelo infra/install.sh para esta máquina (" int(mem / 1024 / 1024 + 0.5) " GB, " cpus " vCPU). Não edite: rodar o instalador de novo reescreve."
      print "services:"
      for (i = 1; i <= n; i++) {
        split(rows[i], f, ":")
        printf "  %s:\n    mem_limit: %dm\n    cpus: %.2f\n", f[1], int(f[2] * scale), f[3] * cscale
      }
    }'
  )"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + escreve $DIR/compose.resources.yml"
    printf '%s\n' "$text" | sed 's/^/    /'
    return 0
  fi
  printf '%s\n' "$text" >"$DIR/compose.resources.yml"
  chgrp "$DOCKER_GID" "$DIR/compose.resources.yml"
  chmod 0640 "$DIR/compose.resources.yml"
}

compose_args() {
  local infra="$DIR/releases/$VERSION/infra"
  COMPOSE=(compose --project-name "$PROJECT" --project-directory "$infra"
    --env-file "$DIR/homefy.env" --env-file "$DIR/releases/$VERSION/release.env"
    -f "$infra/compose.yml" -f "$infra/compose.prod.yml" -f "$DIR/compose.resources.yml")
}

# --- 7. Subir e esperar a saúde ------------------------------------------------------------------------------------------------------
start_stack() {
  step "Subindo a pilha"
  compose_args
  run dk "${COMPOSE[@]}" up -d --remove-orphans
  if [[ $DRY_RUN == 0 ]]; then
    printf '%s\n' "$VERSION" >"$DIR/state/current"
    chgrp "$DOCKER_GID" "$DIR/state/current"
    chmod 0660 "$DIR/state/current"
    ln -sfn "releases/$VERSION" "$DIR/current"
  fi
}

wait_healthy() {
  step "Esperando a saúde (até 5 min)"
  [[ $DRY_RUN == 1 ]] && { say "  + espera alfred-api e jarvis saudáveis"; return 0; }
  local deadline=$((SECONDS + ${HOMEFY_HEALTH_TIMEOUT:-300}))
  while ((SECONDS < deadline)); do
    local ps
    ps="$(dk "${COMPOSE[@]}" ps --format json 2>/dev/null || true)"
    if printf '%s' "$ps" | python3 -c '
import json, sys
text = sys.stdin.read().strip()
rows = json.loads(text) if text.startswith("[") else [json.loads(l) for l in text.splitlines() if l.strip()]
ok = {r.get("Service"): r.get("Health") for r in rows}
sys.exit(0 if ok.get("alfred-api") == "healthy" and ok.get("jarvis") == "healthy" else 1)
' 2>/dev/null; then
      say "  saudável"
      return 0
    fi
    sleep 5
  done
  dk "${COMPOSE[@]}" ps >&2 || true
  die "a pilha não ficou saudável em 5 min. Rode de novo; se repetir, mande a saída acima ao agente de código"
}

# --- 8. Primeiro acesso ------------------------------------------------------------------------------------------------------------
first_access() {
  step "Primeiro acesso"
  if [[ $DRY_RUN == 1 ]]; then
    say "  + docker compose exec alfred-api node dist/cli.js invite --if-none"
    return 0
  fi
  dk "${COMPOSE[@]}" exec -T alfred-api node dist/cli.js invite --if-none
}

summary() {
  local domain_line=""
  if [[ -n ${JARVIS_DOMAIN:-} && $JARVIS_DOMAIN != jarvis.localhost ]]; then
    domain_line="  Domínio:  https://$JARVIS_DOMAIN   (atrás do login Google; crie o DNS A dele antes: docs/runbooks/jarvis-dominio.md)"
  fi
  cat <<EOF

✔ Pronto. Homefy AI OS $VERSION no ar.

  Jarvis:   https://$HQ_HOST   (pela Tailscale: reserva e administração)
${domain_line}
  Público:  https://$DOMAIN     (só webhooks e voz)

Próximos passos (no celular, com a Tailscale ligada). Daqui em diante, nada de terminal:
  1. Abra o link de convite acima e crie a passkey.
  2. Configurações → Convidar outro aparelho → abra no notebook.
  3. Conexões → cole as chaves e os endereços (loja, WhatsApp, R2, Meta, Anthropic…).
     Cada processo recarrega sozinho em segundos, sem reiniciar.
  4. Configurações → Saúde: o que já está conectado, CPU, memória e disco.

Atualizar depois: Jarvis → Configurações → Atualizar.
EOF
}

main() {
  parse_args "$@"
  need_root
  [[ $DRY_RUN == 1 ]] && say "Modo --dry-run: nada será mudado."
  check_machine
  install_docker
  setup_tailscale
  prepare_dirs
  ghcr_login
  resolve_version
  pull_release
  generate_secrets
  write_resources
  start_stack
  wait_healthy
  first_access
  summary
}

main "$@"
