#!/usr/bin/env bash
# Build, upload and publish Spellbound. Run from the repository, on the Mac:
#
#   bash deploy/deploy.sh [--no-smoke]
#
# Needs the control folder (OVH_DIR, default ../OVH next to the repository) with
# two helpers: ovh.sh ("ovh.sh run '<remote command>'") and scp.exp ("scp.exp <local> <remote>").
# Their output starts with an [auth] line and may carry CRs; both are stripped here.
# Nothing secret is read or printed. See docs/OPS.md.
set -euo pipefail

SMOKE=1
for arg in "$@"; do
  case "$arg" in
    --no-smoke) SMOKE=0 ;;
    -h | --help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      echo "unknown argument: $arg (only --no-smoke)" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
OVH_DIR="${OVH_DIR:-$REPO_ROOT/../OVH}"
APP_DIR=/home/ubuntu/apps/spellbound
SITE_DIR=/srv/sites/spellbound
SITE_URL="${SITE_URL:-https://spellbound.cstsolution.com}"

step() { printf '==> %s\n' "$*"; }
die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[ -x "$OVH_DIR/ovh.sh" ] || [ -f "$OVH_DIR/ovh.sh" ] || die "ovh.sh not found in OVH_DIR (set OVH_DIR to the control folder)"
[ -f "$OVH_DIR/scp.exp" ] || die "scp.exp not found in OVH_DIR"
OVH_DIR="$(cd "$OVH_DIR" && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Run one remote command; print its output without [auth] lines and CRs.
rrun() { "$OVH_DIR/ovh.sh" run "$1" | tr -d '\r' | sed -e '/^\[auth\]/d' -e '/^$/d'; }

# Run a remote command and require it to finish with the marker (do not trust exit codes through the helper).
rok() {
  local out
  out="$(rrun "{ $1; } && echo __OK__" || true)"
  case "$out" in
    *__OK__*) ;;
    *)
      printf '%s\n' "$out" | tail -n 15 >&2
      die "remote step failed: $2"
      ;;
  esac
}

# Run a local command quietly; show its tail only if it fails.
run_quiet() {
  local label="$1" log
  shift
  log="$(mktemp "$WORK/log.XXXXXX")"
  if ! "$@" >"$log" 2>&1; then
    tail -n 40 "$log" >&2
    die "$label failed"
  fi
}

# Upload a file and compare its SHA-256 on the server with the local one.
upload() {
  local src="$1" dst="$2" want got out
  want="$(shasum -a 256 "$src" | awk '{print $1}')"
  out="$("$OVH_DIR/scp.exp" "$src" "$dst" 2>&1)" || {
    printf '%s\n' "$out" | tr -d '\r' | sed '/^\[auth\]/d' | tail -n 5 >&2
    die "upload of $(basename "$src") failed"
  }
  got="$(rrun "sha256sum $dst" | grep -Eo '^[0-9a-f]{64}' | head -n 1 || true)"
  [ -n "$got" ] && [ "$got" = "$want" ] || die "upload of $(basename "$src") is damaged (checksum differs); run again"
}

cd "$REPO_ROOT"

# Development and production must run the same Node version (see .nvmrc).
want_node="v$(tr -d '[:space:]' <"$REPO_ROOT/.nvmrc")"
have_node="$(node -v 2>/dev/null || echo none)"
[ "$have_node" = "$want_node" ] || die "Node is $have_node but .nvmrc says $want_node. Run: nvm use"

# a. Clean tree, type check, tests, build.
step "1/7 checking the git tree, then type check, tests and build"
[ -z "$(git status --porcelain)" ] || die "the git tree is not clean; commit or stash your changes first"
run_quiet "type check" npm run typecheck
run_quiet "tests" npx vitest --run
run_quiet "build" npm run build
[ -f dist/index.html ] && [ -f dist/sw.js ] || die "dist/index.html or dist/sw.js is missing after the build"
# (The pattern is written in pieces so this file never contains a key-shaped string itself.)
if grep -rIlE 'sk-''ant|sk-''proj-' dist >/dev/null 2>&1; then
  die "dist contains a key-shaped string"
