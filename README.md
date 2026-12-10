<p align="center">
  <img src="web/public/logo.svg" width="88" alt="影策 logo">
</p>

<h1 align="center">Aladdin</h1>

<p align="center">影策二开版，让一个故事从文字走向银幕</p>

<p align="center">
  <a href="https://github.com/nanfangxiaozhenli/Aladdin">Aladdin GitHub</a> ·
  <a href="https://github.com/ddcat-ai/open-ai-canvas">上游影策</a> ·
  <a href="https://aladdinapi.top/">Aladdin 个人中转站</a> ·
  <a href="docs/content/docs/overview/features.mdx">功能</a> ·
  <a href="docs/content/docs/overview/quick-start.mdx">文档</a> ·
  <a href="SECURITY.md">安全策略</a>
</p>

Aladdin 是基于 [影策 open-ai-canvas](https://github.com/ddcat-ai/open-ai-canvas) 的二次开发版本，面向 AI 影视与短剧创作。它保留影策的自由画布、项目、素材、任务和插件体系，并将更适合当前创作流程的导演台、剪辑工作台和个人中转站接入到同一个产品中。

> 项目仍在快速开发，数据结构和外部接口可能调整。默认适合个人、本地或可信环境部署；未经安全配置，不要直接作为公网多人服务使用。

## Aladdin 二开内容

### 3D 导演台

画布中的导演台工作流改为集成 [DirectorDesk](https://github.com/mangfufu/director-desk) 的 Web 核心，并由 Aladdin 宿主负责账号、画布、工程保存和资源同步。当前入口支持场景与资产搭建、人物动作与走位、摄影机、灯光、时间轴、镜头预览、提示词和参考视频导出。

DirectorDesk 的迁入版本、文件清单和本地适配范围记录在 [`UPSTREAM.json`](web/src/lib/canvas/director/core/UPSTREAM.json) 与 [`THIRD_PARTY.md`](web/src/lib/canvas/director/core/THIRD_PARTY.md)，MIT 许可副本保存在 [`web/src/lib/canvas/director/core/LICENSE`](web/src/lib/canvas/director/core/LICENSE)。

### EasyCut 剪辑工作台

原剪辑功能替换为 [EasyCut（剪易）](https://github.com/chengxs1994/EasyCut) 的浏览器剪辑核心。Aladdin 增加了项目素材和个人资产导入、视频/音频/图片筛选、账号作用域草稿、项目隔离、时间线编辑、文本与覆盖轨道、特效与转场以及本地预览和导出。独立剪辑入口为 `/editor`，项目剪辑仍从项目详情进入。

EasyCut 的来源、修改范围和第三方依赖记录在 [`web/src/components/editor/easycut/licenses/NOTICE.md`](web/src/components/editor/easycut/licenses/NOTICE.md)。对应代码遵循 EasyCut 的[剪易源码可见及在线服务限制许可证 1.1](web/src/components/editor/easycut/licenses/EASYCUT-LICENSE.txt)，许可证文件和修改说明随仓库保留。

### 统一账号、余额和模型中转

Aladdin 可以将 [Aladdin 个人中转站](https://aladdinapi.top/) 作为统一身份和钱包服务。启用 `CANVAS_AUTH_PROVIDER=newapi` 后，用户在个人中转站完成登录，Aladdin 后端通过一次性授权码交换外部身份并签发自己的会话，两个站点不共享浏览器 Cookie。

在统一账号模式下，个人中转站是余额、充值、签到和模型计费的权威来源。Aladdin 通过服务端接口读取用户余额，按授权目录动态获取可用模型，并通过服务端中转调用当前已开放的模型协议。影策本地积分写入和本地模型扣费入口会关闭，避免一次请求产生两套账单。模型是否展示和可调用，以个人中转站返回的目录、健康状态和协议能力为准。

统一账号模式需要在后端环境配置服务端凭据。密钥只能放在后端环境或密钥管理器，不得写入浏览器、URL、画布数据或任务正文。

```dotenv
CANVAS_AUTH_PROVIDER=newapi
CANVAS_NEWAPI_BASE_URL=https://aladdinapi.top
CANVAS_NEWAPI_ISSUER=https://aladdinapi.top
CANVAS_NEWAPI_CLIENT_ID=canvas-server
CANVAS_NEWAPI_CLIENT_SECRET=<仅保存于服务端的客户端密钥>
CANVAS_NEWAPI_REDIRECT_URI=https://<影策部署域名>/api/auth/newapi/callback
CANVAS_NEWAPI_RELAY_MAX_QUOTA=<服务端委托额度上限>
```

个人中转站需要为 Aladdin 配置对应的服务端集成接口和回调地址。未启用统一账号时，项目仍可按原有本地账号、渠道和积分配置运行。

## 核心能力

- **自由画布**：节点、连线、框选、缩放、小地图、撤销重做、导入导出和只读分享。
- **影视创作工作流**：剧本、角色、场景、风格板、参考素材、结构化分镜和 Aladdin 导演台。
- **多媒体生成**：文本、图片、视频、音频任务，支持参考图、首尾帧、运镜、续写、局部修改和批量生成。
- **任务与素材管理**：异步队列、进度与日志、取消/重试、素材库、资源引用校验和登录后的跨设备同步。
- **时间线剪辑**：基于 EasyCut 的本地浏览器编辑器，支持片段编排、拆分、修剪、文字、音频、贴纸、特效、转场和导出。
- **云端 Agent**：支持持久化对话、画布摘要和流式事件回放；当前为只读阶段，真实环境能力以文档和验收清单为准。
- **Agent 技能生态**：内置技能覆盖生产流程；社区技能库 [judian-skills](https://github.com/itsWyatt-K/judian-skills) 补充生成前方法论（短剧节奏校准、提示词组装与质检、图/视频反推、UGC 与广告链路、MiniMax H3 官方规范、FLUX.2 资产图与视觉决策转换层，共 72 个，MIT/Apache-2.0/CC-BY-4.0 许可蒸馏并逐卡署名）。安装：技能页 → 安装技能 → GitHub 标签 → 仓库地址填 `https://github.com/itsWyatt-K/judian-skills`，子目录填 `skills/drama/onlyshot-redfruit-7beats` 这类技能路径。
- **管理与渠道**：系统渠道、逻辑模型、用量/积分、功能开关、对象存储、响应拦截和管理后台。

完整功能以[功能清单](docs/content/docs/overview/features.mdx)为准。

## 快速开始

### 环境要求

- [Bun](https://bun.sh/)：前端和文档站
- [Go 1.25](https://go.dev/)：后端
- Docker Compose：仅在使用容器开发或部署时需要

### 宿主机启动

```bash
git clone https://github.com/nanfangxiaozhenli/Aladdin.git
cd Aladdin

# 使用 Git 忽略的目录保存本地开发数据和缓存
mkdir -p .local/project-workbench-debug .local/cache/go-build .local/cache/go-mod

# 终端一：后端
cd backend
CANVAS_BACKEND_ADDR=127.0.0.1:8080 \
CANVAS_BACKEND_DATA_DIR=../.local/project-workbench-debug \
GOCACHE=../.local/cache/go-build \
GOMODCACHE=../.local/cache/go-mod \
go run ./cmd/server

# 终端二：前端
cd ../web
bun install --frozen-lockfile
bun run dev
```

打开 <http://localhost:3000>。首次使用时注册管理员账号，并在设置中配置模型渠道。前端默认将 `/api` 代理到 `http://127.0.0.1:8080`；如需修改代理目标，可设置 `VITE_API_PROXY_TARGET`。

Windows PowerShell 用户可在仓库根目录执行：

```powershell
.\scripts\start-local.ps1
```

### Docker 开发与本地构建

源码热更新：

```bash
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) \
  docker compose -f docker-compose.dev.yml up --build
```

本地构建并运行 release 镜像：

```bash
docker compose -f docker-compose.local.yml up -d --build
```

默认前端端口为 `3000`、后端端口为 `8080`；端口冲突时可通过 `CANVAS_WEB_HOST_PORT` 和 `CANVAS_BACKEND_HOST_PORT` 覆盖。

更多本地开发说明（包括时间线字幕转写）见[本地开发文档](docs/content/docs/backend/local-development.mdx)。

## 架构概览

```text
浏览器（web/）
  ├─ React 工作区、画布、任务中心和素材库
  ├─ Zustand / localForage 本地状态与降级缓存
  └─ 登录态 API、资源请求和 SSE
          │
          ▼
后端（backend/）
  ├─ Gin handler -> service -> repository/model
  ├─ SQLite（本地）或 PostgreSQL + Redis（部署）
  ├─ 异步任务 worker、权限、资源存储和模型中转
  └─ provider / outbound -> 外部模型渠道
```

前端业务 API 统一经 `web/src/services/api/request.ts` 调用。生产环境由 Nginx 托管前端并代理后端，公网只需暴露 web 入口；SSE 仅在明确的流式路径关闭代理缓冲。

## 服务器部署

### 源码构建（推荐）

适用于 Linux 云服务器。脚本会安装 Docker、拉取源码、生成受保护的 `.env`，并启动 PostgreSQL、Redis、后端和网页：

```bash
curl -fsSL https://raw.githubusercontent.com/nanfangxiaozhenli/Aladdin/cut/scripts/install-server.sh | \
  sudo env REPOSITORY_URL=https://github.com/nanfangxiaozhenli/Aladdin.git \
  REPOSITORY_REF=cut INSTALL_DIR=/opt/aladdin bash
```

默认访问 `http://服务器IP:3000`。上面的命令使用 Aladdin 的 `cut` 分支和 `/opt/aladdin` 目录。更新或排查：

```bash
cd /opt/aladdin
sudo docker compose --env-file .env \
  -f docker-compose.deploy.yml -f docker-compose.build.yml ps
sudo docker compose --env-file .env \
  -f docker-compose.deploy.yml -f docker-compose.build.yml logs -f --tail=200
```

### 使用 GHCR 镜像

不需要源码时，可使用镜像部署脚本：

```bash
curl -fsSL https://raw.githubusercontent.com/nanfangxiaozhenli/Aladdin/cut/scripts/install-server-image.sh | \
  sudo env REPOSITORY_REF=cut INSTALL_DIR=/opt/aladdin \
  COMPOSE_URL=https://raw.githubusercontent.com/nanfangxiaozhenli/Aladdin/cut/docker-compose.deploy.yml \
  UPDATER_INSTALL_URL=https://raw.githubusercontent.com/nanfangxiaozhenli/Aladdin/cut/scripts/install-host-updater.sh bash
```

生产环境请在 `/opt/aladdin/.env` 中将 `CANVAS_IMAGE_TAG` 固定为具体 Release，不要使用 `latest`，并确保 `docker-compose.deploy.yml` 中引用的镜像已发布到可访问的 Registry。更新流程、数据库迁移、备份和回退说明见[系统更新文档](docs/content/docs/backend/system-update.mdx)。

## 安全边界

- 首次管理员注册应在受控网络完成，公网部署保持 `CANVAS_REGISTRATION_ENABLED=false`。
- 设置准确的 `CANVAS_CORS_ORIGINS`，不要在公网使用 `*`；使用 HTTPS 并正确转发代理头。
- 后端默认拒绝本机、私网和链路本地模型地址。开发时只通过 `CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS` 精确放行可信主机，不要使用全量放行开关。
- 用户 API Key 不应出现在 URL、日志、错误上报或服务端长期明文存储中；只在可信部署和 HTTPS 链路中使用真实密钥。
- 后端 `8080` 应留在 Compose 网络内，不要直接暴露到公网；限制 `.env`、数据库、上传目录、备份和 `.settings-key` 的权限。
- 媒体资源可使用后端数据目录、阿里云 OSS 或腾讯云 COS；删除素材前会检查业务引用。

安全问题请按 [`SECURITY.md`](SECURITY.md) 报告，不要在公开 Issue 中粘贴密钥、Cookie、数据库或生产日志。

## 文档与验证

### 文档导航

- [快速开始](docs/content/docs/overview/quick-start.mdx)
- [功能清单](docs/content/docs/overview/features.mdx)
- [代码功能地图](docs/content/docs/backend/code-map.mdx)
- [本地开发](docs/content/docs/backend/local-development.mdx)
- [数据库结构](docs/content/docs/backend/backend-database.mdx)
- [画布操作手册](docs/content/docs/canvas/canvas-node-manual.mdx)
- [插件系统](docs/content/docs/plugins/plugin-system.mdx)
- [待办与待测试](docs/content/docs/progress/todo.mdx) · [待测试清单](docs/content/docs/progress/pending-test.mdx)
- [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [上游声明](NOTICE)

### 验证命令

按改动范围运行最小验证：

```bash
# 前端
cd web && bun run lint && bun run build

# 后端
cd backend && go test ./...

# 文档站
cd docs && bun run types:check
```

## 交流与反馈

Issue 反馈、技术讨论和产品升级建议可以在微信交流群中沟通；群内也会不定期组织 AI 学习与培训交流会。

<p align="center">
  <img src="assets/wx.jpg" alt="影策 微信交流群" width="100%">
</p>

## 来源、许可证和致谢

Aladdin 是多个项目的组合式二次开发，各部分继续遵循对应来源项目的许可和署名要求。根目录 [`LICENSE`](LICENSE) 的 MIT 许可适用于本仓库及影策上游所覆盖的代码，不能替代下列组件各自的许可证。

| 来源项目 | 在 Aladdin 中的使用 | 许可和声明 |
| --- | --- | --- |
| [ddcat-ai/open-ai-canvas](https://github.com/ddcat-ai/open-ai-canvas) | 基础工作台、后端、画布、项目、任务、资源和插件体系 | MIT；保留上游版权和 [`NOTICE`](NOTICE) |
| [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas) | 影策早期画布基础 | MIT；沿用影策上游的来源和署名说明 |
| [mangfufu/director-desk](https://github.com/mangfufu/director-desk) | 3D 导演台 Web 核心和相关交互 | MIT；保留 [`web/src/lib/canvas/director/core/LICENSE`](web/src/lib/canvas/director/core/LICENSE)、[`UPSTREAM.json`](web/src/lib/canvas/director/core/UPSTREAM.json) 和第三方声明 |
| [chengxs1994/EasyCut](https://github.com/chengxs1994/EasyCut) | 剪辑核心、模板、时间线操作和浏览器导出适配 | 遵循 EasyCut 自定义源码可见及在线服务限制许可证 1.1；保留 [`EASYCUT-LICENSE.txt`](web/src/components/editor/easycut/licenses/EASYCUT-LICENSE.txt) 和 [`NOTICE.md`](web/src/components/editor/easycut/licenses/NOTICE.md) |

感谢上述项目的作者和贡献者。EasyCut 许可证明确限制未经书面授权的面向第三方收费在线编辑器、SaaS、托管站点或 API，使用或部署包含 EasyCut 修改代码的版本时必须先阅读并遵守该许可证。DirectorDesk 的内置动作资源、Mediabunny 和其他第三方依赖另遵循各自声明，详见对应目录中的许可文件。

---

## 赞助商

感谢以下赞助商对影策项目的支持：

| LOGO | 类型 | 赞助商名称 | 说明 | 网站 |
| --- | --- | --- | --- | --- |
| <img src="assets/artdance.png" alt="ArtDance" width="160"> | 商业 | ArtDance | 本项目 Seedance 模型的天使投资人。 | [artbox.top](https://artbox.top) |
| <img src="assets/soonstudio.jpg" alt="soonstudio" width="160"> | 商业 | soonstudio | API 一站式网站，自研系统，非 New API；支持手机、短信接码，覆盖国内外几乎所有模型 API 接口，并发高、稳定性强。源于开源，步入 AI 领域，感谢开源。 | [soonstudio.ai](https://soonstudio.ai/) |
| <img src="assets/sponsor1.svg" alt="快乐机艺术小组" width="160"> | 团队 | 快乐机艺术小组 | 一支跨学科的艺术创作团队，持续探索数字与艺术的全新表达形式。 | 暂无 |
| <img src="assets/metaso.png" alt="秘塔" width="160"> | 企业 | 秘塔 | 提供 MiniMax H3 视频生成 API，支持原生 2K、音画同步和 OpenAI 兼容协议。 | [metaso.cn](https://metaso.cn/minimax-h3/?s=dd) |
| <img src="assets/fruivision.png" alt="浮瑞万相AI" width="160"> | 企业 | 浮瑞万相AI | 一家专注于AI视听的AI Native公司 | 暂无 |
| <img src="assets/xmzm.png" alt="喜马抓马" width="160"> | 团队 | 喜马抓马 | 中国AI视听先锋厂牌/AI 视听全链路综合服务平台 | [himadrama.com](https://himadrama.com) |
| <img src="assets/yuyutech.jpg" alt="羽宇科技" width="160"> | 企业 | 羽宇科技 | 一站式AI应用平台。提供模型算力入口、AI短剧视频制作（Studio）、企业数字员工（Agent）及内容出海（OPC）全栈解决方案。 | 暂无 |

## 贡献者与团队

感谢参与产品设计、开发、测试、内容和社区建设的成员。以下为紧凑展示，完整保留每位成员的头像、昵称、联系方式和个性签名：

<table>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-ddcat.jpg" alt="ddCat" width="56" align="left">
  <strong>ddCat<br><sub>项目发起者 · 微信：ddcat0829</sub></strong><br>
  <a href="mailto:ddcat666@126.com">ddcat666@126.com</a><br>
  <em>在计算机里头没有任何黑魔法，所有的东西只不过是我现在不知道而已，总有一天我会把所有的细节、所有的内部的东西全搞明白的。</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-sikongyue.png" alt="爱笑的毛毛虫" width="56" align="left">
  <strong>爱笑的毛毛虫<br><sub>用户名：sikongyue</sub></strong><br>
  <a href="mailto:315515767@qq.com">315515767@qq.com</a><br>
  <em>正在啃 main 分支，争取下次 merge 的时候变成蝴蝶</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-delve.jpg" alt="delve-s" width="56" align="left">
  <strong>delve-s</strong><br>
  <a href="mailto:3013141136@qq.com">3013141136@qq.com</a><br>
  <em>我亦无他，惟手熟尔</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-CyrusAuyeung.jpg" alt="CyrusAuyeung" width="56" align="left">
  <strong>CyrusAuyeung</strong><br>
  <a href="mailto:cyrusauyeungho@gmail.com">cyrusauyeungho@gmail.com</a><br>
  <em>HKUST(GZ) UG</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-nz.jpg" alt="奶大佬" width="56" align="left">
  <strong>奶大佬</strong><br>
  <a href="mailto:1304634970@qq.com">1304634970@qq.com</a><br>
  <em>人生就是要不断的探索</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-dyh.jpg" alt="dyh" width="56" align="left">
  <strong>dyh</strong><br>
  <a href="mailto:1613203335@qq.com">1613203335@qq.com</a><br>
  <em>无</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-kyori.jpg" alt="kyori" width="56" align="left">
  <strong>kyori</strong><br>
  <a href="mailto:1771634408@qq.com">1771634408@qq.com</a><br>
  <em>励志成为未来最好用的画布仓库的贡献者</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-bowen.jpg" alt="Bowen" width="56" align="left">
  <strong>Bowen</strong><br>
  <a href="mailto:admin@bowen.games">admin@bowen.games</a><br>
  <em>剑走偏峰，雷厉风行。</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-ken.jpg" alt="ken" width="56" align="left">
  <strong>ken</strong><br>
  <a href="mailto:2506802@qq.com">2506802@qq.com</a><br>
  <em>走自己的路</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-fish.png.jpg" alt="fish" width="56" align="left">
  <strong>fish</strong><br>
  <a href="mailto:cihai.sea@gmail.com">cihai.sea@gmail.com</a><br>
  <em>AI 界热于助人的拖油瓶</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-QAyong.jpg" alt="QAyong" width="56" align="left">
  <strong>QAyong<br><sub>ID：QAyong<br>B站：QAyong</sub></strong><br>
  <a href="mailto:2110491559@qq.com">2110491559@qq.com</a><br>
  <em>AI 短剧合规，资产确权</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-K37ix.jpg" alt="_K37ix." width="56" align="left">
  <strong>_K37ix.</strong><br>
  <a href="mailto:2773843782@qq.com">2773843782@qq.com</a><br>
  <em>Making things that think</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-rou.jpg" alt="Rou" width="56" align="left">
  <strong>Rou</strong><br>
  <a href="mailto:rou325089@163.com">rou325089@163.com</a><br>
  <em>上善若水</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-vv.jpg" alt="vv" width="56" align="left">
  <strong>vv<br><sub>dy/xhs：荣灵</sub></strong><br>
  <a href="mailto:2838033228@qq.com">2838033228@qq.com</a><br>
  <em>就是水水</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-dominic1556.jpg" alt="Dominic1556" width="56" align="left">
  <strong>Dominic1556</strong><br>
  <a href="mailto:184026530@qq.com">184026530@qq.com</a><br>
  <em>Done is better than perfect</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-yuxi.jpg" alt="宇熙" width="56" align="left">
  <strong>宇熙</strong><br>
  <a href="mailto:53121904@qq.com">53121904@qq.com</a><br>
  <em>年轻的时候不狂，老了拿什么回忆</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-yingzi.png" alt="影子" width="56" align="left">
  <strong>影子</strong><br>
  <a href="mailto:305818148@qq.com">305818148@qq.com</a><br>
  <em>年纪大佬才明白人要顺势而为。</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-ray.jpg" alt="Ray" width="56" align="left">
  <strong>Ray</strong><br>
  <a href="mailto:cnraylee@qq.com">cnraylee@qq.com</a><br>
  <em>AI时代的全栈落地工，欢迎找我聊需求</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-bjsg.jpg" alt="不见山谷" width="56" align="left">
  <strong>不见山谷<br><sub>VV：yu170718</sub></strong><br>
  <a href="mailto:1762202553@qq.com">1762202553@qq.com</a><br>
  <em>空山不见人，但闻人语响</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-yep.jpg" alt="yep" width="56" align="left">
  <strong>yep</strong><br>
  <a href="mailto:1239738103@qq.com">1239738103@qq.com</a><br>
  <em>思考，坚持</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-hamburger.jpg" alt="汉堡爸爸" width="56" align="left">
  <strong>汉堡爸爸<br><sub>VV：jxs62888</sub></strong><br>
  <a href="mailto:309151651@qq.com">309151651@qq.com</a><br>
  <em>没什么大不了</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-bensharp.jpg" alt="bensharp" width="56" align="left">
  <strong>bensharp<br><sub>VV：jiahezuiai</sub></strong><br>
  <a href="mailto:275008147@qq.com">275008147@qq.com</a><br>
  <em>在哪跌倒，就在哪睡一觉</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-daqzia.jpg" alt="daqzia" width="56" align="left">
  <strong>daqzia<br><sub>VV：wangzhiwei-8234</sub></strong><br>
  <a href="mailto:wzwzcb@gmail.com">wzwzcb@gmail.com</a><br>
  <em>NullPointerException</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-xingmeng.jpg" alt="醒梦" width="56" align="left">
  <strong>醒梦<br><sub>VV：love-is-heart-is</sub></strong><br>
  <a href="mailto:1948863412@qq.com">1948863412@qq.com</a><br>
  <em>Always believe that good things will happen</em>
  <br clear="left">
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="assets/user-morrow.jpg" alt="morrow" width="56" align="left">
  <strong>morrow<br><sub>VV：morrow0127</sub></strong><br>
  <a href="mailto:3201190041@qq.com">3201190041@qq.com</a><br>
  <em>最难不过坚持</em>
  <br clear="left">
</td>
<td width="50%" valign="top">
  <img src="assets/user-chunqiu.jpg" alt="春秋" width="56" align="left">
  <strong>春秋<br><sub>Agent记忆核心贡献者 · VV：A13068788886</sub></strong><br>
  <a href="mailto:558328@qq.com">558328@qq.com</a><br>
  <br clear="left">
</td>
</tr>
</table>
