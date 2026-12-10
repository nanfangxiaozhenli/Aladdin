# 影策与 new-api 共用账号和钱包实施方案

> 状态：分阶段实施中。身份授权码交换、余额只读和受限 Relay 委托已有代码；动态模型目录、健康状态和真实生图垂直切片仍待实施，统一账号的通用新任务保持拒绝创建。制定日期：2026-09-23。
>
> 目标：让 `open-ai-canvas`（影策，画布应用方）与独立的 `new-api` 仓库（模型中转/计费方）面向同一批用户提供统一登录、统一钱包和统一模型调用体验，同时保持两个仓库可独立发布、回滚和扩容。

## 1. 结论先行

### 1.1 推荐形态：两个项目，单一权威账户与钱包服务

**不建议把两个仓库合并成一个项目，也不建议让两个项目直接共用数据库表。**推荐部署为两个独立应用：

```text
浏览器
  ├─ 影策 Web：画布、项目、素材、任务 UI
  │    └─ 影策 Backend：画布/资源/任务编排、业务权限、用量展示
  │          └─ new-api Relay：模型协议中转、上游渠道、统一扣费
  └─ new-api Web：账户、安全设置、充值、钱包流水、API Token（可选）

统一身份与钱包权威：new-api
影策业务数据权威：影策 Backend
```

影策不直接读取 new-api 数据库，也不把 new-api 的用户表、额度列、Session 表复制进影策。两个项目通过**受控的服务端身份桥接和计费接口**协作。

### 1.2 为什么不是合并仓库

- 两者职责已经清晰分离：影策负责工作台和异步画布任务；new-api 负责多协议 Relay、上游模型、用户额度、支付和用量计费。
- new-api 的鉴权实现包含浏览器 Session、短期 Access Token、Refresh Cookie、PAT、OAuth/OIDC、Passkey、2FA 和授权控制；影策当前是自己的 Cookie Session 和本地用户模型。合并会把两套安全边界揉成一个高耦合运行时。
- 影策当前的钱包以 `microcredits`、账单订单、预占/结算/退款和支付插件为核心；new-api 当前以用户 `quota`、Token/API Token、Relay 预扣/后结算、充值/订阅为核心。两套金额单位、订单状态和退款语义不能通过“共用一张余额表”安全解决。
- 独立项目可以先灰度接入，失败时回到影策本地账号/钱包；合并后回滚需要同时回滚认证、数据迁移和业务任务。

### 1.3 关键决策

| 领域 | 权威系统 | 影策职责 | new-api 职责 |
|---|---|---|---|
| 用户身份 | new-api | 保存外部用户映射和最小展示快照 | 登录、注册、Session、OAuth、MFA、账号状态 |
| 钱包余额 | new-api | 展示缓存/快照，不做最终扣费 | 余额、充值、订阅、扣费、退款、流水 |
| 模型调用 | new-api | 发起经过授权的画布调用 | API Token、模型路由、上游请求、模型侧计费 |
| 画布数据 | 影策 | 项目、画布、素材、节点、任务 | 不保存画布业务数据 |
| 任务编排 | 影策 | 创建、轮询、取消、资源回写 | Relay/上游模型任务与请求级计费 |
| 审计 | 两边各自保留 | 画布动作、资源归属、调用关联 ID | 登录、钱包、API Token、模型请求和账单 |
| 支付 | new-api | 跳转或嵌入统一钱包入口 | 支付渠道、回调、入账、对账 |

## 2. 当前代码事实与差距

### 2.1 影策现状

- 影策已有独立认证入口和用户模型，入口在 `backend/internal/auth`、`backend/internal/handler/auth.go`、`web/src/services/api/auth.ts`。
- 影策已有本地钱包、微积分账单订单、积分流水、预占/结算/退款和支付插件；相关能力分布在 `backend/internal/model`、`backend/internal/repository`、`backend/internal/app`、`backend/internal/handler` 和 `web/src/services/api/wallet.ts`。
- 影策已有 NewAPI 协议适配，包含 `newapi`、`newapi-channel-1`、`newapi-channel-2` 等模型渠道，主要解决协议、异步视频任务和响应解析，不等于共享登录或共享钱包。
- 影策当前的模型任务可以在创建时预占本地钱包，并在成功、失败、不确定时结算、退款或转人工核对。若直接改成 new-api 扣费，必须先定义谁是最终账单系统，不能两边同时扣费。