fi

# c (first half). Look at the server before the slow uploads.
step "2/7 checking .env and the model files on the server"
state="$(rrun "cd $APP_DIR && { test -f .env && echo env=yes || echo env=no; test -f .env && stat -c env_mode=%a .env; test -f models/kokoro-v1.0.onnx && echo onnx=yes || echo onnx=no; test -f models/voices-v1.0.bin && echo voices=yes || echo voices=no; } 2>&1" || true)"
has() { printf '%s\n' "$state" | grep -qx "$1"; }
has env=yes || die ".env is missing on the server. Create it with: bash deploy/make-env.sh <budget-usd> <price-in> <price-out>"
has env_mode=600 || die ".env on the server must have mode 600"
if ! has onnx=yes || ! has voices=yes; then
  die "model files are missing on the server. Put them there with: bash deploy/fetch-model.sh <folder-on-server>"
fi

# b. Archives and uploads.
step "3/7 packing and uploading the source and dist (each checked by SHA-256)"
SRC_TGZ="$WORK/spellbound-src.tgz"
DIST_TGZ="$WORK/spellbound-dist.tgz"
COMPOSE_OUT="$WORK/docker-compose.yml"
COPYFILE_DISABLE=1 git archive --format=tar.gz -o "$SRC_TGZ" HEAD \
  package.json package-lock.json server shared \
  voice-worker/requirements.txt voice-worker/worker.py voice-worker/voice_core.py \
  deploy .dockerignore
COPYFILE_DISABLE=1 tar -czf "$DIST_TGZ" -C dist .
# On the server the compose file sits next to .env and the source is in ./repo.
sed 's|^\( *context:\) \.\.$|\1 ./repo|' deploy/docker-compose.yml >"$COMPOSE_OUT"
if [ "$(grep -c '^ *context: ./repo$' "$COMPOSE_OUT")" != 2 ] || grep -q '^ *context: \.\.$' "$COMPOSE_OUT"; then
  die "could not point the compose build context at ./repo"
fi
rok "mkdir -p $APP_DIR" "create the app folder"
upload "$SRC_TGZ" "$APP_DIR/.stage-src.tgz"
upload "$DIST_TGZ" "$APP_DIR/.stage-dist.tgz"
upload "$COMPOSE_OUT" "$APP_DIR/.stage-compose.yml"

# c (second half). Source and compose file in place.
step "4/7 unpacking the source on the server"
rok "cd $APP_DIR && rm -rf repo.new && mkdir repo.new && tar -xzf .stage-src.tgz -C repo.new && rm -rf repo && mv repo.new repo && cp .stage-compose.yml docker-compose.yml && mkdir -p data models" "unpack the source"

# d. Build and start; wait for both healthchecks.
step "5/7 building and starting the containers (the first build is slow)"
up="$(rrun "cd $APP_DIR && { sudo docker compose up -d --build > .up.log 2>&1 && echo __OK__ || echo __FAIL__; }; tail -n 20 .up.log" || true)"
case "$up" in
  *__OK__*) ;;
  *)
    printf '%s\n' "$up" >&2
    die "docker compose failed"
    ;;
esac

tries=0
api_s=""
voice_s=""
while :; do
  health="$(rrun "sudo docker inspect --format {{.State.Health.Status}} spellbound spellbound-voice 2>/dev/null" || true)"
  api_s="$(printf '%s\n' "$health" | sed -n 1p)"
  voice_s="$(printf '%s\n' "$health" | sed -n 2p)"
  if [ "$api_s" = healthy ] && [ "$voice_s" = healthy ]; then
    break
  fi
  tries=$((tries + 1))
  if [ "$api_s" = unhealthy ] || [ "$voice_s" = unhealthy ] || [ "$tries" -ge 48 ]; then
    for pair in "spellbound:$api_s" "spellbound-voice:$voice_s"; do
      name="${pair%%:*}"
      status="${pair#*:}"
      if [ "$status" != healthy ]; then
        printf '%s is "%s". Last log lines:\n' "$name" "${status:-missing}" >&2
        rrun "sudo docker logs --tail 40 $name 2>&1" >&2 || true
      fi
    done
    die "the containers did not become healthy"
  fi
  sleep 5
