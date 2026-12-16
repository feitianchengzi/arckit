# Workshop API 自动发布

`Deploy Workshop API` 与三个 Web 应用的工作流独立运行，发布分支均为 `release/v0.1.0`。前后端都有改动时，两条流水线可以同时发布，涉及不兼容的接口变更时请先单独发布向后兼容的后端。

- 面向发布分支的后端 PR 跑 Go、临时 PostgreSQL、模拟 SSH 部署、回滚测试和 Linux 镜像构建。PR 不读取生产凭据。已有的 Web 校验保持不变。
- 合并涉及非测试 Go 代码、Go 依赖、数据库迁移、生产 Dockerfile 或构建上下文过滤规则的 PR 后，GitHub 再次校验，成功后使用 `production` 发布。只改文档、测试、部署工具或前端不会更新后端。本工作流首次合入也不会补发之前的提交。
- 发布使用 Git 提交 SHA 标记镜像。同一分支按 [GitHub Actions 并发设置](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency) 排队。飞书发送后端开始和结果通知。校验未通过时不会进入部署阶段。
- 服务器先校验部署脚本和 Compose 文件，再加载镜像、备份并验证数据库、迁移、切换容器、检查健康。切换失败时已有脚本尝试恢复旧镜像。数据库不会自动还原，迁移必须兼容上一版。

## 首次接入

1. 确认服务器已有一次正常的手动部署。部署目录为 `SERVER_DEPLOY_DIR/deploy/prod`，应保留应用专用的 `.env.workshop.production`、`remote-deploy.sh` 和 `docker-compose.prod.yml`。后两个文件须与发布分支一致。主机需支持 Bash、OpenSSH、flock、Docker 和 Compose。操作账号须能执行原生产脚本中的备份目录创建、容器切换等操作。
2. 在受保护的 GitHub `production` 环境中只允许发布分支，沿用飞书的两个 Secrets。加入下表的 SSH Secrets。SSH 端点须能从发布 runner 到达。若网络受限，使用具有内网访问能力的隔离部署 runner，避免向公网放开管理端口。
3. 操作员从仓库根目录执行下方命令。第一个参数文件是本机已有的生产部署配置，安装器只提取服务器地址、端口、用户、本地管理密钥路径和部署目录。第二个文件是部署专用公钥。保管好公钥，安装器不会从 GitHub 回读私钥。

| Environment Secret | 来源 |
| --- | --- |
| `WORKSHOP_SSH_HOST` | `PROD_SERVER_HOST` |
| `WORKSHOP_SSH_PORT` | `PROD_SERVER_SSH_PORT`，默认 22 |
| `WORKSHOP_SSH_USER` | `PROD_SERVER_SSH_USER` |
| `WORKSHOP_SSH_KNOWN_HOSTS` | 经运维核实的主机公钥记录，非默认端口使用 `[host]:port` |
| `WORKSHOP_SSH_PRIVATE_KEY` | 专为本发布流程生成的 OpenSSH Ed25519 私钥，禁止复用个人管理密钥 |

```bash
prod=services/workshop-api/deploy/prod
config="$prod/.env.workshop.production"
pub="$HOME/.ssh/arckit-workshop-actions.pub"
python3 "$prod/actions/install.py" --check "$config" "$pub"
# 前置检查通过且确认要授权此公钥后执行
python3 "$prod/actions/install.py" "$config" "$pub"
```

安装器写入 `actions/receiver.sh`，将带有 [OpenSSH 强制命令和 restrict 限制](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) 的公钥追加到部署账号的 `authorized_keys`。重复安装同一条目不会重复追加。密钥可以发布应用镜像，仍应视为生产权限。安装不会修改应用配置、重启服务或执行迁移。检查命令只验证操作员到主机的前置条件，首次真实发布仍要核实 runner 连通性。

## 运维

- 传输只包含压缩的服务镜像。数据库凭据、网关及应用运行配置留在服务器。应用配置变更按原运维流程在服务器更新。
- 更新接收脚本时重新执行安装器。若部署脚本或 Compose 内容发生变化，由操作员先核对并同步服务器，再发布应用。校验失败会在镜像传输前停止。
- 部署失败时按 Actions 输出查看服务器部署目录下的 `.workshop-deploy-*` 文件。确认数据库、当前运行的容器以及镜像版本后再决定是否重试。重跑历史任务会重新发布该次提交。
- 撤销授权时移除部署账号中对应的公钥行和 GitHub 环境中的专用私钥。原有手动部署仍可使用。
