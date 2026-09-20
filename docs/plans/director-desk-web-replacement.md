# 导演台 Web 替换：重构实施合同

状态：正在实施与验收。产品范围及验收依据是 [产品需求](../content/docs/overview/director-desk-web-prd.mdx)，执行进度维护在 [待办](../content/docs/progress/todo.mdx)。已落实的协议、容量与源码差异见 [Web 集成合同](../content/docs/overview/director-desk-web-integration.mdx)；最终验收尚未全部完成。

## 1. 总体决策

采用“提取 DirectorDesk Web 核心＋影策工作台壳＋影策服务适配”的方式，同源、按需加载。最终不嵌入外部站点，不用 iframe 维护第二个应用，不运行 Electron，也不把旧 `DirectorScene` 长期作为新引擎的中间格式。

优先迁入源模型、校验、场景、动画、机位、资源解析和输出算法。界面以源信息架构与操作语义为基准，重新接入影策生命周期、主题和产品组件。迁入 UI 模块必须有挂载/销毁边界；不能将源 `main.ts` 的模块顶层全局初始化直接导入 React 页面。

```text
画布入口 / 节点绑定
        ↓
React DirectorWorkbenchHost（账号、画布上下文、退出守卫、主题）
        ↓
DirectorSession（工程唯一编辑权威、校验、事务、历史、编辑版本）
        ├─ 场景投影 → DirectorDesk Engine → 布景/拍摄/导出
        ├─ 保存适配 → 本地草稿 / 影策画布 revision 同步
        ├─ 资源适配 → 影策资源服务 / 本地解码缓存
        └─ 输出适配 → 现有节点、引用、素材与生成流程
```

## 2. 现状证据与影响面

| 影策入口 | 当前职责 | 重构要求 |
| --- | --- | --- |
| `web/src/pages/canvas/project.tsx` | 导演台入口、节点面板与页面协调 | 改接新工程绑定，不在页面拼装源工程格式 |
| `web/src/pages/canvas/use-canvas-director.ts` | 创建镜头、保存 `directorScenes`、上传构图/白模视频并连线 | 替换为工程/戏段身份校验与输出事务，保留已有画布交互结果 |
| `web/src/components/canvas/director/` | 旧工作台、视口、时间轴、模板、新手引导、保存协调 | 被新版模块替换；节点摘要与提示入口按新模型改写 |
| `web/src/types/director.ts` | 旧对象/摄影机/灯光/镜头类型 | 新运行时不依赖；旧结构只作为不透明归档输入 |
| `web/src/stores/canvas/use-director-workbench-store.ts` | 旧 UI 模式与选中状态 | 清退旧模式，按用户与工程隔离新会话 UI 状态 |
| `web/src/stores/canvas/use-canvas-store.ts` | `CanvasProject.directorScenes` 与本地项目 | 新增工程合同，同步创建、复制、导入、恢复和重置路径 |
| `web/src/lib/canvas/director/` | 旧场景、关键帧、恢复、输出和提示词算法 | 被源语义替换；可复用的是已验证的保护原则，不保留双算逻辑 |
| `web/src/services/api/user-data.ts`、`user-data-sync.ts` | `/canvas-projects` 保存、revision 与冲突 | 工程纳入同一内容版本；不另建绕过冲突的自动保存通道 |
| `web/src/lib/canvas/canvas-content.ts` | 内容快照和 hash | 工程内容计入 hash；会话 UI 变化不应造成内容保存 |
| `backend/internal/canvas/user_data.go` | 画布同步业务 | 验证新结构、版本、资源归属、大小和写入约束 |
| `backend/internal/canvas/canvas_asset_guard.go` 及引用解析调用链 | 画布素材引用约束 | 遍历工程、戏段、接拍快照、输出和历史资源，不只检查节点/剪辑时间线 |
| `backend/internal/canvas/canvas_history.go` | 画布历史与恢复 | 新工程完整恢复、旧档案保护、历史资源引用保护 |
| `backend/internal/canvas/canvas_share.go` | 分享投影，当前明确清空 `directorScenes` | 新工程同样默认不公开；仅投影已发布输出及必要摘要 |
| `web/test/director-*.test.ts`、`web/scripts/director-p0-chrome-e2e.mjs` | 旧语义回归与浏览器脚本 | 按行为迁移；旧内部字段断言不能直接作为新引擎正确性依据 |

