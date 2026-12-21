# 商城协同开发与发布

开发人员与 AI 助手使用相同流程。日常 PR 目标选 `develop`。GitHub 默认分支为 `main`，创建 PR 时请核对目标。

| 目标 | 允许的变更 | 合并条件 | 合并后 |
|---|---|---|---|
| `develop` | 从最新 `develop` 建立的短期任务分支 | PR、两项 CI 通过、解决讨论、与目标分支同步。无需人工批准 | 重新检查，自动构建并发布至共享开发环境 |
| `main` | 从已验收的 `develop` 发起的发布 PR | 同样的 CI 和讨论要求，另需至少一位有写权限的同事批准，最后一次推送由他人审核 | 再跑 CI。生产发布须单独授权，目前没有自动生产部署 |

## 中文申请与检查结果

提交说明、合并申请、代码注释、评审批注和回复使用简体中文，不加英文类型前缀。命令、文件名和程序标识保持原样。

1. 在合并申请的讨论区查看机器人的中文结论，核对提交版本。更新代码后，上一版的批注会保留到新检查结束，请以当前提交的检查状态为准。
2. `repository-policy` 表示仓库规范检查，`web-verify` 表示前端测试、类型检查与构建。这两个名字与分支保护绑定。检查通过只说明代码符合当前检查要求，申请阶段跳过镜像构建和部署属于正常情况。
3. 进入 [自动化运行列表](https://github.com/ethan-jus/rigour-mall-admin-web/actions?query=branch%3Adevelop)，打开合并提交对应的记录，查看“中文结果摘要”。只有出现“开发环境部署成功”后才进行业务验收。
4. 外部仓库和依赖机器人提交的申请只生成摘要，不自动写讨论区。若批注权限不足，直接查看运行摘要和必需检查。平台按钮与第三方工具原始日志可能显示英文。

## 一次变更如何交付

1. 开始前确认工作区干净。每项任务一个分支或独立工作树，禁止混入其他任务、凭证或真实业务数据。
2. 提交时说明目的和范围，例如「修复新增品类时遗漏的必填校验」。跨仓库变更互链 PR，注明兼容顺序、迁移、配置、验证和回退方法。新旧版本须能短时间并存，先合并兼容的一侧并等待开发环境健康，再合并依赖侧。
3. PR 创建、更新时自动执行 `repository-policy` 和 `web-verify`。失败则在原分支修复并重新推送。维护者使用 Squash and merge，合并后清理短期分支，保留 `develop` 和 `main`。
4. 在 Actions 确认合并提交的“部署开发环境并检查服务”成功后，产品和测试人员在开发环境验收。记录两个仓库的提交号、验收项、结果和遗留问题。发现问题走新的 `fix/*` PR。
5. 验收通过后由维护者发起 `develop → main` 的发布 PR，附验收记录、发布清单和回退方案。生产发布审批、健康检查和异常回退单独执行。

```sh
git fetch origin
git switch -c feat/order-query origin/develop
# 完成修改和本地验证后，提交当前任务的文件
git push -u origin HEAD
gh pr create --base develop
```

## 检查与部署

[工作流](.github/workflows/web-verify.yml)将仓库规范和应用验证作为两个独立的必需检查。前者只检查协作文件、敏感文件名、冲突标记和空白。应用验证按 README 的版本执行。手动 Run workflow 只做检查。

```sh
python3 scripts/repository_policy.py
git diff --check
git diff --cached --check
npm ci
npm test
npm run build
```

只有原仓库 `develop` 的 push 能进入发布任务。CI 成功后构建 Linux amd64 镜像，按完整提交号推送 GHCR，使用不可变摘要部署。PR、其他分支和 `main` 不接触开发环境凭证。两个仓库各自只更新自己的服务，服务器串行切换，并拒绝过期的提交。

后端先备份商城开发库并校验压缩文件，再运行 Flyway。迁移失败即停止，需排查是否有部分 DDL 已生效。切换后检查 API、首页、静态资源、未登录接口。失败时尝试恢复上一版应用并重新检查，数据库不会自动还原。禁止将不兼容的迁移直接合入 `develop`。Compose 变更需维护者先在服务器核对并安装。

检查 Actions 中的“构建并推送镜像”和“部署开发环境并检查服务”、GitHub 的 `development` 部署记录。修复外部故障后可重跑最新 `develop` push 的失败作业。代码问题走修复 PR。发布失败时不得以 CI 成功代替验收。[运维说明](https://github.com/ethan-jus/rigour-mall-backend/blob/develop/deploy/README.md)

## 保护与权限

[develop 规则](.github/develop-protection.json)和 [main 规则](.github/branch-protection.json)由维护者通过 GitHub 分支保护设置应用并回读。两项必需检查绑定 GitHub Actions，管理员同样受约束。禁止直接推送、强推、删除长线分支、临时降低保护或自批生产 PR。`main` 新提交撤销旧批准。

仓库公开，代码和 Actions 日志可见。仅向可信成员授予写权限，他们可通过合并触发开发环境发布。不要把密钥粘贴到代码、PR、日志或聊天中。工作流及部署权限变更建议请另一位维护者复核。
