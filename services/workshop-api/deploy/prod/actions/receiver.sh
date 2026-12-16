#!/usr/bin/env bash
# Installed on the host as the forced command of the Actions public key.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."

command=${SSH_ORIGINAL_COMMAND:-}
if [[ $command =~ ^deploy\ ([0-9a-f]{40})\ ([0-9a-f]{64})$ ]]; then
  sha=${BASH_REMATCH[1]}
  expected=${BASH_REMATCH[2]}
elif [[ $command =~ ^check\ ([0-9a-f]{64})$ ]]; then
  sha=
  expected=${BASH_REMATCH[1]}
else
  echo "Unsupported deployment command" >&2
  exit 2
fi

actual=$(cat actions/receiver.sh remote-deploy.sh docker-compose.prod.yml | sha256sum | cut -d' ' -f1)
[[ $expected == "$actual" ]] || { echo "Host deployment files differ from release. Sync reviewed files first." >&2; exit 1; }
[[ -s .env.workshop.production ]] || { echo "Missing server runtime configuration" >&2; exit 1; }
command -v flock >/dev/null
docker info >/dev/null 2>&1
docker compose version >/dev/null 2>&1 || docker-compose version >/dev/null 2>&1
if [[ -z $sha ]]; then
  echo "Workshop deployment receiver ready"
  exit 0
fi

exec 9>.workshop-actions.lock
flock -n 9 || { echo "Workshop deployment already in progress" >&2; exit 1; }
image=$(mktemp .workshop-image.XXXXXXXX)
trap 'rm -f -- "$image"' EXIT
gzip -dc > "$image"
[[ -s $image ]] || exit 1
# Keep database output and application logs on the host even on failure.
log=$(mktemp ".workshop-deploy-$sha.XXXXXXXX")
if ! bash ./remote-deploy.sh .env.workshop.production docker-compose.prod.yml "$image" \
    todo-service "$sha" todo-service </dev/null >"$log" 2>&1; then
  echo "Deployment failed. Check server log $log" >&2
  exit 1
fi
rm -f -- "$log"
echo "Workshop API healthy at $sha"