配套阅读 `web/src/services/file-storage.ts`、`image-storage.ts`、`project-asset-sync.ts`、`canvas-sync-drafts.ts`、`web/src/pages/canvas/use-canvas-project-lifecycle.ts` 及资源删除服务。所有资源引用收集点须通过调用方搜索确认，不假设改一个 guard 就覆盖物理清理。

## 3. 源模块迁入策略

源证据基线见 PRD。迁入时维护文件清单、上游提交、许可和本地修改记录；不运行源 npm 安装或将其锁文件带进影策。

| 源模块 | 策略 | 必须处理的问题 |
| --- | --- | --- |
| `model.ts`、`timeline.ts`、`clip-editing.ts`、`scenes/` | 提取 Web 核心 | 保留 assert 和场景投影语义，区分持久内容与编辑视图 |
| `assets/`、`animation/`、`building/`、`cinematography/`、`lighting/`、`visuals/`、`spatial/` | 按能力迁入 | 懒加载重资源；源中依赖 browser/storage 的模块不能当纯函数 |
| `engine.ts` | 迁入引擎并注入宿主 | renderer 生命周期、resize、监听器、上下文丢失、输出采样与销毁 |
| `resources/`、`media/` | 保留解析/运行语义，重做资源入口 | 从影策稳定引用解析字节，运行期 Blob URL 不进持久文档 |
| `editor/`、`scenes/scene-workspace.ts` | 复用事务规则，单一 session 管理 | 与 React 和画布 store 不形成多份可写工程 |
| `ui/` | 按功能重装配 | 作用域选择器、浮层/菜单挂载点、事件解绑、主题 token、去桌面菜单 |
| `export.ts`、`exporting/` | 保留逐帧输出，替换交付方式 | 探测编码器；仅 browser download / file picker / 影策上传 |
| `production/` | 迁入制作语义与包生成 | 输出 MIME/扩展名一致，不能照抄固定 `.mp4` 文件名处理 WebM |
| `storage.ts`、`animation/user-motion-store.ts` | 替换存储适配 | 用户 scope、画布/工程 key、配额失败、退出恢复与数据清理 |
| `automation/` | 本期不装配工具服务 | 后续可研究纯查询/编辑契约，但不引入 desktop 类型和 MCP |
| `main.ts`、`desktop/`、桌面 UI/updates、桌面 scripts | 不迁入入口 | 从依赖图移除，不能只靠 `if (!bridge)` 让桌面路径不执行 |

拟议文件归属：

- `web/src/components/canvas/director/`：新版 host、视口容器、检查器、时间轴、工程/戏段面板及节点摘要。
- `web/src/lib/canvas/director/core/`：源工程模型、校验及可独立测试算法；保留清晰上游来源。
- `web/src/lib/canvas/director/runtime/`：Three.js 引擎、动画、资源运行缓存和预演采样。
- `web/src/stores/canvas/`：会话/UI状态；工程的已提交持久版本仍在画布 store。
- `web/src/services/director/`：资源物化、文件进出、草稿、导出、回写副作用。只新增承担真实协议边界的服务，不增加纯透传 helper。
- `web/src/services/api/`：若现有业务 API 需要扩展，在对应模块导出类型并通过 `http` 请求。
- 后端沿 `handler → service 别名 → app/域 → repository/model` 更新，不将数据库访问塞进 handler。

源全局 `#app`、`document.querySelector`、`document.body` 菜单、全局 CSS 和 `window` 快捷键均需审计。允许保留适合复用的 imperative 控件，但其 root、订阅和释放必须归 host；不得并行维护第二个应用 router、body 状态或持久化 store。

## 4. 新数据合同

### 4.1 区分运行格式、云端格式和便携格式

运行时保留源 `SceneDocument v3` 和 `Project` 投影的语义；云端采用影策自己的封套并将二进制外置；便携导出恢复为源认可的 `.director`。云端格式不得冒称原生 v3，也不得把工程内所有 `data` 字段用递归替换方式随意改成 URL。

