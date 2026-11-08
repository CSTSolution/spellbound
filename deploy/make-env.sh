#!/usr/bin/env bash
# Create /home/ubuntu/apps/spellbound/.env on the server (mode 600), if it does not exist.
#
#   bash deploy/make-env.sh [--replace] <budget-usd-per-day> <price-in-usd-per-mtok> <price-out-usd-per-mtok>
#
# The three numbers have no defaults on purpose: look them up and pass them.
# The provider key is read from ANTHROPIC_KEY_SPELLBOUND= in $OVH_DIR/.env_anthropic.
# It is never printed and never put on a command line: it goes up as a mode-600 file
# that is deleted on the server (and on this computer) when the step ends.
# DEVICE_TOKEN_SECRET is generated on the server and never printed.
# --replace overwrites an existing .env. A new secret makes old device tokens invalid;
# browsers ask for a new token by themselves.
set -euo pipefail

REPLACE=0
NUMS=()
for arg in "$@"; do
  case "$arg" in
    --replace) REPLACE=1 ;;
    -h | --help)
      sed -n '2,13p' "$0"
      exit 0
      ;;
    *) NUMS+=("$arg") ;;
  esac
done

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[ "${#NUMS[@]}" -eq 3 ] || die "usage: make-env.sh [--replace] <budget-usd> <price-in> <price-out>"
BUDGET="${NUMS[0]}"
PRICE_IN="${NUMS[1]}"
PRICE_OUT="${NUMS[2]}"
for n in "$BUDGET" "$PRICE_IN" "$PRICE_OUT"; do
  [[ "$n" =~ ^[0-9]+(\.[0-9]+)?$ ]] || die "not a plain positive number: $n"
  [[ "$n" =~ ^0+(\.0+)?$ ]] && die "the number must be greater than zero: $n"
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
OVH_DIR="${OVH_DIR:-$REPO_ROOT/../OVH}"
APP_DIR=/home/ubuntu/apps/spellbound

[ -f "$OVH_DIR/ovh.sh" ] || die "ovh.sh not found in OVH_DIR (set OVH_DIR to the control folder)"
[ -f "$OVH_DIR/scp.exp" ] || die "scp.exp not found in OVH_DIR"
OVH_DIR="$(cd "$OVH_DIR" && pwd)"
KEY_SOURCE="$OVH_DIR/.env_anthropic"
[ -f "$KEY_SOURCE" ] || die "$KEY_SOURCE not found"

umask 077
WORK="$(mktemp -d)"
STAGED=0

rrun() { "$OVH_DIR/ovh.sh" run "$1" | tr -d '\r' | sed -e '/^\[auth\]/d' -e '/^$/d'; }

cleanup() {
  rm -P -f "$WORK/key" 2>/dev/null || rm -f "$WORK/key"
  rm -rf "$WORK"
  if [ "$STAGED" = 1 ]; then
    rrun "rm -f $APP_DIR/.key.stage" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# Refuse early if there is already an .env.
exists="$(rrun "test -e $APP_DIR/.env && echo env=yes || echo env=no" || true)"
if printf '%s\n' "$exists" | grep -qx 'env=yes' && [ "$REPLACE" = 0 ]; then
  die ".env already exists on the server. Use --replace to overwrite it."
fi

# Read the key into a variable. Never echo it.
KEY="$(sed -n 's/^ANTHROPIC_KEY_SPELLBOUND=//p' "$KEY_SOURCE" | head -n 1 | tr -d "\r\"' ")"
[[ "$KEY" =~ ^[A-Za-z0-9_-]{20,}$ ]] || die "ANTHROPIC_KEY_SPELLBOUND is missing or malformed in .env_anthropic"

# Local mode-600 file (umask 077 above), uploaded, then removed on both sides.
printf '%s' "$KEY" >"$WORK/key"
chmod 600 "$WORK/key"
unset KEY

out="$(rrun "mkdir -p $APP_DIR && echo __OK__" || true)"
case "$out" in *__OK__*) ;; *) die "cannot create $APP_DIR on the server" ;; esac

STAGED=1
up="$("$OVH_DIR/scp.exp" "$WORK/key" "$APP_DIR/.key.stage" 2>&1)" || die "upload of the key file failed"
unset up

# The remote command holds only the three numbers and file names, never a secret.
# $(openssl ...) is run by the server's shell; echo is a shell built-in.
remote="cd $APP_DIR && umask 077 && chmod 600 .key.stage && test -s .key.stage"
remote="$remote && { printf ANTHROPIC_API_KEY=; cat .key.stage; echo; echo DEVICE_TOKEN_SECRET=\$(openssl rand -hex 32); echo AI_DAILY_BUDGET_USD=$BUDGET; echo AI_PRICE_IN_USD_PER_MTOK=$PRICE_IN; echo AI_PRICE_OUT_USD_PER_MTOK=$PRICE_OUT; } > .env.new"
remote="$remote && chmod 600 .env.new && mv -f .env.new .env && rm -f .key.stage && echo __OK__"
out="$(rrun "$remote" || true)"
case "$out" in
  *__OK__*) STAGED=0 ;;
  *) die "could not write .env on the server" ;;
esac

mode="$(rrun "stat -c %a $APP_DIR/.env" | tail -n 1 | tr -d '[:space:]')"
[ "$mode" = 600 ] || die ".env was written but its mode is $mode, not 600"

echo ".env written (mode 600). Variables set:"
rrun "cut -d= -f1 $APP_DIR/.env" | sed 's/^/  /'