### 2.2 new-api 现状

- new-api 已有成熟的浏览器登录会话控制面：短期 Access Token、HttpOnly Refresh Cookie、Session 撤销、`auth_version`、Redis/数据库回源校验，以及 PAT/API Token。
- new-api 已有面向 Relay 的 TokenAuth、用户分组、额度预扣/后结算、失败退款和用量日志；也有用户额度管理、充值、订阅和支付回调能力。
- new-api 的 Relay API 适合作为模型中转，但现有 Relay Token 不是浏览器 SSO，也不应直接放进影策浏览器或任务正文。
- new-api 当前浏览器 API、Session Cookie 和 API Token 的受众/Origin 约束与影策不同；必须新增一个专门的服务端集成合同，不应让影策伪造 new-api 浏览器 Cookie 或直接复用内部数据库模型。

### 2.3 参考站点的使用边界

用户提供的 `leyiapi.com` 与 `leyi13.xyz` 可作为“模型中转站 + 创作应用站”形态的产品参考，但本次在受限环境中 DNS 查询失败，未能验证其页面、交互或内部实现。因此本方案不把它们当作协议或安全实现依据，只采纳用户描述的产品目标：

1. 用户在创作站使用画布能力；
2. 模型请求由中转站统一承载；
3. 用户不需要在创作站重复维护模型密钥；
4. 账户余额、充值和模型用量有统一感知。

## 3. 目标用户体验

### 3.1 首选登录体验：new-api 作为身份提供方，影策建立本地映射

1. 用户访问影策。
2. 未登录时点击“使用统一账号登录”。
3. 影策后端创建一次性、短时有效、单用途的授权流程，并将浏览器重定向到 new-api 的授权页。
4. new-api 完成登录、2FA/Passkey/OAuth 等自身安全流程后，回调影策后端；回调只携带一次性 `code`，不携带用户资料和可长期使用的 Token。
5. 影策后端使用服务端凭据向 new-api 换取用户身份断言；校验 `iss`、`aud`、`nonce/state`、签发时间、过期时间、单次使用和签名。
6. 影策按 `issuer + subject` 查找或创建本地 `external_identity` 映射，并签发**影策自己的本地 Session**。
7. 影策页面展示 new-api 返回的余额摘要，但余额查询和扣费仍由 new-api 权威接口完成。

这不是两个站点共享 Cookie，而是标准的后端对后端身份联邦。影策保留自己的 Session，new-api 保留自己的 Session；一边注销不应静默伪造另一边的 Cookie。可以在后续阶段增加前端登出联动。

### 3.2 钱包体验：new-api 是唯一扣费方

- 影策顶栏显示 new-api 的 `availableBalance`、`currency`、更新时间和“充值/账单”入口。
- 点击充值或流水跳转 new-api 钱包页面，使用短时 `return_to` 和 CSRF 防护，不把用户 ID、余额或 Token 放入 URL。
- 影策创建需要计费的模型任务前，向 new-api 获取报价并创建**与 Relay 原生计费一体化**的任务授权，获得 `authorizationId`、最大金额、过期时间和幂等键。此授权不是第二套钱包预扣。
- new-api 为影策后端签发短期、单用户、单任务、限定模型/用途的 Relay 委托凭据；影策不接触用户 PAT，不把凭据保存进 localStorage、任务正文、URL 或日志。Relay 必须把该授权映射回 new-api 用户账户。
- Relay 创建/异步完成时使用**同一授权 ID 和 new-api 原生账本**计费；影策仅报告可核查的任务状态并查询最终账单。完成、失败和取消由 new-api 根据 Relay/上游可信状态结算或退款，不接受影策单方面提交金额/用量作为扣费事实。
- 影策只把 new-api 的账单状态和关联 ID 写入自己的任务/调用日志，不能本地再扣一遍钱包。