拟议画布字段：

| 字段 | 责任 |
| --- | --- |
| `directorDocuments[]` | 新工程列表，稳定 ID、名称、封套版本、内容版本、戏段和资源清单 |
| `directorBindings[]` | `nodeId → documentId + sceneId`，本画布内唯一；不混用业务项目 ID |
| `directorLegacyArchives[]` | 旧场景原始数据及旧绑定摘要，只读保留；不加载旧渲染器 |

封套拟定 `format: "yingce-director"`、`schemaVersion: 1`；内部记录 `sourceFormat: "director-desk"`、`sourceVersion: 3`、`documentId`、`editRevision`。场景编排保留源字段语义，以下资源按类型序列化：模型 package、媒体 data、参考图 data 以及接拍快照内的参考资源外置为受管资源引用；制作备注和普通文本不可被误判为文件。

资源项至少描述逻辑资源 ID、类型、影策资源定位、内容 hash、文件名、MIME、字节数和许可来源。源模型 `model-<hash>` 身份与服务器资源 ID 分开，不把二者互相替代。源模型 ID 基于源 package 内容；上传/下载后物化内容须保持该身份校验通过。

需要三条显式转换边界：

1. `importPortable`：解析 v3 文件；源已支持的 DirectorDesk v1/v2 先经原有文件边界升级到 v3。校验、提取并上传资源，构成影策封套；失败不切换当前工程。
2. `hydrateRuntime`：按需读取且校验资源，组成源运行投影；运行缓存私有且可释放。
3. `exportPortable`：冻结文档版本、物化所有戏段及接拍快照依赖，验证源 schema，再输出自包含 v3 文件。

M0 须先做“包含模型、视频材质、参考图和接拍快照”的往返样本，以证明源严格校验可以满足。不能先将所有大包塞进画布 JSON，再把外置资源推迟成优化。

### 4.2 权威、事务与版本

- 会话是当前编辑工程唯一写入者。渲染器仅采样，React 订阅状态，画布 store 接收完成事务的持久快照。
- `editRevision` 用于编辑、导出和异步响应过期判断；服务端画布 `revision` 用于远端并发保护，两者不可互代。
- 工程 ID、戏段 ID、实体 ID 与视图状态分开。戏段复制保留源跨戏段实体身份语义，唯一定位使用工程/戏段/实体三元组。
- 当前戏段、播放头、缩放、选中、面板尺寸进入会话偏好；仅浏览/切视图不递增内容版本。便携导出可带最近活动戏段，但不能因此触发整画布保存。
- 模型上传、视频解码和导出返回前核验完整 session token；不能仅用“当前节点 ID 相同”判断请求仍有效。
- 同一工程的保存串行排队，旧请求成功只确认自身版本；写入后仍有新修改则保持待保存状态。
- 画布复制/导入/恢复须重建工程和绑定 ID，保留内部引用图，引用的不可变资源可复用但必须重新验证权限。

### 4.3 持久化与 API

第一版使用已有 `GET/PUT /api/canvas-projects/:id` 承载工程结构，保存沿 `user-data.ts → user-data-sync.ts` 的版本与冲突路径。不计划新增独立 `/director/save` 接口或导演台专用账号/数据库。

这是现有画布 payload 合同扩展，仍需后端校验和文档同步；不是“JSON 能存就无需后端改动”。服务端须识别已升级画布，拒绝旧客户端缺失新版工程字段的覆盖写入，返回明确机器原因和重新加载提示。不能只靠前端缓存 key 防旧客户端覆盖。

资源上传沿现有 image/file storage 服务，资源引用校验、获取凭证、历史保留和物理删除沿现有域服务。若 M0 证明现有存储不能表达模型 package 或动作源，先补资源类型合同及专题文档，不能复用错误 MIME 欺骗上传检查。

本次文档不改变数据库表。实施时若引入表/字段必须同步 `backend-database.mdx`；新增错误原因/API字段同步 `http-api.mdx`；功能实现后更新 `features.mdx`、`code-map.mdx` 并将待用户验收项写入 `pending-test.mdx`。

