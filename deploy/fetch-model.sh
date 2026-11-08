#!/usr/bin/env bash
# Put the two Kokoro model files in /home/ubuntu/apps/spellbound/models on the server.
#
#   bash deploy/fetch-model.sh <folder-on-the-server-with-the-two-files>
#
# The files are copied with sudo, checked against the expected SHA-256 sums while they
# still have a ".part" name, and only then moved into place, owned by uid 1000
# (the user inside the voice container). A mismatch stops the script and removes the copies.
set -euo pipefail

ONNX_NAME=kokoro-v1.0.onnx
ONNX_SUM=7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5
VOICES_NAME=voices-v1.0.bin
VOICES_SUM=bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

case "${1:-}" in
  -h | --help | "")
    sed -n '2,8p' "$0"
    [ -n "${1:-}" ] && exit 0
    exit 2
    ;;
esac
[ "$#" -eq 1 ] || die "usage: fetch-model.sh <folder-on-the-server>"
SRC="$1"
[[ "$SRC" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "the folder must be an absolute path made of letters, digits, . _ - and /"
case "$SRC" in *..*) die "the folder must not contain .." ;; esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
OVH_DIR="${OVH_DIR:-$REPO_ROOT/../OVH}"
APP_DIR=/home/ubuntu/apps/spellbound

[ -f "$OVH_DIR/ovh.sh" ] || die "ovh.sh not found in OVH_DIR (set OVH_DIR to the control folder)"
OVH_DIR="$(cd "$OVH_DIR" && pwd)"

rrun() { "$OVH_DIR/ovh.sh" run "$1" | tr -d '\r' | sed -e '/^\[auth\]/d' -e '/^$/d'; }

echo "==> copying the two files (this can take a minute)"
out="$(rrun "cd $APP_DIR && mkdir -p models && sudo cp $SRC/$ONNX_NAME models/$ONNX_NAME.part && sudo cp $SRC/$VOICES_NAME models/$VOICES_NAME.part && sudo chown 1000:1000 models/$ONNX_NAME.part models/$VOICES_NAME.part && echo __OK__" || true)"
case "$out" in
  *__OK__*) ;;
  *)
    printf '%s\n' "$out" | tail -n 10 >&2
    die "could not copy the files from $SRC (are both file names there?)"
    ;;
esac

echo "==> checking SHA-256"
sums="$(rrun "cd $APP_DIR && sha256sum models/$ONNX_NAME.part models/$VOICES_NAME.part" || true)"
ok=1
printf '%s\n' "$sums" | grep -Fxq "$ONNX_SUM  models/$ONNX_NAME.part" || ok=0
printf '%s\n' "$sums" | grep -Fxq "$VOICES_SUM  models/$VOICES_NAME.part" || ok=0
if [ "$ok" != 1 ]; then
  rrun "cd $APP_DIR && rm -f models/$ONNX_NAME.part models/$VOICES_NAME.part" >/dev/null || true
  die "SHA-256 mismatch: the files are not the expected Kokoro v1.0 files. Nothing was installed."
fi

echo "==> moving into place"
out="$(rrun "cd $APP_DIR/models && sudo chmod 644 $ONNX_NAME.part $VOICES_NAME.part && mv -f $ONNX_NAME.part $ONNX_NAME && mv -f $VOICES_NAME.part $VOICES_NAME && echo __OK__" || true)"
case "$out" in
  *__OK__*) ;;
  *)
    printf '%s\n' "$out" | tail -n 10 >&2
    die "could not move the files into place"
    ;;
esac
echo "Done: $ONNX_NAME and $VOICES_NAME are in $APP_DIR/models (owner uid 1000, checked)."
