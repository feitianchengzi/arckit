#!/usr/bin/env bash
# Run on the production runner. Only the compressed Docker image crosses SSH.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${WORKSHOP_SSH_HOST:?}" "${WORKSHOP_SSH_PORT:?}" "${WORKSHOP_SSH_USER:?}"
: "${WORKSHOP_SSH_PRIVATE_KEY:?}" "${WORKSHOP_SSH_KNOWN_HOSTS:?}"
[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ && $WORKSHOP_SSH_PORT =~ ^[0-9]+$ ]]
[[ $WORKSHOP_SSH_USER =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ && $WORKSHOP_SSH_HOST =~ ^[a-zA-Z0-9.:_-]+$ ]]

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
printf '%s\n' "$WORKSHOP_SSH_PRIVATE_KEY" > "$tmp/key"
printf '%s\n' "$WORKSHOP_SSH_KNOWN_HOSTS" > "$tmp/known_hosts"
unset WORKSHOP_SSH_PRIVATE_KEY WORKSHOP_SSH_KNOWN_HOSTS
ssh_args=(-T -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes
          -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$tmp/known_hosts"
          -o ConnectTimeout=15 -o ServerAliveInterval=30 -i "$tmp/key"
          -p "$WORKSHOP_SSH_PORT" "$WORKSHOP_SSH_USER@$WORKSHOP_SSH_HOST")
digest=$(cat actions/receiver.sh remote-deploy.sh docker-compose.prod.yml | sha256sum | cut -d' ' -f1)
ssh "${ssh_args[@]}" "check $digest" </dev/null
docker save "todo-service:$GITHUB_SHA" | gzip -1 | ssh "${ssh_args[@]}" "deploy $GITHUB_SHA $digest"