## 5. 输出事务和资源删除

回写拟议流程：验证目标 → 冻结版本/范围/机位 → 生成输出 → 上传资源 → 再次验证上下文 → 原子更新节点、连线、引用及输出记录 → 提交画布保存 → 报告真实保存状态。回写命令使用稳定操作 ID，同一操作重试不重复创建节点。

不要在上传开始前把节点状态改为输出成功。编辑版本变化时禁止旧预演覆盖新编排；允许保留已导出的本地文件。批量每个戏段一个独立结果，成功项不因其他项失败回滚。

工程资源引用收集必须覆盖当前工程所有戏段、接拍来源冻结状态、已保存输出及历史快照。运行期撤销栈和未保存草稿使用的资源不得被本页主动释放或删除；服务器不能仅凭本页内存决定立即物理删除，新上传未提交资源遵循延迟清理保护。M0 明确草稿/上传保护窗口与清理策略。

资源删除界面说明“从工程移除引用”和“删除账号素材”的差异。存在任何业务引用则阻止物理删除并返回来源；物理删除失败保留记录。

## 6. 替换与退出顺序

本期不开发旧格式兼容编辑层或自动三维转换器。旧原始数据备份、既有媒体继续可见和新建新版工程是必要的数据保护，不等同于维持旧产品。

1. M0 盘点当前持久数据、项目复制/恢复路径及所有旧字段读写，冻结旧数据归档格式。
2. 新版入口接通前完成资源、保存及恢复闭环，旧业务入口保持现状。
3. 测试构建可隔离验收新入口；不能让同一工程同时被新旧编辑器写入。
4. 正式切换时用带 revision 的原子写入归档旧场景及绑定，保存前可下载原始 JSON；归档失败不修改原绑定。
5. 用户主动为旧节点新建新版工程，勾选复用参考素材/提示词；新工程保存后更新绑定。
6. 清退旧视口、时间轴、模式、模板、引导及旧工程写入路径。旧节点摘要改为通用档案提示，历史恢复不重新激活旧运行时。
7. 搜索残留旧字段、CSS、路由、诊断页、测试脚本和依赖；只删除确认无其他消费者的内容。旧深度/法线/pose 渲染模式不作为新版必交功能，已生成媒体照常保留。

保留上线前数据快照和完整新版资源。发生新版故障时可关闭编辑入口并保留读取/下载，修复后恢复；不得将新版数据降格写回旧模型。回滚应用版本前必须确认旧应用不能覆盖新版 payload，不能仅回滚前端静态文件。

## 7. 分阶段交付

| 阶段 | 工作包 | 进入条件 | 退出条件 |
| --- | --- | --- | --- |
| M0 合同冻结 | 数据/调用链盘点、纯 Web 依赖清单、资源往返样本、上限/性能设备/浏览器矩阵、许可清单 | 本文与 PRD | 资源格式和持久化方案可行；未知参数有具体决定和证据 |
| M1 Web 引擎与壳 | host、session、模板、双视图、对象、摄影机、销毁与菜单 | M0 | 核心模板可编辑，影策壳不受全局 CSS/事件污染；无桌面依赖 |
| M2 编排能力 | 动作/路径、曲线、多机位/切镜、多戏段/接拍、录制、结构工具 | M1 | A03–A07、A20 中编排部分通过，单一事务与时间采样成立 |
| M3 影策闭环 | 稳定资源引用、草稿、远端保存、文件导入导出、视频及回写 | M1、M0资源原型 | A01、A12–A18 核心通过，P0 基础版本可内部验收 |
| M4 完整 Web 能力 | 模型/动作库、灯光/材质/特效、制作包、资源修复与性能 | M2、M3 | D01–D16 全覆盖，所有 P1 通过；不能仅以模板可打开替代编辑验收 |
| M5 正式替换 | 旧数据归档与入口清退、历史/分享、安全回归、许可交付 | M4 | A01–A21 全部记录通过或明确不适用理由，产品确认后完成替换 |

每个阶段以可独立评审的改动交付，迁入模块保留来源清单和本地变化记录。P2 不插入 M0–M5 必经链路。当前执行授权覆盖全部阶段，阶段实现与验收证据分别记录，不以 P0 完成替代最终交付。

