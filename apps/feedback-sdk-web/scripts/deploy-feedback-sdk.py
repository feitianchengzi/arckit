#!/usr/bin/env python3

import os
import sys
from pathlib import Path
import warnings
from datetime import datetime, timezone

warnings.filterwarnings(
    "ignore",
    message="urllib3 v2 only supports OpenSSL 1.1.1+",
    category=Warning,
)

import oss2
from dotenv import dotenv_values

APP_NAME = "feedback-sdk-web"
DEFAULT_PREFIX = "sdk"
HTML_CACHE_HEADERS = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
}


def log(msg: str):
    print(msg)


def fail(msg: str):
    print(f"ERROR: {msg}")
    sys.exit(1)


def format_size(size_bytes: int) -> str:
    size = float(size_bytes)
    for unit in ["B", "KB", "MB", "GB"]:
        if size < 1024:
            return f"{size:.2f} {unit}"
        size /= 1024
    return f"{size:.2f} TB"


def normalize_prefix(prefix: str) -> str:
    return prefix.strip().strip("/")


def parse_bool(value) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def config_value(file_env: dict, name: str, default: str = "") -> str:
    """Prefer CI/process configuration, with .env as the local fallback."""
    value = os.environ.get(name)
    if value is None:
        value = file_env.get(name, default)
    return (value or "").strip()


def normalize_root_index_target(target: str) -> str:
    t = (target or "").strip()
    if not t:
        return "/console"
    if not t.startswith("/"):
        t = "/" + t

    return t


def append_cache_buster(target: str, version: str) -> str:
    if "deploy_v=" in target:
        return target

    path_and_query, sep, fragment = target.partition("#")
    query_sep = "&" if "?" in path_and_query else "?"
    return f"{path_and_query}{query_sep}deploy_v={version}{sep}{fragment}"


def build_root_index_html(target: str) -> str:
    now_dt = datetime.now(timezone.utc)
    now = now_dt.strftime("%Y-%m-%d %H:%M:%S UTC")
    target = append_cache_buster(target, now_dt.strftime("%Y%m%d%H%M%S"))
    escaped = target.replace('"', "&quot;")
    return f"""<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="cache-control" content="no-cache, no-store, must-revalidate" />
    <meta http-equiv="pragma" content="no-cache" />
    <meta http-equiv="expires" content="0" />
    <title>Feedback Console Redirect</title>
    <script>
      location.replace("{escaped}");
    </script>
  </head>
  <body>
    <noscript>
      <p>正在跳转到控制台… <a href="{escaped}">点击进入</a></p>
    </noscript>
    <p style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #666;">
      Redirecting to <a href="{escaped}">{escaped}</a>
    </p>
    <!-- generated at {now} by feedback-sdk-web deploy -->
  </body>
</html>
"""


def load_config() -> dict:
    project_dir = Path(__file__).resolve().parent.parent
    dist_dir = project_dir / "dist"
    env_file = project_dir / ".env"

    env = dotenv_values(env_file) if env_file.exists() else {}

    access_key_id = config_value(env, "OSS_ACCESS_KEY_ID")
    access_key_secret = config_value(env, "OSS_ACCESS_KEY_SECRET")
    endpoint = config_value(env, "OSS_ENDPOINT")
    bucket_name = config_value(env, "OSS_BUCKET_NAME")
    custom_domain = config_value(env, "OSS_CUSTOM_DOMAIN")
    prefix = normalize_prefix(config_value(env, "OSS_PREFIX", DEFAULT_PREFIX))
    allow_root = parse_bool(config_value(env, "ALLOW_ROOT_DEPLOY"))
    sync_root_index = parse_bool(config_value(env, "SYNC_ROOT_INDEX"))
    root_index_target = normalize_root_index_target(config_value(env, "ROOT_INDEX_TARGET", "/console"))

    if not all([access_key_id, access_key_secret, endpoint, bucket_name]):
        fail("Missing required OSS config in the process environment or .env")

    if not dist_dir.exists() or not (dist_dir / "index.html").exists():
        fail(f"Missing build output: {dist_dir}/index.html")

    if not prefix and not allow_root:
        fail("OSS_PREFIX is empty. Set OSS_PREFIX or ALLOW_ROOT_DEPLOY=1.")

    return {
        "project_dir": project_dir,
        "dist_dir": dist_dir,
        "access_key_id": access_key_id,
        "access_key_secret": access_key_secret,
        "endpoint": endpoint,
        "bucket_name": bucket_name,
        "custom_domain": custom_domain,
        "prefix": prefix,
        "allow_root": allow_root,
        "sync_root_index": sync_root_index,
        "root_index_target": root_index_target,
    }