### 3.3 模型可见性

new-api 返回给影策的是经过授权的模型目录或影策专用模型组，不直接把所有管理员渠道暴露给画布。影策可在自己的设置中做能力映射（文本/图片/视频/音频、参数和异步状态），但价格和最终可扣金额来自 new-api 的报价合同。

## 4. 集成合同设计

> 以下是实施前冻结的合同草案；正式编码前应在两个仓库各自补 OpenAPI/契约测试，并以最终版本为准。

### 4.1 身份发现与配置

影策后端配置：

```text
CANVAS_AUTH_PROVIDER=newapi_oidc
CANVAS_NEWAPI_BASE_URL=https://new-api.example.com
CANVAS_NEWAPI_ISSUER=https://new-api.example.com
CANVAS_NEWAPI_CLIENT_ID=canvas-server
CANVAS_NEWAPI_CLIENT_SECRET=<secret-manager>
CANVAS_NEWAPI_REDIRECT_URI=https://canvas.example.com/api/auth/newapi/callback
CANVAS_NEWAPI_SCOPES=openid profile email
CANVAS_NEWAPI_AUDIENCE=canvas
```

new-api 侧需要提供：

- OIDC Discovery 或等价的固定授权/Token/JWKS 端点；
- 注册影策专用 confidential client；
- 明确 `issuer`、`subject`、`audience` 和可选 `email`/`name` claim；
- 影策回调地址白名单；
- 影策服务端客户端密钥轮换机制；
- 对影策应用标识、用户和 scope 的最小授权。

若当前 new-api 分支不能直接提供完整 OIDC，短期可实现同等安全等级的“服务端授权码交换”接口，但不得采用前端直传密码、影策读取 new-api 数据库、共享 Session Cookie 或长期 PAT 登录画布。

### 4.2 影策侧身份映射

新增设计对象（正式实施时落到影策数据库）：

```text
external_identities
- id
- user_id                  // 影策本地用户 ID
- issuer                  // 固定规范化 URL
- subject                 // new-api 稳定用户主体 ID
- email_snapshot          // 非权威展示快照，可为空
- display_name_snapshot   // 非权威展示快照
- status                  // active / revoked
- last_seen_at
- created_at
- updated_at
UNIQUE (issuer, subject)
```

约束：

- 不以邮箱作为唯一关联键；邮箱变更不能换绑到另一个影策账号。
- 自动创建本地用户前检查同一 `issuer + subject` 是否已有映射；冲突必须停止并人工处理。
- new-api 用户被禁用或身份断言撤销时，影策不得继续发放新 Session 或创建新任务。
- 影策本地管理员账号与外部身份账号分开，保留 break-glass 管理入口。

### 4.3 影策服务端调用 new-api

建议新增内部 API 版本，例如 `/internal/integrations/canvas/v1`。端点最小集合：

| 端点 | 用途 | 幂等/安全要求 |
|---|---|---|
| `POST /auth/exchange` | 一次性授权码换用户断言 | code 单用、短过期、绑定 client/redirect URI |
| `GET /users/me` | 获取用户状态和账户摘要 | 服务端 Token；不返回密钥 |
| `GET /models` | 获取影策可用模型目录 | 按 client/user/group 授权；带版本/ETag |
| `POST /billing/quote` | 对模型/参数报价 | 返回货币、价格、上限、有效期、规则版本 |
| `POST /billing/authorize` | 在 Relay 原生账本创建任务授权并按既定规则锁定额度 | `Idempotency-Key`；绑定 user/task/client；不得形成 Relay 之外的第二笔扣费 |
| `POST /relay/delegations` | 为指定授权签发短期委托调用凭据 | 限用户、任务、模型、预算；只能由影策服务端取得 |
| `GET /billing/authorizations/:id` | 查询授权、Relay 请求与最终账单状态 | 只返回绑定 client/user 的记录；支持超时后恢复 |
| `POST /billing/report-outcome` | 影策报告已确认的任务终态或不确定状态 | 幂等；new-api 必须核对 Relay/上游事实后自行结算/退款 |
| `GET /billing/transactions` | 影策侧展示关联流水 | 只读、分页、按 user scope |