## 8. 验证策略与用例迁移

实现阶段按改动风险选最小充分验证，遵循仓库不默认全量运行检查的约定。涉及引擎移植、保存或资源权限的阶段属于需要验证的高风险改动。

| 层次 | 建议复用的源测试证据 | 影策补充 |
| --- | --- | --- |
| 场景/事务 | `tests/scene-workspace.test.ts`、`continuity-origin.test.ts`、`timeline-drag.test.ts` | 取消/失焦/卸载只提交一次，React 重挂载和跨项目隔离 |
| 运镜/动作 | `continuous-camera-motion.test.ts`、`camera-aim-response.test.ts`、`humanoid-retarget.test.ts` | 源/目标同时间点人物与机位参数对照，输出帧视觉抽查 |
| 资源 | `project-resources.test.ts`、`package-validation.test.ts`、`resource-recovery.test.ts`、`user-motion.test.ts` | 云端封套往返、权限、账号切换、接拍/历史引用与删除 |
| 导出 | `video-batch.test.ts`、`production-data.test.ts`、`project-save.test.ts` | 真实浏览器编码/取消、WebM MIME、批量重试、去重回写 |
| 保存 | `recovery-autosave.test.ts` 与影策现有保存测试 | revision 冲突、旧客户端拒写、部分上传失败、本地配额耗尽 |

源 Node 测试不能假定原样适用于 Bun；先迁移纯算法用例，再补宿主集成用例。不要迁入 Electron/MCP/更新测试。旧 `director-*.test.ts` 中保留业务不变量，替换依赖旧实现细节的断言。

前端专项命令按实际新测试路径使用 `bun test`；构建使用 `cd web && bun run build`。后端仅运行受影响域测试，涉及引用/保存时补真实 API 冒烟；全量 `go test ./...` 留到需要全局回归时。浏览器 E2E 先检查端口、现有进程、配置及独立数据目录，用户明确要求预览/联调后才启动服务。

对照样本至少包含空白、光影舞台、悬疑长廊、夜街追逐、流光空间、外部骨架模型和三戏段接拍。固定上游提交、相同输入和采样时刻，比较实体数量、机位、帧数及关键图像；截图容差需排除抗锯齿等浏览器差异，不用“肉眼差不多”替代时间/空间数值验证。

## 9. 依赖与许可

影策继续用 Bun，保留 `web/bun.lock`。尽量复用当前 Three.js 版本，只为真实 Web 依赖添加声明；视频编码引入 `mediabunny` 前核对版本和许可。不得带入源 `package-lock.json`、Electron、electron-builder、electron-updater 或桌面 MCP SDK。

DirectorDesk 自有代码为 MIT，保留版权和许可证副本，并在仓库第三方声明及产品关于/帮助中给出来源。内置人形动作另有 `src/animation/library/NOTICE.txt`，记载 Quaternius Universal Animation Library 的 CC0 来源，随迁入资源保留。外部模型及用户导入素材保持其许可元数据；MIT 不代表所有外部素材都可重新分发。

## 10. 实施核验差异

- 实际已有资源服务的 `file` 类型可承载 JSON 模型 package，无需新增资源表或伪造 MIME。
- 当前完整画布结构限额为 4 MiB，导演封套不能绕过；未引用 ready 资源沿既有 24 小时保护窗口。
- 引擎和 UI 采用可释放的 `mountDirectorDesk` 与 ShadowRoot DOM 适配；源 `main.ts` 不进入引用图，场景编辑算法迁至 `editor/operations`。
- `docs/` 当前没有可执行文档站依赖配置，文档使用静态检查；不运行不存在的构建命令或记录为通过。
- 新增 mediabunny 1.55.7 的许可为 MPL-2.0；导演台自有代码 MIT 与内置动作 CC0 分别保留声明。
- 旧视口、时间轴、store 和内部格式测试已退场；替代证据为源语义测试、封套/草稿测试、后端保存/权限测试和真实 Chrome 宿主验收。性能与尚未覆盖的 A 项继续记录在待办，不降低原标准。