def upload_dist(bucket: oss2.Bucket, dist_dir: Path, prefix: str):
    uploaded = 0
    total_size = 0
    prefix_path = f"{prefix}/" if prefix else ""
    files = [path for path in dist_dir.rglob("*") if path.is_file()]

    def priority(path: Path):
        relative = path.relative_to(dist_dir).as_posix()
        if relative.startswith("assets/"):
            return (0, relative)
        if relative == "index.html":
            return (2, relative)
        return (1, relative)

    # Never clear the live prefix first. Hashed resources arrive before the HTML
    # entry so a failed upload leaves the previous application bootable.
    for local_file in sorted(files, key=priority):
        relative = local_file.relative_to(dist_dir).as_posix()
        object_key = f"{prefix_path}{relative}"
        size = local_file.stat().st_size
        if relative == "index.html":
            headers = HTML_CACHE_HEADERS
        elif relative.startswith("assets/"):
            headers = {"Cache-Control": "public, max-age=31536000, immutable"}
        else:
            headers = {"Cache-Control": "public, max-age=300"}

        bucket.put_object_from_file(object_key, str(local_file), headers=headers)
        uploaded += 1
        total_size += size
        log(f"  uploaded: {object_key} ({format_size(size)})")

    log(f"Uploaded files: {uploaded}")
    log(f"Uploaded size: {format_size(total_size)}")


def upload_spa_aliases(bucket: oss2.Bucket, dist_dir: Path, prefix: str):
    if not prefix:
        return

    index_file = dist_dir / "index.html"
    index_html = index_file.read_bytes()
    for object_key in [prefix, f"{prefix}/submit", f"{prefix}/status"]:
        bucket.put_object(object_key, index_html, headers=HTML_CACHE_HEADERS)
        log(f"  uploaded SPA alias: {object_key} ({format_size(len(index_html))})")


def sync_root_index(bucket: oss2.Bucket, target: str):
    html = build_root_index_html(target).encode("utf-8")
    bucket.put_object(
        "index.html",
        html,
        headers=HTML_CACHE_HEADERS,
    )
    log(f"  synced root index.html -> {target} with deploy_v cache buster ({format_size(len(html))})")


def build_access_url(custom_domain: str, endpoint: str, bucket_name: str, prefix: str) -> str:
    if custom_domain:
        base = custom_domain.rstrip("/")
        if not base.startswith("http://") and not base.startswith("https://"):
            base = f"https://{base}"
    else:
        endpoint_host = endpoint.replace("https://", "").replace("http://", "")
        base = f"https://{bucket_name}.{endpoint_host}"

    if prefix:
        return f"{base}/{prefix}"
    return f"{base}/"


def main():
    cfg = load_config()

    log(f"Deploying {APP_NAME}")
    log(f"project_dir: {cfg['project_dir']}")
    log(f"dist_dir: {cfg['dist_dir']}")
    log(f"bucket: {cfg['bucket_name']}")
    log(f"prefix: {cfg['prefix'] or '(root)'}")

    try:
        auth = oss2.Auth(cfg["access_key_id"], cfg["access_key_secret"])
        bucket = oss2.Bucket(auth, cfg["endpoint"], cfg["bucket_name"])
        bucket.get_bucket_info()
    except Exception as exc:
        fail(f"OSS connection failed: {exc}")

    log("Publishing non-destructively; existing objects are preserved for rollback/cache compatibility.")
    upload_dist(bucket, cfg["dist_dir"], cfg["prefix"])
    upload_spa_aliases(bucket, cfg["dist_dir"], cfg["prefix"])
    if cfg["sync_root_index"]:
        sync_root_index(bucket, cfg["root_index_target"])
    else:
        log("Root index sync skipped. Set SYNC_ROOT_INDEX=1 to enable.")

    access_url = build_access_url(
        cfg["custom_domain"],
        cfg["endpoint"],
        cfg["bucket_name"],
        cfg["prefix"],
    )
    log(f"Deploy finished: {access_url}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        fail("Interrupted by user")