所有响应使用统一结构：

```json
{
  "code": 0,
  "data": {},
  "msg": "",
  "reason": ""
}
```

跨系统主键：

```text
integration_request_id  // 每次影策请求全链路唯一
canvas_task_id          // 影策任务 ID
authorization_id        // new-api 预授权 ID
billing_transaction_id  // new-api 最终账单 ID
provider_request_id     // new-api/上游任务 ID
```

**落地前的硬门槛**：new-api 当前 Relay 以 API Token 识别用户并对其 `quota` 原生预扣/结算。上述 `/billing/*` 和 `/relay/delegations` 是拟新增的专用集成端点，不是当前已有 API；必须在 new-api 内部让它们复用同一笔 Relay 原生账本，并以可验证测试证明一次任务只有一次余额变动。若无法实现，应退回“只由原生 Relay 按用户委托 Token 扣费、影策只读查询结果”的简化方案，不能把独立钱包预扣叠加在原生 Relay 扣费上。

### 4.4 扣费状态机

```text
quoted
  -> authorized
      -> running
          -> settled
          -> refunded
          -> uncertain -> reconciled(settled|refunded|manual_review)
```

规则：

- `quote` 只报价，不改余额。
- `authorize` 可重复提交同一幂等键，必须返回同一个授权结果；Relay 不得再次独立预扣同一任务。
- 影策任务提交失败且确认请求未发出：通知 new-api；由 new-api 对同一授权幂等释放。
- 上游明确失败且 new-api 确认没有可计费消耗：由 new-api 退款；影策不能自行指定退款金额。
- 上游已接受、任务状态未知、网络断开或结算响应超时：`uncertain`，禁止影策自行退款后重试创建。
- 视频/图片异步任务只能由最终状态或人工/对账任务决定结算，轮询请求不重复授权。
- new-api 的账单状态是最终权威；影策本地的 `billingStatus` 只是镜像和排障索引。

## 5. 部署边界

### 5.1 推荐生产拓扑

```text
canvas.example.com       -> Canvas Web + Canvas Backend
api.example.com          -> new-api Web + new-api API/Relay

Canvas Backend --mTLS/private network--> new-api integration API
Canvas Backend --HTTPS/private network--> object storage/other resources
new-api         --HTTPS/private network--> model providers
```

- 两个项目分别使用自己的容器、发布流水线、健康检查和日志索引。
- new-api 数据库和 Redis 只由 new-api 访问；影策数据库和 Redis 只由影策访问。
- 影策到 new-api 的内部接口不直接暴露公网；若必须跨公网，使用 HTTPS + mTLS 或签名请求 + IP/网络限制。
- 生产域名、Cookie Domain、CORS Origin 和 CSP 分别配置，不能为了“共享登录”设置宽泛的 `.example.com` Cookie。
- 只有 web 入口对公网开放；后端管理端口保留在内部网络或受保护反向代理后。

### 5.2 本地开发拓扑

建议各仓库继续独立运行：

```text
new-api:     127.0.0.1:3000
影策 backend: 127.0.0.1:8080
影策 web:     Vite 本地端口
```

通过本地 HTTPS 反向代理或开发域名模拟两个 Origin，例如：

```text
canvas.local.test -> 影策
api.local.test    -> new-api
```

本地使用专用测试数据库和测试支付配置，不把 new-api 仓库的真实 `.env`、数据库或 API Key 接入影策。

## 6. 分阶段实施 Runbook

### M0：合同和基线（先做，不改用户业务路径）

- 在两个仓库确认当前分支、未提交修改、部署入口和数据库备份流程。
- 冻结身份 claim、金额单位、错误码、订单状态和幂等键格式。
- 添加只读架构/契约文档和接口示例；不接入生产登录，不改现有钱包扣费。
- 产物：OpenAPI 草案、时序图、威胁模型、回滚说明、跨仓库契约测试样例。

### M1：new-api 适配层（影策仍使用本地账号/钱包）

