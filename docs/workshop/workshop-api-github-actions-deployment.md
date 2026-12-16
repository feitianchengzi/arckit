# Workshop API 手动发布提醒

发布分支为 `release/v0.1.0`。合并后，GitHub Actions 只判断这一批提交是否需要人工发布后端，不登录生产服务器、不上传镜像、不执行迁移。前端三个应用沿用[按改动发布到 OSS 的流程](web-apps-github-actions-deployment.md)。

## 触发规则

- 后端相关 PR 运行 Go 和 PostgreSQL 测试、模拟部署回滚测试、镜像构建检查和提醒测试。PR 不发送生产通知。
- 更新已有的发布分支时，`.github/workflows/workshop-api.yml` 比较推送前后的完整差异。一次推送包含多个提交或多个后端文件时只发一条提醒。文件删除和移出服务目录也计入差异。
- 影响发布的文件包括非测试 Go 代码、Go 模块文件、数据库迁移 SQL、两份 Dockerfile、`.dockerignore`、生产 Compose 和手动发布脚本。具体清单见 [workshop-api-changes.py](../../.github/scripts/workshop-api-changes.py)。
- 只改前端、文档、测试、开发环境或工作流时不提醒。前后端同时改动时，提醒与前端上传独立执行。需要兼容性调整时请先单独合入并手动部署兼容旧客户端的后端。
- 仅提醒任务使用 `production` 环境中的 `FEISHU_WEBHOOK_URL` 与 `FEISHU_SIGNING_SECRET`，不创建部署记录。发送失败时任务会标红。重跑该任务会再次发送提醒。

## 收到提醒后

1. 打开飞书里的变更链接，核对提交、数据库迁移和已经上线的修复。提醒只覆盖本次推送，请同时核对上一次实际部署的镜像版本，避免漏发或覆盖线上独有修复。
2. 从已核准版本的干净检出目录发布。确认操作机能登录生产主机，本机 `services/workshop-api/deploy/prod/.env.workshop.production` 已与运维配置核对。手动发布脚本会同步应用配置。
3. 在仓库根目录执行以下命令。

   ```bash
   cd services/workshop-api
   ./deploy.sh prod
   ```

4. 确认数据库备份校验、迁移和容器健康检查通过，再记录已发布的提交。切换失败时脚本会尝试恢复旧镜像，数据库不会自动还原。飞书提醒不代表发布结果。

## 本地验证

在仓库根目录执行 `python3 -B -m unittest discover -s .github/scripts -p 'test_workshop_reminder.py'`。测试使用临时 Git 仓库和本地消息格式化，不调用飞书。
