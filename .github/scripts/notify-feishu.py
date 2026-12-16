import argparse
import base64
import hmac
import json
import os
import time
from datetime import datetime
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


DEPLOYMENT_STATUS = {
    "manual-api": "Workshop API 需要手动部署",
    "starting": "开始部署",
    "success": "部署成功",
    "failure": "部署失败",
}
UPLOAD_STATUS = {
    "success": "已上传",
    "failure": "上传失败",
    "cancelled": "已取消",
}
APPLICATIONS = (
    ("DEPLOY_SDK", "Feedback SDK", "SDK_UPLOAD_RESULT"),
    ("DEPLOY_TODO", "Todo Web", "TODO_UPLOAD_RESULT"),
    ("DEPLOY_CONSOLE", "Feedback Console", "CONSOLE_UPLOAD_RESULT"),
)


def format_message(status: str, test: bool) -> str:
    targets = [
        (name, result)
        for flag, name, result in APPLICATIONS
        if os.environ.get(flag) == "true"
    ]
    repository_url = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}"
    run_url = f"{repository_url}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    beijing_time = datetime.now(ZoneInfo("Asia/Shanghai")).isoformat(
        sep=" ", timespec="seconds"
    )
    title = f"Arckit {DEPLOYMENT_STATUS[status]}"
    if test:
        title = f"【测试】{title}"
    lines = [
        title,
        "环境　production",
        f"分支　{os.environ['GITHUB_REF_NAME']}",
        f"提交　{os.environ['GITHUB_SHA'][:12]}",
        f"运行　{run_url}（第 {os.environ['GITHUB_RUN_ATTEMPT']} 次）",
        f"北京时间　{beijing_time}",
    ]
    if status == "manual-api":
        before = os.environ["BEFORE_SHA"]
        lines.extend([
            f"变更　{repository_url}/compare/{before}...{os.environ['GITHUB_SHA']}",
            "请在人工发布前核对目标提交和数据库迁移。此通知不会触发后端部署。",
            "部署命令　cd services/workshop-api && ./deploy.sh prod",
        ])
        return "\n".join(lines)
    lines.append("应用　" + "、".join(name for name, _ in targets))
    if status != "starting":
        for name, result in targets:
            upload_status = UPLOAD_STATUS.get(os.environ.get(result), "未执行")
            if test:
                upload_status = f"模拟{upload_status}"
            lines.append(f"{name}　{upload_status}")
    return "\n".join(lines)


def send_notification(webhook_url: str, signing_secret: str, message: str) -> int:
    timestamp = str(int(time.time()))
    # Feishu uses the timestamp and secret as the HMAC key and signs an empty message.
    key = f"{timestamp}\n{signing_secret}".encode("utf-8")
    signature = base64.b64encode(hmac.digest(key, b"", "sha256")).decode("ascii")
    payload = {
        "timestamp": timestamp,
        "sign": signature,
        "msg_type": "text",
        "content": {"text": message},
    }
    try:
        request = Request(
            webhook_url,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        with urlopen(request, timeout=8) as response:
            result = json.load(response)
    except HTTPError as error:
        print(f"::warning::Feishu notification failed with HTTP {error.code}.")
        return 1
    except (HTTPException, OSError, ValueError) as error:
        print(f"::warning::Feishu notification request failed ({type(error).__name__}).")
        return 1

    code = result.get("code") if isinstance(result, dict) else None
    if type(code) is not int:
        print("::warning::Feishu notification response is missing a numeric code.")
        return 1
    if code != 0:
        print(f"::warning::Feishu rejected the notification with code {code}.")
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Send a deployment update to Feishu.")
    parser.add_argument("status", choices=DEPLOYMENT_STATUS)
    parser.add_argument("--test", action="store_true", help="Label the notification as a test.")
    args = parser.parse_args()

    webhook_url = os.environ.get("FEISHU_WEBHOOK_URL", "").strip()
    signing_secret = os.environ.get("FEISHU_SIGNING_SECRET", "").strip()
    if not webhook_url or not signing_secret:
        print(
            "::warning::Set FEISHU_WEBHOOK_URL and FEISHU_SIGNING_SECRET "
            "in the production environment to receive Feishu deployment notifications."
        )
        return 1

    return send_notification(webhook_url, signing_secret, format_message(args.status, args.test))


if __name__ == "__main__":
    raise SystemExit(main())
