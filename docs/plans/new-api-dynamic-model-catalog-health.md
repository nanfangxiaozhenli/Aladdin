# new-api 动态模型目录与健康状态实施方案

> 状态：设计已落地，等待真实生图上游接口文档后实施。制定日期：2026-09-24。
>
> 本方案解决两个问题：影策如何动态发现 new-api 中已经配置的模型，以及如何在影策展示类似“正常 / DEGRADED / 延迟 / 节点 Ping / 7 天可用性 / 最近检查记录”的模型状态。上游平台的协议、字段和鉴权以用户后续提供的真实接口文档为准，本方案不预设供应商私有字段。

## 1. 结论

影策不应硬编码某个供应商或模型，也不应直接读取 new-api 数据库或调用 new-api 普通管理后台接口。最终形态为：

```text
管理员在 new-api 管理端配置渠道、分组、模型、价格和协议
              ↓
new-api 生成面向影策 client 的动态模型目录
              ↓
new-api 定时/按需探测已授权模型并维护健康快照
              ↓
影策后端通过专用集成 API 拉取目录和状态
              ↓
影策前端缓存、自动刷新、手动刷新并展示模型卡片
              ↓
用户选择 offeringId，影策通过 new-api 委托路径发起生成
```

### 1.1 两个事实必须分开

| 事实 | 权威方 | 说明 |
|---|---|---|
| 模型是否已配置 | new-api | 由渠道、模型、分组和管理员启用状态决定 |
| 模型是否允许影策看到 | new-api | 按 client、用户、分组和能力过滤 |
| 模型当前健康状态 | new-api | 由探测任务和最近窗口统计决定 |
| 模型价格和额度上限 | new-api | 报价时再次校验，目录价格仅用于展示 |
| 模型最终调用渠道 | new-api | 影策不接触 Base URL、API Key 和供应商协议细节 |
| 用户界面展示与刷新 | 影策 | 只消费专用接口，不成为模型事实的权威 |
| 任务状态和资源回写 | 影策 + new-api | new-api 掌握上游/账单事实，影策掌握画布任务和资源关联 |

### 1.2 模型项不是裸模型名

不能只使用 `model = "gpt-5.6"`。同一个模型可能存在多个渠道、分组、价格、协议和健康状态，因此影策使用 new-api 返回的稳定 `offeringId`：

```json
{
  "offeringId": "openai-standard-gpt-5.6",
  "provider": "OpenAI",
  "group": "standard",
  "model": "gpt-5.6",
  "capabilities": ["text"],
  "protocol": "openai-chat-completions",
  "channelCount": 3,
  "healthyChannelCount": 2,
  "status": "degraded"
}
```

`offeringId` 是调用选择器，不是供应商密钥，也不是数据库主键暴露。new-api 必须在每次报价和提交时重新校验它的当前权限和配置版本。

## 2. 当前代码基线

### 2.1 已有能力

- 影策已经有 new-api 身份交换、外部身份映射和钱包只读查询。
- new-api 已有影策专用受限 Relay 委托接口，支持单次领取、任务/模型/额度绑定、状态查询和原生账本限制。
- 影策已经有 `NewAPIRelaySubmission` 持久化结构和部分委托客户端测试。
- 影策统一模式下普通任务仍拒绝创建，避免在通用调用链尚未接通时误扣本地钱包。
- 影策自身已有系统模型目录能力，但该目录描述的是影策本地系统渠道，不等于 new-api 的动态目录；不能直接把两者混用。

### 2.2 当前缺口

- new-api 尚未提供面向影策的动态模型目录接口。
- new-api 尚未把健康探测、历史窗口统计和目录版本作为稳定集成合同暴露。
- 影策尚未提供面向画布的模型目录代理接口和刷新策略。
- 影策当前已有的部分 Relay 客户端仍针对固定模型/固定任务协议，不能作为通用动态目录调用实现。
- 生图上游的请求、响应、异步查询、素材上传、失败和计费字段尚未根据真实平台文档冻结。

## 3. new-api 专用目录合同

建议新增版本化内部接口：

```text
GET /api/internal/integrations/canvas/v1/catalog
GET /api/internal/integrations/canvas/v1/catalog/offerings/:offeringId
POST /api/internal/integrations/canvas/v1/catalog/refresh
```

所有接口只允许影策后端使用 `X-Canvas-Client-Secret` 或等价服务端认证，响应设置 `Cache-Control: no-store`。浏览器不得直接调用。

### 3.1 目录查询

请求参数建议：

```text
capability=text|image|video|audio   可选
status=all|healthy|degraded        可选，默认 all
cursor                             可选
if_version                         可选
```

响应合同：

