"""Select changes affecting a manual Workshop API production release."""

import os
import subprocess

SERVICE = "services/workshop-api/"
PRODUCTION_FILES = {
    "go.mod", "go.sum", ".dockerignore", "deploy.sh",
    "deploy/Dockerfile", "deploy/Dockerfile.runtime",
    "deploy/prod/deploy.sh", "deploy/prod/remote-deploy.sh",
    "deploy/prod/docker-compose.prod.yml",
}


def affects_production(path: str) -> bool:
    if not path.startswith(SERVICE):
        return False
    name = path[len(SERVICE):]
    if name.startswith(("test/", "deploy/dev/", "deploy/prod/test/")):
        return False
    return (
        name in PRODUCTION_FILES
        or (name.endswith(".go") and not name.endswith("_test.go"))
        or (name.startswith("database/migrations/") and name.endswith(".sql"))
    )


def needs_reminder(before: str, after: str) -> bool:
    # Compare the whole push, including deleted paths and both sides of renames.
    paths = subprocess.check_output([
        "git", "diff", "--no-renames", "--name-only", "-z", before, after, "--", SERVICE,
    ])
    return any(affects_production(os.fsdecode(path)) for path in paths.split(b"\0"))


if __name__ == "__main__":
    manual = needs_reminder(os.environ["BEFORE_SHA"], os.environ["GITHUB_SHA"])
    print(f"manual={str(manual).lower()}")
