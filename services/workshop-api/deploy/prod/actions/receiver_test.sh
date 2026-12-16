#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home" PATH="$tmp/bin:$PATH" FAKE_DOCKER_LOG="$tmp/docker.log"
export DEPLOY_COMPOSE_COMMAND=plugin DOCKER_HOST=unix://$tmp/disabled.sock
export GITHUB_SHA=0123456789abcdef0123456789abcdef01234567
export WORKSHOP_SSH_USER=operator WORKSHOP_SSH_HOST=example.invalid WORKSHOP_SSH_PORT=22
export WORKSHOP_SSH_KNOWN_HOSTS=fixture WORKSHOP_SSH_PRIVATE_KEY=fixture
host="$tmp/host/deploy/prod"
mkdir -p "$tmp/bin" "$HOME/.ssh" "$host"
printf 'DEPLOY_BACKUP_DIR=%s/backups\nCUSTOMER_REPOS_PATH=%s/customer-repos\n' "$tmp" "$tmp" > "$host/.env.workshop.production"
printf 'PROD_SERVER_HOST=example.invalid\nPROD_SERVER_SSH_USER=operator\nPROD_SERVER_SSH_KEY_PATH=%s/operator\nSERVER_DEPLOY_DIR=%s/host\n' "$tmp" "$tmp" > "$tmp/operator.env"
printf 'preserve-this-key\n' > "$HOME/.ssh/authorized_keys"
ssh-keygen -q -t ed25519 -N '' -f "$tmp/key"
cp remote-deploy.sh docker-compose.prod.yml "$host/"
cp test/fake-install.sh "$tmp/bin/install"
cp test/fake-docker.sh "$tmp/bin/engine"
cat > "$tmp/bin/docker" <<'EOF'
#!/usr/bin/env bash
case $1 in
  info) exit 0 ;;
  save) [[ $2 == "todo-service:$GITHUB_SHA" ]] && printf image ;;
  *) exec engine "$@" ;;
esac
EOF
cat > "$tmp/bin/ssh" <<'EOF'
#!/usr/bin/env bash
set -eu
case ${!#} in
  'bash -s') exec bash -s ;;
  *) export SSH_ORIGINAL_COMMAND=${!#}
     exec bash "$(dirname "$HOME")/host/deploy/prod/actions/receiver.sh" ;;
esac
EOF
# macOS lacks the GNU command names used on the Linux production server.
if ! command -v sha256sum >/dev/null; then
  printf '#!/bin/sh\nexec shasum -a 256 "$@"\n' > "$tmp/bin/sha256sum"
fi
if ! command -v flock >/dev/null; then
  printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/flock"
fi
chmod +x "$tmp"/bin/*
install_receiver() { python3 actions/install.py "$tmp/operator.env" "$tmp/key.pub" "$@"; }
install_receiver --check
[[ ! -e $host/actions/receiver.sh ]]
install_receiver
install_receiver
grep -Fxq preserve-this-key "$HOME/.ssh/authorized_keys"
[[ $(grep -Fc 'restrict,command=' "$HOME/.ssh/authorized_keys") == 1 ]]
receiver="$host/actions/receiver.sh"
digest=$(cat actions/receiver.sh remote-deploy.sh docker-compose.prod.yml | sha256sum | cut -d' ' -f1)
if SSH_ORIGINAL_COMMAND="deploy $GITHUB_SHA $digest extra" bash "$receiver"; then exit 1; fi
if printf broken | SSH_ORIGINAL_COMMAND="deploy $GITHUB_SHA $digest" bash "$receiver"; then exit 1; fi
# Preflight may query Compose. Rejected input must never reach image load or cutover.
if [[ -f $FAKE_DOCKER_LOG ]] && grep -Eq '^(load |run |tag |compose .* up )' "$FAKE_DOCKER_LOG"; then
  echo "Rejected payload reached the deployment engine" >&2
  exit 1
fi
bash actions/send.sh
grep -Fq "todo-service:$GITHUB_SHA ./todo migrate" "$FAKE_DOCKER_LOG"
if FAKE_MIGRATION_FAIL=1 bash actions/send.sh; then exit 1; fi
echo drift >> "$host/docker-compose.prod.yml"
if bash actions/send.sh; then exit 1; fi
if compgen -G "$host/.workshop-image.*" >/dev/null; then exit 1; fi
echo 'Workshop receiver tests passed'