```json
{
  "code": 0,
  "data": {
    "version": "catalog-20260924-001",
    "generatedAt": "2026-09-24T10:00:00Z",
    "expiresAt": "2026-09-24T10:01:00Z",
    "refreshAfterSeconds": 60,
    "offerings": [
      {
        "offeringId": "image-standard-model-a",
        "displayName": "模型 A",
        "provider": "Provider A",
        "group": "standard",
        "model": "provider-model-a",
        "capabilities": ["image"],
        "protocol": "provider-specific-image-v1",
        "enabled": true,
        "visible": true,
        "configVersion": "channel-config-version",
        "status": "healthy",
        "health": {
          "checkedAt": "2026-09-24T09:59:00Z",
          "latencyMs": 820,
          "endpointPingMs": 24,
          "availability7d": 99.2,
          "recentChecks": [
            {
              "checkedAt": "2026-09-24T09:58:00Z",
              "status": "healthy",
              "latencyMs": 790,
              "errorCode": ""
            }
          ]
        },
        "billing": {
          "currency": "new-api-quota",
          "mode": "fixed_request",
          "inputPrice": 0,
          "outputPrice": 100000,
          "maxQuota": 500000
        },
        "inputSchema": {
          "version": "1",
          "supportsPrompt": true,
          "supportsReferenceImage": true,
          "supportsReferenceVideo": false,
          "supportsAspectRatio": true,
          "supportsSize": true,
          "supportsBatch": false
        }
      }
    ]
  },
  "msg": ""
}
```

字段约束：

- `offeringId` 稳定、不可由客户端任意拼接；配置变化时保留旧项的历史可查询性，但新任务必须按当前版本校验。
- `enabled` 表示管理员启用，`visible` 表示当前 client/用户可见；任一为 `false` 都不能提交新任务。
- `status` 只能是 `healthy`、`degraded`、`unhealthy`、`disabled` 或 `unknown`。
- `billing` 只提供展示所需的价格和币种，不构成最终扣费承诺；最终价格必须走报价接口。
- `inputSchema` 是影策生成表单和参数校验的能力摘要，不允许直接作为 new-api 的上游请求体。
- 不返回渠道密钥、完整 Base URL、内部 Token、数据库 ID、供应商私有凭据、原始请求体或用户隐私。

### 3.2 单个 offering 查询

用于用户打开详情、任务提交前刷新和目录缓存命中后确认：

```text
GET /api/internal/integrations/canvas/v1/catalog/offerings/:offeringId
```

必须返回当前 `configVersion`、健康状态、能力 schema、报价版本和可见性。影策不能仅凭旧目录缓存提交任务。

### 3.3 刷新接口

```text
POST /api/internal/integrations/canvas/v1/catalog/refresh
```

该接口由影策后端调用，不由普通用户直接调用。请求可包含：

```json
{
  "scope": "canvas",
  "capabilities": ["image"],
  "requestedBy": "canvas-backend",
  "reason": "user_manual_refresh"
}
```

刷新接口不能每次都同步打满所有上游。new-api 应使用：

- 目录缓存；
- 每个 offering 的探测冷却时间；
- singleflight/分布式锁；
- 并发上限；
- 失败退避；
- ETag 或目录版本；
- 按能力和分组分批刷新。

返回 `202` 表示刷新已排队，影策继续使用最近快照并显示“正在刷新”；返回 `200` 表示已有新快照可用。

## 4. 健康状态模型

### 4.1 状态语义

| 状态 | 进入条件 | 影策行为 |
|---|---|---|
| `healthy` | 最近探测成功，延迟和错误率在阈值内 | 正常展示和允许提交 |
| `degraded` | 可用但延迟、错误率或部分渠道异常 | 展示警告，可按策略允许提交 |
| `unhealthy` | 连续探测失败或所有渠道不可用 | 默认禁止新提交，已有任务继续查询 |
| `disabled` | 管理员关闭或 client 无权限 | 不展示或标记不可用 |
| `unknown` | 尚未探测、探测过期或状态来源异常 | 默认禁止新提交，不能当作健康 |

健康状态必须区分“模型配置状态”和“运行探测状态”。管理员主动关闭不能被一次成功探测覆盖。

### 4.2 探测原则

探测不应默认产生用户账单，也不应使用真实用户额度。优先顺序：

1. 检查配置完整性、渠道启用状态、模型映射和凭据可用性；
2. 对供应商支持的健康/模型列表接口执行轻量探测；
3. 若只能通过真实生成探测，必须使用专用探测账户、预算上限和隔离标识，不能混入普通用户账单；
4. 对异步生图模型可分为“入口可达性”与“真实生成成功率”，不把单次入口 Ping 伪装成完整模型健康；
5. 探测请求和用户请求分开记录，日志脱敏并标记 `probe=true`。

### 4.3 指标定义

