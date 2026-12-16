"""Exercise the release diff and notification without network access."""

import os
import runpy
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parent
AFFECTS_PRODUCTION = runpy.run_path(str(SCRIPTS / "workshop-api-changes.py"))["affects_production"]
FORMAT_MESSAGE = runpy.run_path(str(SCRIPTS / "notify-feishu.py"))["format_message"]


class WorkshopReminderTest(unittest.TestCase):
    def test_release_paths(self):
        for path in ("main.go", "handler/feedback.go", "go.mod", "go.sum",
                     "database/migrations/upgrade.sql", "deploy/Dockerfile.runtime",
                     "deploy/prod/docker-compose.prod.yml", "deploy/prod/remote-deploy.sh"):
            with self.subTest(path=path):
                self.assertTrue(AFFECTS_PRODUCTION("services/workshop-api/" + path))
        for path in ("handler/feedback_test.go", "api/feedback.md", "test/main.go",
                     "deploy/dev/deploy.sh", "deploy/prod/test/fake-docker.sh"):
            with self.subTest(path=path):
                self.assertFalse(AFFECTS_PRODUCTION("services/workshop-api/" + path))
        self.assertFalse(AFFECTS_PRODUCTION("services/other/main.go"))

    def test_whole_push_and_file_removal(self):
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                return subprocess.check_output(["git", "-c", "user.name=CI",
                    "-c", "user.email=ci@example.invalid", *args], cwd=tmp, text=True).strip()

            def commit(path):
                file = Path(tmp) / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(path)
                git("add", "-A")
                git("commit", "-qm", "change")
                return git("rev-parse", "HEAD")

            def detect(before, after):
                return subprocess.check_output(
                    [sys.executable, str(SCRIPTS / "workshop-api-changes.py")], cwd=tmp,
                    env={**os.environ, "BEFORE_SHA": before, "GITHUB_SHA": after},
                    text=True,
                ).strip()

            git("init", "-q")
            base = commit("README.md")
            web = commit("apps/todo-web/index.html")
            api = commit("services/workshop-api/main.go")
            mixed = commit("apps/feedback-console/index.html")
            self.assertEqual(detect(base, web), "manual=false")
            self.assertEqual(detect(web, api), "manual=true")
            self.assertEqual(detect(api, mixed), "manual=false")
            self.assertEqual(detect(base, mixed), "manual=true")
            (Path(tmp) / "services/workshop-api/main.go").unlink()
            removed = commit("docs/release.md")
            self.assertEqual(detect(mixed, removed), "manual=true")
            self.assertEqual(detect(base, removed), "manual=false")

    def test_reminder_and_existing_web_message(self):
        with patch.dict(os.environ, {
            "GITHUB_SERVER_URL": "https://github.com", "GITHUB_REPOSITORY": "test/project",
            "GITHUB_REF_NAME": "release/v0.1.0", "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "1",
            "BEFORE_SHA": "a" * 40, "GITHUB_SHA": "b" * 40,
            "DEPLOY_TODO": "true", "TODO_UPLOAD_RESULT": "success",
        }, clear=True):
            message = FORMAT_MESSAGE("manual-api", False)
            self.assertIn("Workshop API 需要手动部署", message)
            self.assertIn("/compare/" + "a" * 40 + "..." + "b" * 40, message)
            self.assertIn("cd services/workshop-api && ./deploy.sh prod", message)
            self.assertNotIn("部署成功", message)
            self.assertNotIn("Todo Web", message)
            web = FORMAT_MESSAGE("success", True)
            self.assertIn("【测试】Arckit 部署成功", web)
            self.assertIn("Todo Web　模拟已上传", web)
            self.assertNotIn("Workshop API", web)