- new-api 提供影策专用 client、用户状态/模型目录/报价只读接口。
- 影策新增 server-to-server client，仅做连接、超时、错误映射、请求签名和 correlation ID。
- 影策后台增加“外部身份/钱包集成关闭”配置和诊断信息。
- 验收：影策可用测试用户读取 new-api 身份摘要、模型目录和报价；失败时不影响本地钱包。

动态模型目录和健康状态的独立实施合同见[《new-api 动态模型目录与健康状态实施方案》](new-api-dynamic-model-catalog-health.md)。

### M2：统一登录灰度

- 实现授权码跳转、回调、单次消费、state/nonce、JWKS/签名校验和 external identity 映射。
- 保留影策本地登录作为管理员 break-glass 和灰度回退；普通用户按白名单启用。
- 补账号冲突、禁用用户、邮箱变化、重复回调、回调重放和注销测试。
- 验收：同一 new-api 用户进入影策后稳定映射到同一影策账号，不能通过改邮箱换绑他人。

### M3：统一余额只读展示

- 影策钱包 UI 改为显示 new-api 钱包摘要，并提供“充值/流水”外链。
- 本地钱包入口只对未迁移用户或管理员显示，避免用户误认为两套余额相加。
- 对余额查询增加短 TTL 缓存，但余额不足判断始终由 new-api 的原生账本授权接口决定。
- 验收：充值后影策余额刷新；new-api 禁用/超时/返回过期数据时 UI 明确显示不可用，不展示伪造余额。

### M4：模型调用切换到 new-api 计费

- 先选择一个低风险文本模型做端到端灰度，再扩展图片、视频、音频。
- 影策创建任务变成 quote -> 原生账本 authorize -> 领取短期委托凭据 -> Relay invoke -> 查询/报告 outcome；最终结算、退款与不确定状态由 new-api 基于原生 Relay 事实裁定。若原生集成暂不可用，先走只读报价 + 按用户委托 Token 调用的简化路径，不新增第二次预扣。
- 禁止影策本地账单和 new-api 账单双写扣费；影策本地只保留外部账单关联记录。
- 为异步任务、取消、重试、轮询和服务重启补幂等恢复。
- 验收：成功只扣一次；明确失败全额退回；不确定状态不重复创建、不自动错误退款。

### M5：充值与账户入口统一

- new-api 成为唯一充值、订阅和钱包流水入口。
- 影策保留跳转入口，不复制支付回调和渠道密钥。
- 观察一个完整结算周期后，关闭迁移用户的影策本地充值与本地赠送余额入口。
- 验收：支付回调只在 new-api 入账一次；影策能通过关联 ID 展示结果；对账可定位跨系统差异。

### M6：扩展与清理

- 扩展到全部模型能力和多租户/团队策略（若有）。
- 根据稳定运行数据移除仅为迁移保留的影策本地钱包路径；保留可审计的历史只读数据。
- 评估是否做前端登出联动、统一用户中心或反向代理下的统一导航，而不是共享 Cookie。

## 7. 安全和失败策略

### 7.1 必须禁止

- 影策直接连接 new-api 数据库。
- 两边共用 SQLite 文件、GORM 表或 Redis key 空间。
- 浏览器把 new-api PAT、API Key 或长期 Access Token 存入 `localStorage`、URL、画布 JSON 或任务正文。
- 影策代替 new-api 校验钱包余额后直接调用 Relay。
- 以邮箱、用户名或显示名作为跨系统唯一身份键。
- 为解决跨域而设置宽泛 Cookie Domain、`Access-Control-Allow-Origin: *` 或关闭 Origin/CSRF 校验。
- 同一模型任务在影策和 new-api 各创建一笔可扣费订单。

### 7.2 超时与重试