- `endpointPingMs`：new-api 到上游接口建立连接并返回响应头的延迟，不等同于完整生成时间。
- `latencyMs`：探测操作从请求开始到可判定结果的耗时；异步模型应单独记录创建延迟和完成延迟。
- `availability7d`：过去 7 个自然日内有效探测的成功比例；样本不足时返回 `null` 和 `insufficient_data`，不显示虚假百分比。
- `recentChecks`：固定数量或固定时间窗口的脱敏检查点，不能返回请求正文、Token 或供应商密钥。
- 多渠道 offering 的总体状态应说明聚合规则，例如“至少一个渠道健康”或“健康渠道比例达到阈值”，并由 new-api 统一决定。

## 5. 影策目录代理与刷新

影策前端只请求自己的业务接口：

```text
GET  /api/model-catalog?capability=image
POST /api/model-catalog/refresh
GET  /api/model-catalog/:offeringId
```

影策后端职责：

- 校验当前用户和外部身份状态；
- 使用服务端凭据调用 new-api；
- 按用户/项目/能力过滤返回结果；
- 使用短 TTL 缓存目录和状态；
- 处理版本、ETag、超时、取消和旧响应覆盖；
- 不把 new-api 内部错误、Token 或上游 URL返回给浏览器；
- 在 new-api 不可用时返回明确的 `stale`/`unavailable` 标记，而不是把旧状态伪装成实时健康。

### 5.1 推荐刷新策略

```text
页面首次打开：立即请求影策目录接口
影策后端目录缓存：15～30 秒
new-api 健康快照：约 60 秒，按 offering 冷却
前端自动刷新：60 秒
手动刷新：立即请求影策后端；new-api 受冷却/锁保护
```

模型在 new-api 中途新增后的可见时间取决于缓存：

- 重新打开页面：通常在影策下一次请求时发现；
- 自动刷新：最坏约为影策缓存 TTL + 前端刷新间隔 + 网络耗时；
- 手动刷新：在 new-api 目录已提交且没有冷却阻塞时立即发现；
- 若 new-api 采用异步探测，模型可先显示 `unknown/检查中`，探测成功后再转为 `healthy`。

第一阶段不需要 SSE/WebSocket。目录版本、短缓存和手动刷新已经能够支持动态添加模型；只有后续确有实时运营需求时再增加推送。

### 5.2 前端状态展示

影策模型卡片至少展示：

- 提供商、分组、模型显示名；
- 能力标签；
- `healthy/degraded/unhealthy/unknown/disabled` 状态；
- 最近检查时间；
- 节点 Ping 和模型探测延迟；
- 7 天可用性及样本不足提示；
- 最近检查柱状图；
- 自动刷新倒计时、刷新中和刷新失败状态；
- 价格展示和“最终价格以提交前报价为准”提示。

状态颜色不能只靠颜色表达，必须同时有文字、图标或可访问标签。`degraded` 不应默认等同于“不可用”，最终是否允许提交由 new-api 的目录策略和影策的任务准入共同决定。

## 6. 生图上游接入边界

用户后续提供真实生图平台 API 文档后，按以下顺序判断，不提前假设协议：

### 6.1 只需 new-api 手动配置

满足以下条件时，优先在 new-api 管理后台配置，不改供应商代码：

- new-api 已支持该上游协议；
- 创建、查询、结果 URL、失败状态和鉴权方式都能由现有渠道/插件表达；
- 图片尺寸、比例、参考图、批量等参数能由现有 schema 或映射承载；
- new-api 原生计费和失败退款测试通过。

此时影策只读取 new-api 动态目录，并根据 `inputSchema` 生成表单。

### 6.2 需要 new-api 增加协议/插件

若供应商有私有签名、特殊上传、特殊异步状态或结果包装，必须在 new-api 的 provider/plugin/relay 层实现：

- 上游请求组装和鉴权；
- 参考图/文件上传与临时 URL；
- 创建响应中的任务 ID 提取；
- 查询接口和状态归一化；
- 图片 URL、尺寸、错误字段解析；
- 取消、超时、失败退款和不确定状态；
- 探测方式和健康指标。

影策不实现这些供应商细节，只消费 new-api 归一化后的任务合同。

### 6.3 影策侧必须通用化

影策不再新增类似 `SubmitNewAPIDoubao` 的模型专用调用。应逐步抽象为：

```text
GetCanvasCatalog(capability)
GetCanvasOffering(offeringId)
QuoteCanvasOffering(offeringId, normalizedInput)
AuthorizeCanvasTask(offeringId, taskId, payloadDigest, maxQuota)
SubmitCanvasTask(delegation, normalizedPayload)
QueryCanvasTask(taskId)
```

影策只提交 `offeringId + 规范化参数 + 资源引用`；new-api 决定实际渠道、供应商模型和协议。

## 7. 数据与缓存设计

### 7.1 new-api 权威数据

