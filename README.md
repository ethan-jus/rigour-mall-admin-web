# 瑞盖体育商城管理 Web

负责运营、财务、仓库、销售和客服等后台管理界面，通过后端 API 访问业务数据。小程序属于独立客户端范围。

管理端依据 12 月 4 日原型实现。登录页沿用原型的双栏、商城主视觉、商品图及浅紫 / 科技两套主题。员工可用账号密码登录。综合看板显示真实授权入口，系统管理包含员工账号、角色与授权、菜单管理、系统操作记录、修改密码。系统账号管理按 12 月 7 日原型展示账号清单，点击“角色权限配置”后在弹窗中配置模块。角色名后的数字按当前账号的可见范围统计，按钮和数据范围通过独立角色管理页维护。新增账号填写姓名、登录账号、角色（下拉多选）、手机号、初始密码和状态。状态读取 `iam_account_status` 字典，默认启用，具备全局启停权限可选择停用。编辑复用新增表单，保留原组织绑定，不提交密码。改登录账号后旧会话失效，状态按该行的启停权限开放。查看弹窗使用三列中文详情，可按权限进入编辑。新增角色可填写描述，默认空权限，也可以复制已有角色的已保存授权，保存后自动选中新角色。

菜单标题、分组、业务路径和权限来自 `GET /api/admin/v1/auth/me`。角色可以分别配置页面、操作和数据范围。客户服务已接入普通常见问题，仓库入口按业务仓档案和授权范围生成，备货计划与到货情况使用真实单据。原型里的演示账号、业务统计和仓库样例不进入运行数据。

