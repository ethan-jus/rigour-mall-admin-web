# 瑞盖体育商城管理 Web

负责运营、财务、仓库、销售和客服等后台管理界面，通过后端 API 访问业务数据。小程序属于独立客户端范围。

管理端依据 12 月 4 日原型实现。登录页沿用原型的双栏、商城主视觉、商品图及浅紫 / 科技两套主题。员工可用账号密码登录。综合看板显示真实授权入口，系统管理包含员工账号、角色与授权、菜单管理、系统操作记录、修改密码。账号管理页保留原型表格下方的角色授权面板。

菜单标题、分组、业务路径和权限来自 `GET /api/admin/v1/session/me`。角色可以分别配置页面、操作和数据范围。客户服务已接入普通常见问题，仓库入口显示当前员工可访问的真实授权仓库。原型里的演示账号、业务统计和仓库样例不进入运行数据。

关联仓库：[rigour-mall-backend](https://github.com/ethan-jus/rigour-mall-backend)。

## 运行与开发

两个仓库放在同一父目录后，可以从后端仓运行 `./scripts/init-local.sh` 和 `docker compose -f compose.full.yaml up -d --build --wait`。浏览器打开[本地运营管理台](http://127.0.0.1:8180)。本地员工账号和初始密码见后端仓库 `.env` 的 `MALL_DEV_USERNAME` 和 `MALL_DEV_PASSWORD`。未指定用户名时默认使用 `developer`。

**前端热更新。** 单独启动后端 API 后，在本仓库使用下表指定的 Node 和 npm。若使用 nvm，请先执行 `nvm install && nvm use`。

```sh
npm ci
npm run dev
```

打开 Vite 输出的本机地址。开发服务器默认将 `/api` 同源转发至 `http://127.0.0.1:8080`。如本机 API 使用其他端口，可执行 `MALL_API_TARGET=http://127.0.0.1:8081 npm run dev`。前端不保存密码和 CSRF 令牌，登录状态通过服务端设置的 HttpOnly 会话 Cookie 维持。

| 位置 | 责任 |
|---|---|
| [src/App.vue](src/App.vue) | 后台外框、侧栏、面包屑、已授权菜单搜索、主题与退出 |
| [src/views/LoginView.vue](src/views/LoginView.vue) | 按原型实现的员工登录页，记住账号只保存用户名 |
| [src/router.ts](src/router.ts) | 根据服务端路径注册已授权的页面，用视图标识匹配本地组件 |
| [src/pages](src/pages) / [src/components](src/components) | 系统管理、综合看板、常见问题、仓库资料与授权面板 |
| [src/api/system.ts](src/api/system.ts) / [src/api/http.ts](src/api/http.ts) | 接口契约、会话、CSRF、数据范围与 CSV 导出 |
| [src/api/support.ts](src/api/support.ts) | 常见问题接口、启停及版本校验 |
| [tests/support.test.mjs](tests/support.test.mjs) | 会话轮换及过期版本的客户端契约测试 |
| [nginx.conf](nginx.conf) / [生产网关配置示例](deploy/nginx.production.conf.example) | 本地静态文件和 API 反代 / 两台应用主机的 HTTPS 入口 |

`npm test` 运行客户端测试，`npm run build` 先执行类型检查，再把静态文件输出到 `dist/`。Docker 多阶段构建以相同的锁文件和 Node 版本生成 Nginx 镜像。生产网关需挂载真实证书、设置域名和两台应用主机的私网地址。

## 业务页面开发入口

12 月 4 日原型侧栏的 23 个固定入口分属 12 个目录，系统管理另外保留「角色与授权」「菜单管理」。仓库名称随员工获授权的仓库生成。在下表中找到负责的菜单，直接编辑对应的 Vue 文件即可，菜单分组、路径、面包屑和页面权限均已接通。

例如，「订单管理 → 订单列表」的初始路径是 `/modules/orders`，对应 `Orders.vue`。菜单管理员可以修改显示名称和访问路径，页面仍按后端的 `viewKey` 加载同一组件。下表的 17 个页面当前只有空白内容区。

| 侧栏目录 | 菜单与页面文件 |
|---|---|
| 运营看板 | [商城实时数据中心 · MallDataCenter.vue](src/pages/MallDataCenter.vue) |
| 用户管理 | [用户列表 · Users.vue](src/pages/Users.vue) |
| 俱乐部管理 | [俱乐部列表 · Clubs.vue](src/pages/Clubs.vue) |
| 供应商管理 | [供应商列表 · Suppliers.vue](src/pages/Suppliers.vue)、[品类管理 · Categories.vue](src/pages/Categories.vue)、[商品列表 · Products.vue](src/pages/Products.vue) |
| 备货管理 | [备货计划 · StockPlans.vue](src/pages/StockPlans.vue)、[到货情况 · Arrivals.vue](src/pages/Arrivals.vue) |
| 商品管理 | [在售商品 · OnSale.vue](src/pages/OnSale.vue) |
| 订单管理 | [订单列表 · Orders.vue](src/pages/Orders.vue) |
| 财务管理 | [订单账款 · Receivables.vue](src/pages/Receivables.vue)、[供应商账款 · Payables.vue](src/pages/Payables.vue)、[待开票列表 · InvoicePending.vue](src/pages/InvoicePending.vue)、[已开票列表 · InvoiceDone.vue](src/pages/InvoiceDone.vue) |
| 鹰眼设备 | [用户状态 · HawkUsers.vue](src/pages/HawkUsers.vue)、[俱乐部用户 · HawkClubs.vue](src/pages/HawkClubs.vue) |
| 小程序管理 | [首页 Banner 设置 · Banners.vue](src/pages/Banners.vue) |

## 已确定技术基线

**2026-12-01** 生效，应用工程初始化采用以下版本。

## 管理 Web 依赖

| 用途 | 固定版本 |
|---|---|
| Node.js / npm | **24.23.0 LTS / 11.21.3** |
| 页面框架与组件库 | Vue **3.5.46**、Element Plus **2.14.9** |
| 客户端路由 | Vue Router **4.6.5**，使用后端目录注册业务页面 |
| 类型检查 | TypeScript **6.0.3**、vue-tsc **3.3.14** |
| 生产构建 | Vite **8.4.0**、`@vitejs/plugin-vue` **6.0.11** |

直接依赖及 package-lock.json 已锁定。Web CI 使用 `npm ci` 安装，执行 `npm test`、`vue-tsc --noEmit` 和 `vite build`。构建产物为静态文件，由 Nginx **1.30.8 Stable** 提供访问。

本仓库的 CI 使用 `ubuntu-24.04`、`actions/checkout` **v7.0.1** 与 `actions/setup-node` **v6.1.0**，两个 Action 都固定到提交 SHA。

## 开发协作

先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [AGENTS.md](AGENTS.md)。使用功能分支提交 PR；远端只允许 Squash 合并，合并后自动删除源分支。

本分支已增加 `web-verify`。首次工程 PR 在 GitHub 运行通过后，维护者将其与现有 `repository-policy` 一起加入 main 必需检查。

**仓库已公开，main 分支保护已启用。** 所有变更必须通过 PR，由另一位有写权限的同事批准，且 GitHub Actions 的 `repository-policy` 检查通过后才能合并；管理员同样受约束。详细规则见 CONTRIBUTING.md。

## 成员邀请

所有者可以在[成员管理入口](https://github.com/ethan-jus/rigour-mall-admin-web/settings/access)选择 Add people，按 GitHub 用户名或邮箱定向邀请；对方接受后获得协作写入权限。公开代码无需邀请即可阅读，该入口不是免邀请获得写权限的链接。

仓库为公开，代码、提交历史及 Actions 日志可被查看。未发布开源许可证，不代表授予任意使用或再分发权利。