| 情况 | 影策动作 | new-api 账单动作 |
|---|---|---|
| 身份交换超时 | 不建本地 Session，允许重试 | 不产生扣费 |
| 报价超时 | 阻止创建任务 | 不产生扣费 |
| 授权响应超时 | 用幂等键查询授权结果，不盲重试 | 保持可查询状态 |
| 上游请求前失败 | 报告未发出并查询授权状态 | 对同一授权幂等释放 |
| 上游已接受但影策断线 | 恢复/查询原任务 | 进入 running/uncertain，不新建请求 |
| 结算响应超时 | 查询账单状态，不重复结算 | 保持最终状态可重放 |
| new-api 不可用 | 新任务 fail-closed；已有任务进入恢复队列 | 不产生影策侧伪扣费 |

## 8. 数据迁移与回滚

### 8.1 用户迁移

- 第一阶段不迁移密码哈希，不导入 new-api Session，不合并同名账号。
- 使用 `issuer + subject` 建立映射；旧影策账号与 new-api 账号无法自动确认归属时，进入人工绑定流程。
- 影策原用户 ID 作为业务数据主键保持不变，避免画布、素材、任务和权限外键迁移。
- 迁移前导出用户映射、余额快照、未完成任务和未闭合账单；保存校验和与操作审计。

### 8.2 钱包迁移

- 不把影策 `microcredits` 直接写入 new-api `quota`，除非先冻结兑换比例、币种精度、赠送余额、过期规则和退款责任。
- 若必须迁移，使用一次性“迁移入账”订单：包含源系统用户、源余额快照、兑换规则版本、目标入账金额、幂等键和人工审批记录。
- 迁移期间禁止并行修改两边余额；采用冻结窗口或按用户分批切换。
- 未迁移用户继续走影策本地钱包；已迁移用户的模型扣费只走 new-api。

### 8.3 回滚

- M1 可直接关闭 feature flag，不影响仍使用本地登录的用户。M2 关闭统一登录时，原有本地账号可走本地登录；只通过 new-api 创建且没有本地登录凭据的用户无法直接回退，须保留已签发影策 Session 的受控有效窗口，或事先准备经过身份验证的账号恢复流程。不能为其自动生成可预测密码。
- M3 只读展示回滚不改变余额。
- M4 之后不能仅靠关闭开关回滚：必须先停止新任务、处理 running/uncertain 账单、导出关联关系，再切回本地扣费。
- 任何回滚都不能将已在 new-api 结算的账单再次退款或在影策重复扣费。

## 9. 验收矩阵

### 身份

- 同一用户首次登录、重复登录、刷新、跨浏览器登录映射到同一影策用户。
- 授权码过期、重放、错误 client、错误 redirect URI、错误 audience、错误 issuer、JWKS 轮换均 fail-closed。
- new-api 禁用用户无法创建新影策 Session；已有影策 Session 的处理策略明确且可验证。
- 同邮箱不同 subject 不自动合并；同 subject 不可创建第二个影策用户。

### 钱包与账单

- 余额展示、充值回跳、流水查询按用户隔离。
- 授权接口幂等；相同任务重试不增加授权金额。
- 文本、图片、视频、音频分别覆盖成功、明确失败、取消、超时、上游已接受、结算超时。
- 进程重启后能从 `authorizationId`/`billingTransactionId` 恢复，不重复创建模型任务。
- 不确定状态进入对账，不显示“已退款”或“已成功扣费”的错误结论。

### 安全与运维

- 浏览器不持有 new-api 服务端凭据；日志、诊断包和错误响应不泄露 Token、Cookie、API Key。
- 两套数据库、Redis、备份和数据目录权限隔离。
- new-api 或集成接口不可用时新任务 fail-closed，已有任务可查询/恢复。
- 监控身份交换失败率、报价/授权延迟、账单不确定数、跨系统关联缺失和余额展示过期率。
- 有备份、灰度、feature flag、停止新任务和账单对账 runbook。

## 10. 本阶段明确不做

- 不合并两个 Git 仓库。
- 不共享数据库、SQLite 文件、Redis key 或 Cookie。
- 不把 new-api 的 Web UI 嵌入影策作为第一阶段方案。
- 不在影策重新实现 new-api 的充值支付、OAuth、MFA、Token 管理。
- 不为了兼容旧字段而同时保留两套长期扣费真相。
- 不在本方案落地代码；下一步应先评审本合同，再分别在两个仓库实现 M0/M1。