关联仓库：[rigour-mall-backend](https://github.com/ethan-jus/rigour-mall-backend)。

## 运行与开发

两个仓库放在同一父目录后，可以从后端仓运行 `./scripts/init-local.sh` 和 `docker compose -f compose.full.yaml up -d --build --wait`。浏览器打开[本地运营管理台](http://127.0.0.1:8180)。本地员工账号和初始密码见后端仓库 `.env` 的 `MALL_DEV_USERNAME` 和 `MALL_DEV_PASSWORD`。未指定用户名时默认使用 `developer`。

**前端热更新。** 单独启动后端 API 后，在本仓库使用下表指定的 Node 和 npm。若使用 nvm，请先执行 `nvm install && nvm use`。

```sh
npm ci
npm run dev
```

打开 Vite 输出的本机地址。开发服务器默认将 `/api` 同源转发至 `http://127.0.0.1:8080`。如本机 API 使用其他端口，可执行 `MALL_API_TARGET=http://127.0.0.1:8081 npm run dev`。登录使用 JSON 账号密码请求。客户端保存后台 Bearer 令牌，在调用业务接口、下载受控凭证和导出时自动携带。

| 位置 | 责任 |
|---|---|
| [src/App.vue](src/App.vue) | 后台外框、侧栏、面包屑、已授权菜单搜索、主题与退出 |
| [src/views/LoginView.vue](src/views/LoginView.vue) | 按原型实现的员工登录页，记住账号只保存用户名 |
| [src/router.ts](src/router.ts) | 根据服务端路径注册已授权的页面，用视图标识匹配本地组件 |
| [src/pages](src/pages) / [src/components](src/components) | 系统管理、综合看板、常见问题、仓库资料与授权面板 |
| [src/api/system.ts](src/api/system.ts) / [src/api/http.ts](src/api/http.ts) | 接口契约、Bearer 认证、数据范围与 CSV 导出 |
| [src/api/support.ts](src/api/support.ts) | 常见问题接口、启停及版本校验 |
| [tests/support.test.mjs](tests/support.test.mjs) | 会话轮换及过期版本的客户端契约测试 |
| [nginx.conf](nginx.conf) / [生产网关配置示例](deploy/nginx.production.conf.example) | 本地静态文件和 API 反代 / 两台应用主机的 HTTPS 入口 |

`npm test` 运行客户端测试，`npm run build` 先执行类型检查，再把静态文件输出到 `dist/`。Docker 多阶段构建以相同的锁文件和 Node 版本生成 Nginx 镜像。生产网关需挂载真实证书、设置域名和两台应用主机的私网地址。

## 全局操作提示

保存、启停、导出等操作统一使用 `useTask().run(work, '已保存')`，请求成功后在视口顶部居中显示 3 秒。新提示替换上一条，普通查询成功时不触发提示。需要使用接口返回的数量等动态内容时，成功后直接调用 [toast](src/toast.ts)，同一操作只提示一次。提示类型为 `success`、`info` 和 `error`。不要在页面或弹窗内插入临时提示条。任务失败自动显示红点 Toast。独立操作可调用 `toast(message, 'error')`，需要保留错误状态时用 `useToastError()`。

原生表单控件使用 `required`，由 [公共校验](src/fieldValidation.ts) 在控件下方提示必填并在输入后清除。自定义控件复用 `.field-feedback`，避免提示挤动布局。重试入口和批量导入明细保留在对应区域。

## 在售商品计量单位

在售页面一次读取 9 组在售与促销字典及商品列表共用的 `product_unit`、`product_aux_unit`。主单位用于商品详情、销量和买赠基础数量，整箱名称用于换算提示。只有历史单位回显可使用停用项。商品的 SKU 销售模式提供初始值，货架售卖方式、买赠单位和商品箱规各自保存。

## 订单状态与发货仓

订单列表和详情通过 `GET /api/admin/v1/system/dicts` 批量读取支付方式、支付状态、履约状态和商品明细状态。开票状态与用户、俱乐部的开票记录共用 `finance_invoice_status`。无有效申请使用 `NOT_APPLIED`（未申请），有效申请和已开票分别使用 `PENDING` 和 `ISSUED`。

账期类别、到期提醒、账期结清与逾期提示、合同模板版本状态分别读取 `trade_credit_rule_type`、`trade_credit_reminder`、`trade_credit_due_status`、`trade_contract_template_status`，随订单字典同批请求。提醒天数按数字提交，0 表示不提醒。自定义预警档位名称和颜色使用业务配置，合同签约状态仍取 `trade_order_contract_status`。

订单详情的「打印订单」同时检查全局导出权限和当前订单的 `EXPORT_ORDER`。在当前页面预览并调用系统打印，使用「打印 / 另存为 PDF」可重试。打印内容只包含当前订单已保存的字段和明细。

下单时由服务端确定默认发货仓。列表读取 `warehouseNames`，逐个显示已接单仓和未发完的默认仓。详情读取 `logistics.warehouseNames` 和 `items[].warehouseNames`，分别展示整单与实购、赠品各行发货仓。仓别以服务端返回的 `logistics.routeName` 为准，页面不按仓名判断。历史记录缺少仓库时展示 `-`。

物流信息中的仓库履约进度来自 `GET /api/admin/v1/trade/orders/{orderNo}` 返回的 `fulfillment`。阶段名称取 `stageLabel`，实购商品和赠品按 `itemKind` 与 `lineId` 区分。每个任务的应发、已预占、缺货、已发均按基础件展示。待出库或部分出库时若进度缺失，页面提示暂无法获取备货进度，仍展示已有的物流和签收记录。

## 仓库和备货联调

先在隔离环境应用后端的 `V202612151100` 迁移，配置 MySQL、Redis 和有效员工授权。迁移已预置全国省市区，仓库地址与配送范围共用后端区划接口。直辖县按分组选取，东莞、中山、儋州和嘉峪关第三级选择镇街。空库没有示例仓库、商品或演示订单，备货前需维护可用的商品规格。首次使用由有全局建仓权限的管理员建仓，再通过系统管理分配 IAM 仓库单元和角色。已有授权单元可在建仓时选用。

| 页面 | 操作和范围 |
|---|---|
| [仓库列表](src/pages/Warehouses.vue) | 维护负责人、地址、面积、租期、状态、满仓和全国或多省市覆盖，按授权筛选与导出。无业务引用的误建仓可逻辑删除，原授权单元和编号保留 |
| [动态单仓](src/pages/Warehouse.vue) | 用菜单中的授权单元解析业务仓。按件或箱入库、批次追溯、带原因更正、批量调拨、核货下载打印和分批签收。短少另需确认权限。待出库、签收、开票和售后状态只读 |
| [备货计划](src/pages/StockPlans.vue) | 销售提报、草稿编辑、独立审核与驳回重提、采购查看和导出批准单、同仓同品类分批发货。提报按 SKU 去重，支持本单地址和逐行分仓 |
| [到货情况](src/pages/Arrivals.vue) | 根据收货仓权限按批验收。只入库合格数，拒收需说明，可补发。按筛选范围内合格总件数与批准总件数计算完成率 |

手工入库按名称或编码选规格，默认沿用本仓该规格最近批次的单位。批量入库可下载空白 Excel 模板，按顺序填写 SKU编码、单位（件或箱）、正整数数量。支持 XLSX、XLS 和 UTF-8 CSV，文件不超过 1 MiB，手工和批量入库每单最多 500 行。可点击选择或拖入文件。预览中对 SKU、单位和数量相同的后续行标记重复，可选跳过重复行，保留首行。确认后逐行新增批次，不覆盖已记账库存。错误需修正后整单提交。调拨和备货计划每单最多 100 行。

库存、选品、备货及到货商品图共用后端在售商品的 COS 公桶配置（`MALL_COS_PUBLIC_*`）。管理端用 `imageKey` 调用同源 `GET /api/admin/v1/supply/product-image?key=…`，从 JSON 响应读取 `url`，浏览器直接预览 JPEG、PNG 或 WebP。员工令牌只发给商城 API。历史单据保留原图键，缺图或预览失败显示占位。该接口由图片流改为 JSON，需与后端配套发布。

发货、调拨及验收的凭证图片均选填，仍按原权限上传和读取。采购渠道和成交价在线下处理。到货按计划号汇总，部分到货后仍需验收的计划也计入“含待验商品”。

单仓 → 入库批次 → 查看 → 物流详情中，采购按 `shippedOn` 展示发货日期，调拨按 `dispatchedAt` 展示转出时刻。缺少发货信息时只展示已有收货登记。

当前仓库接口缺少客户逐行实签依据，库存明细的“已签收”页签暂改为“待核实”。待核实行显示发货件数，仅计入商品总数一次。存在待核实记录时，已售商品显示“—”并提示实签件数待核实。管理端兼容旧接口按物流推断的 `SIGNED` 和新接口的 `UNVERIFIED`。先发布管理端并刷新已打开的页面，再发布后端。

页面按钮和操作范围由服务端授权。采购需 `stockPlans.purchase` 及相应页面，导出加 `stockPlans.export`，发货加 `arrivals` 和 `arrivals.ship`。仓管按批验收需 `arrivals.receive`。删除误建仓、审批下载、备货列表导出和到货列表导出分别需要 `warehouses.delete`、`stockPlans.reviewExport`、`stockPlans.listExport`、`arrivals.export`。下载待审单还需 `stockPlans.review`。自定义角色还要分配所属页面。完整授权矩阵和迁移说明见后端仓库的 `docs/architecture/仓库与备货.md`。

## 首页 Banner 设置

「小程序管理 → 首页 Banner 设置」通过动态菜单加载 [Banners.vue](src/pages/Banners.vue)。上线前先应用后端迁移 `V202612161101`，全部后端节点升级后再应用 `V202612161102`。全局 `banners` 权限可查看配置。新增、编辑、上下架、排序、删除、调整轮播时间分别由 `banners.create`、`banners.edit`、`banners.visibility`、`banners.reorder`、`banners.delete`、`banners.interval` 授权。选品使用 Banner 专用接口，仅提供公开品类和在售商品。

- 管理状态、展示阶段、跳转类型通过 `GET /api/admin/v1/system/dicts` 一次读取。具备字典编辑及 Banner 全局查看权限的员工可在系统管理调整名称与排序。进页、切回前台或手动刷新同步，加载失败可重试。缺失的类型不可选，已上架活动仍可下架。回退时字典查询与维护请求不得落到缺少该权限保护的旧后端。
- 新增默认待上架，先下架再编辑或删除。跨页移动使用服务端给出的相邻记录和双方版本。发生冲突或保存结果不明确时，请刷新列表核对结果。
- 排期按上海时间录入，开始时刻生效，截止时刻隐藏。左侧预览读取公开轮播，按最近排期边界、切回前台及最长 60 秒刷新。点击轮播图查看详情，再次核对目标后预览公开目录，无交易操作。编辑窗口可单独预览未发布内容。
- 保存时上传单张 JPEG、PNG 或 WebP，最大 8 MiB。解码保护上限为 3200 万像素。编辑时未换图会保留原图。服务端需启用 `banner` 公桶业务域、通用素材前缀及 HTTPS 图片域。浏览器直接读取公开图片，不发送员工令牌。请勿上传保密资料。
- [Nginx 配置](nginx.conf)和[生产网关示例](deploy/nginx.production.conf.example)对 `/api/admin/v1/banners` 和其数字 ID 路径将请求体上限设置为 9 MiB。前置代理也需允许完整表单。回退时先下架受影响活动，再回退 Web 与后端，保留增量迁移。

## 鹰眼设备

通过商城后台 `GET /api/admin/v1/hawk/` 下的 `clubs`、`devices`、`users`、`activities` 查询台球系统。先升级台球只读服务和商城后端、完成菜单与权限迁移并配置服务间鉴权。浏览器只使用商城员工会话。接入失败时可在原页重试。

- 启用菜单后，全体后台员工通过 `hawkClubs` 查看台球俱乐部和当前非退货设备，无需关联商城俱乐部。租购按最新录入的合同统计，可能已过期。最近心跳、设备状态、累计上报在线时长不能还原开关机历史。
- 全局 `hawkUsers` 可看用户、脱敏手机号及已结束活动。按姓名包含或完整手机号查询。代理和监控请只记录路径，不记录查询串。查看某台设备的个人活动还需 `hawkClubs`，查询同时传俱乐部和设备编号。活跃人数按上海自然日和活动结束时间去重，近 30 天含今天。暂无扫码流水及设备使用会话。
- 导出需对应页面及 `hawkClubs.export` 或 `hawkUsers.export`。通过 `clubs/export` 或 `users/export` 使用已生效关键词导出 CSV，单次最多 5000 条。验收应分别使用全员基础权限、个人记录权限和独立导出权限，核对收回权限后的页面和弹窗。

## 业务页面开发入口

12 月 4 日原型侧栏的 23 个固定入口分属 12 个目录，系统管理另外保留「角色与授权」「菜单管理」。仓库名称随员工获授权的仓库生成。在下表中找到负责的菜单，直接编辑对应的 Vue 文件即可，菜单分组、路径、面包屑和页面权限均已接通。

例如，「订单管理 → 订单列表」的初始路径是 `/modules/orders`，对应 `Orders.vue`。菜单管理员可以修改显示名称和访问路径，页面仍按后端的 `viewKey` 加载同一组件。下表的备货计划、到货情况及首页 Banner 设置已接通，其他占位页面由各业务模块维护。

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

GitHub 的 `main` 已启用分支保护。PR 需要另一位有写权限的同事批准，并通过 `repository-policy` 和 `web-verify` 两项检查后才能合并。管理员同样受约束。详细规则见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 成员邀请

所有者可以在[成员管理入口](https://github.com/ethan-jus/rigour-mall-admin-web/settings/access)选择 Add people，按 GitHub 用户名或邮箱定向邀请；对方接受后获得协作写入权限。公开代码无需邀请即可阅读，该入口不是免邀请获得写权限的链接。

仓库为公开，代码、提交历史及 Actions 日志可被查看。未发布开源许可证，不代表授予任意使用或再分发权利。

## 管理端公共上传

单文件使用 `src/components/FileUpload.vue`，用 `v-model` 绑定文件标识，监听 `@uploading` 在上传期间禁用保存和关闭。商品、品类传 `purpose="image"`。供应商证照传 `purpose="supplier-cert"`，在 `@preview` 时调用 `signSupplierCertUrl` 获取临时地址，表单只保存 `fileKey`。在售商品保留多图排序，复用 `src/api/media.ts` 的 `uploadFiles`。新业务接入时沿用本业务的授权接口。

图片支持 JPEG、PNG 和 WebP，证照另支持 PDF，单文件上限 8 MB。在售商品每批最多 10 张。部署时同步检查外层代理与 `nginx.conf` 的上传路径限制，单文件请求预留 9m，多图预留 81m。

## 供应商管理的建档与授权

配套后端须包含 V202612152070。空库可先创建待审核供应商，发布品类，创建商品草稿，再维护报价并转为合作中，最后在商品中选择供货商。已有商品改名按商品 ID 保留原关联。商品表的库存为授权仓库可用量，只读，低于 5 的款数单独提示，无仓库范围显示横线。

三页共用 MasterBatch。下载模板、批量新增需要对应的页面、新增及导入权限，导出需页面和导出权限。请使用各自的 xlsx 模板，首行带星号的列必填，单表最多 500 行、2 MB。供应商导入后待审核，品类与商品为草稿。商品每行新建一款及一个规格，更多规格可在编辑页添加。任一行有误则整批回滚。导出使用上次点击查询生效的筛选条件，最多 5 万条。

使用只读、有新增编辑权、有专项权限三类账号验收。重点检查普通编辑无法改变受限状态，改名后保留上级、账期、区划、报价规格和空成本。关联商品按 20 条分页，需有商品查看权限。上传进行时等待附件绑定完成再保存。

## 用户档案与关联明细

前后端配套发布，后端迁移至 V202612152100。用户列表使用 users 权限，编辑、冻结、导出分别检查 users.edit、users.status、users.export。导出复用已生效筛选，可选 Excel 或 CSV，单次最多 5000 条。可直接维护手动俱乐部归属，清空后恢复自动匹配。已核验手机号只读。

用户与俱乐部通过 MemberRecords 共用关联明细。每页 50 条，页签数量来自档案总数。订单和电子合同使用订单查看权限。浏览时长为空时显示未采集。验收覆盖已付款与待付款、部分回款、已作废合同、跨北京时间零点的注册筛选和仅有编辑权的账号。

## 财务管理

订单账款、供应商账款、待开票列表和已开票列表共用后台财务服务与公共字典。菜单权限控制浏览，收付款、批量核销、凭证补传、发票登记、原件访问和导出分别授权。账款按业务编号与交易流水核对。开票申请由已完成且财务核销足额的订单产生，上传原件后在已开票列表及订单详情查阅，换件保留版本。财务原件通过私桶按请求授权，代理须支持电子票据 PDF 20 MiB、图片 8 MiB。

## 复用导入导出

主档页面调用 `MasterBatch`，传入 module、title、state、disabled 和已查询成功的 filters，用 imported 事件刷新列表。见 `src/pages/Clubs.vue`。文件请求统一使用 `src/api/workbook.ts`，字段由后端声明。仅导出的用户页使用 downloadList，保留既有用户导出授权。

主档批量操作要求页面和操作权限均覆盖全部数据。俱乐部模板与导入还需新增权限和导入权限，导出需导出权限。当前未登记俱乐部导入导出专项权限，故默认隐藏。批量新增按编码防重，每行最多一位店长，导出负责人电话脱敏。