done
echo "    both containers are healthy"

# e. Publish the static files into the existing directory (never replace it).
step "6/7 publishing the static files"
STAGE="$APP_DIR/.stage-dist"
RS="sudo rsync -rtp --chmod=D755,F644"
rok "cd $APP_DIR && rm -rf .stage-dist && mkdir .stage-dist && tar -xzf .stage-dist.tgz -C .stage-dist" "unpack dist"
rok "sudo mkdir -p $SITE_DIR && $RS --exclude=/index.html --exclude=/sw.js --exclude=/manifest.webmanifest $STAGE/ $SITE_DIR/" "publish pass 1 (everything else)"
rok "$RS $STAGE/manifest.webmanifest $SITE_DIR/ && $RS $STAGE/index.html $SITE_DIR/ && $RS $STAGE/sw.js $SITE_DIR/" "publish pass 2 (entry files)"
rok "$RS --delete $STAGE/ $SITE_DIR/" "publish pass 3 (remove old files)"
rok "cd $APP_DIR && rm -rf .stage-dist .stage-dist.tgz .stage-src.tgz .stage-compose.yml .up.log" "remove staged files"

# f. Smoke check. No request here can reach the AI provider.
if [ "$SMOKE" = 0 ]; then
  step "7/7 smoke check skipped (--no-smoke)"
else
  step "7/7 smoke check of $SITE_URL"
  # Prints "<status>|<content-type>"; "000|" if the request cannot be made.
  probe() {
    local method="$1" path="$2"
    if [ "$method" = POST ]; then
      curl -sS -o /dev/null --max-time 20 -X POST -d '' -w '%{http_code}|%{content_type}' "$SITE_URL$path" 2>/dev/null || echo '000|'
    else
      curl -sS -o /dev/null --max-time 20 -w '%{http_code}|%{content_type}' "$SITE_URL$path" 2>/dev/null || echo '000|'
    fi
  }
  problems=""
  note() { problems="$problems"$'\n'"  - $1"; }

  r="$(probe GET /)"
  { [ "${r%%|*}" = 200 ] && [[ "${r#*|}" == text/html* ]]; } || note "/ should be 200 and HTML, got $r"

  r="$(probe GET /sw.js)"
  cache_control="$(curl -sS -o /dev/null -D - --max-time 20 "$SITE_URL/sw.js" 2>/dev/null | tr -d '\r' | awk -F': ' 'tolower($1)=="cache-control"{print tolower($2)}' || true)"
  { [ "${r%%|*}" = 200 ] && [[ "$cache_control" == *no-cache* ]]; } || note "/sw.js should be 200 with Cache-Control no-cache, got $r and '$cache_control'"

  r="$(probe GET /audio/words/nothing.mp3)"
  { [ "${r%%|*}" = 404 ] && [[ "${r#*|}" != text/html* ]]; } || note "a missing audio file should be 404 and not HTML, got $r"

  r="$(probe POST /api/device)"
  { { [ "${r%%|*}" = 200 ] || [ "${r%%|*}" = 429 ]; } && [[ "${r#*|}" == application/json* ]]; } || note "POST /api/device should answer 200 (or 429) with JSON, got $r"

  r="$(probe GET /api/nothing)"
  { [ "${r%%|*}" = 404 ] && [[ "${r#*|}" != text/html* ]]; } || note "/api/nothing should be 404 and not HTML, got $r"

  if [ -n "$problems" ]; then
    printf 'Smoke check found problems:%s\n' "$problems" >&2
    die "smoke check failed (if DNS is not ready yet, deploy with --no-smoke)"
  fi
  echo "    smoke check passed"
fi

echo "Done: $(git rev-parse --short HEAD) is live."
