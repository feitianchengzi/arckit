"""Provision the forced command from an operator machine. Never upload the env file."""
import argparse
import base64
import hashlib
import re
import shlex
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("env_file", type=Path)
parser.add_argument("public_key", type=Path)
parser.add_argument("--check", action="store_true", help="Check prerequisites without writing to the host")
args = parser.parse_args()
config = {}
for line in args.env_file.read_text().splitlines():
    match = re.fullmatch(r"(?:export )?(PROD_SERVER_HOST|PROD_SERVER_SSH_USER|PROD_SERVER_SSH_PORT|PROD_SERVER_SSH_KEY_PATH|SERVER_DEPLOY_DIR)=(.*)", line.strip())
    if match:
        values = shlex.split(match[2], comments=True)
        if values:
            config[match[1]] = values[0]

directory = config["SERVER_DEPLOY_DIR"].rstrip("/") + "/deploy/prod"
if not re.fullmatch(r"/[a-zA-Z0-9._/-]+", directory) or ".." in directory.split("/"):
    parser.error("Invalid server deployment path")
target = config["PROD_SERVER_SSH_USER"] + "@" + config["PROD_SERVER_HOST"]
if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_-]*@[a-zA-Z0-9.:_-]+", target):
    parser.error("Invalid SSH target")
key = args.public_key.read_text().split()
if len(key) < 2 or key[0] != "ssh-ed25519" or not re.fullmatch(r"[a-zA-Z0-9+/]+=*", key[1]):
    parser.error("Expected a dedicated OpenSSH Ed25519 public key")
subprocess.run(["ssh-keygen", "-lf", str(args.public_key)], check=True, stdout=subprocess.DEVNULL)
prod = Path(__file__).resolve().parents[1]
receiver = (prod / "actions/receiver.sh").read_bytes()
digest = hashlib.sha256(receiver + (prod / "remote-deploy.sh").read_bytes()
                        + (prod / "docker-compose.prod.yml").read_bytes()).hexdigest()
# Stage the receiver only after verifying the host already uses the reviewed deployment files.
script = f"""set -euo pipefail
umask 077
cd '{directory}'
test -s .env.workshop.production
command -v flock >/dev/null
docker info >/dev/null
docker compose version >/dev/null 2>&1 || docker-compose version >/dev/null
receiver() {{ printf '%s' '{base64.b64encode(receiver).decode()}' | base64 -d; }}
actual=$({{ receiver; cat remote-deploy.sh docker-compose.prod.yml
}} | sha256sum | cut -d' ' -f1)
[[ $actual == {digest} ]] || {{ echo 'Review and sync remote-deploy.sh and docker-compose.prod.yml first' >&2; exit 1; }}
keys=$HOME/.ssh/authorized_keys
entry='restrict,command="/bin/bash {directory}/actions/receiver.sh" ssh-ed25519 {key[1]} arckit-workshop-actions'
if [[ -f $keys ]] && grep -Fq '{key[1]}' "$keys" && ! grep -Fxq "$entry" "$keys"; then
  echo 'Existing public key has different restrictions' >&2
  exit 1
fi
echo 'Host prerequisites verified'
"""
if not args.check:
    script += f"""mkdir -p actions "$HOME/.ssh"
tmp=$(mktemp actions/receiver.XXXXXXXX)
trap 'rm -f -- "$tmp"' EXIT
receiver > "$tmp"
chmod 700 "$tmp"
mv -f -- "$tmp" actions/receiver.sh
SSH_ORIGINAL_COMMAND='check {digest}' /bin/bash actions/receiver.sh
touch "$keys"
chmod 600 "$keys"
grep -Fxq "$entry" "$keys" || printf '\\n%s\\n' "$entry" >> "$keys"
echo 'Restricted Workshop Actions key installed'
"""
result = subprocess.run([
    "ssh", "-T", "-o", "StrictHostKeyChecking=yes", "-o", "IdentitiesOnly=yes",
    "-o", "ConnectTimeout=10", "-o", "BatchMode=yes",
    "-i", str(Path(config["PROD_SERVER_SSH_KEY_PATH"]).expanduser()),
    "-p", config.get("PROD_SERVER_SSH_PORT", "22"), target, "bash -s",
], input=script, text=True)
raise SystemExit(result.returncode)