new-api 内部需要能追溯：

- offering 与渠道/模型/分组的当前映射；
- client 可见性和用户组规则；
- 配置版本；
- 健康探测结果和窗口统计；
- 探测来源、时间和错误分类；
- 目录版本；
- 价格/计费规则版本。

具体表名服从 new-api 现有模型和迁移约定，不直接暴露给影策。

### 7.2 影策缓存

影策可以缓存以下非敏感数据：

- 目录版本；
- offering 展示字段；
- 健康快照；
- `staleAt`、`expiresAt` 和最近刷新错误。

缓存必须按以下维度隔离：

```text
new-api issuer + canvas client + external subject + capability + catalog version
```

不能让一个用户的模型可见性或价格缓存泄露给另一个用户。提交任务前必须重新由 new-api 校验 offering、用户权限、配置版本和报价。

## 8. 实施阶段

### M0：合同冻结

- 根据本文件冻结目录字段、状态枚举、时间单位、价格单位、缓存语义和错误码。
- 根据真实生图 API 文档补齐 `inputSchema`、结果类型和异步状态映射。
- 不修改统一模式的 503 拒绝。

### M1：new-api 目录和健康服务

- 实现 catalog 查询、单项查询、目录版本和 client/用户过滤。
- 实现健康快照和探测调度；先覆盖配置检查和轻量探测。
- 增加目录/健康缓存、冷却、锁、限流和审计。
- 增加 SQLite/MySQL/PostgreSQL 迁移与升级测试。

### M2：影策目录代理

- 新增影策后端 catalog client 和业务接口。
- 增加用户隔离、缓存、ETag/version、手动刷新和过期状态。
- 前端模型卡片接入真实目录，展示状态和自动刷新倒计时。

### M3：生图协议接入

- 根据真实 API 文档判断“配置即可”还是“new-api 需要协议代码”。
- 在 new-api 先用原生测试用户验证创建、查询、成功结果、失败退款和健康探测。
- 影策仅实现 image offering 的参数映射、资源引用和任务展示。

### M4：单模型端到端灰度

- 只开放一个真实生图 offering。
- 完成登录、目录发现、状态刷新、报价、授权、提交、轮询、资源回写和账单对账。
- 其他普通任务和未接通能力继续拒绝。

### M5：扩展与上线门槛

- 扩展到其他图片模型和能力。
- 完成上游超时、进程重启、Redis、不同资金来源、重复提交和不确定状态演练。
- 通过灰度和对账后，再解除相应能力的 503。

## 9. 测试与验收矩阵

### 9.1 目录与刷新

- new-api 新增模型后，影策重新打开页面能发现新 offering。
- 自动刷新在 TTL 后发现新 offering，旧响应不能覆盖新目录。
- 手动刷新受冷却和并发锁保护，不会打爆上游。
- offering 被禁用、删除或权限变化后，影策显示正确状态，旧缓存不能提交新任务。
- 同名模型但不同分组/价格/渠道生成不同 offering，不互相覆盖。
- 用户 A 不会看到用户 B 或其他 client 无权访问的 offering。

### 9.2 健康状态

- 探测成功、连续失败、恢复、超时、未知和管理员禁用状态转换正确。
- 7 天可用性样本不足时不显示虚假百分比。
- `endpointPingMs` 与完整生成 `latencyMs` 不混淆。
- 异步生图区分创建成功与最终生成成功。
- 探测不产生普通用户账单，不泄露请求体或密钥。

### 9.3 生图任务

- 仅通过 offeringId 提交，客户端不能指定渠道密钥或任意上游 URL。
- 成功生成只形成一次 new-api 原生账单。
- 余额不足、参数错误和模型关闭不进入上游。
- 提交断连、进程重启、轮询重复和结算超时不会重复创建。
- 结果 URL 经 new-api 归一化后由影策安全保存/下载；不把供应商敏感 URL 写入日志。
- 失败退款、不确定状态和人工对账都有明确状态。

### 9.4 浏览器验收

- 模型页首屏显示加载、空态、过期、不可用和刷新失败状态。
- 自动刷新倒计时准确，手动刷新有进行中和失败反馈。
- 新模型在缓存窗口后出现，无需重新构建前端。
- 明暗主题、键盘焦点、屏幕阅读器标签和 reduced motion 可用。

## 10. 不做的事情

- 不从影策直连 new-api 数据库、Redis 或普通管理 API。
- 不把 new-api 的全部内部渠道原样暴露给影策。
- 不在影策硬编码供应商 API Key、Base URL、模型私有字段或健康探测协议。
- 不把目录缓存当作最终授权或最终价格。
- 不用无限额度 Token 代替受限委托。
- 不因为目录接口完成就解除所有生成入口的 503。
- 不在没有真实生图 API 文档前臆测请求字段或结果结构。
