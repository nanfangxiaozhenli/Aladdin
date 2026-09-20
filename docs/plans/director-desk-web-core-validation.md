# 导演台 Web 核心验证记录

本记录只覆盖纯 Web 核心与 DEV 实验室。画布持久化、账号资源授权、输出回写、旧档案及分享由宿主/服务端验收记录覆盖；不能用本页结果替代 A01–A21 全部验收。

## 来源与依赖边界

- 基线：DirectorDesk 0.4.8，提交 `eee9234ae38ffc61a7d4576298a0f23739474597`。原项目只读，MIT 许可与文件来源清单位于 `web/src/lib/canvas/director/core/LICENSE`、`UPSTREAM.json`。
- 保留 Quaternius CC0 动作来源声明；Mediabunny 1.55.7 为未修改的 MPL-2.0 依赖。完整清单在核心 `THIRD_PARTY.md`，生产静态目录提供 `licenses/director-desk.txt`，根 `NOTICE` 已同步。
- 静态源码检索未发现 Electron、`directorDesktop`、IPC、MCP 服务、本机路径服务、更新服务引用。移除不再使用的桌面更新类型及原单槽 IndexedDB 恢复入口；影策宿主管理草稿和持久化。
- 用户动作收藏使用 localforage/IndexedDB，账号 key 在首次异步边界前冻结；动作和源资源单条记录原子提交，删除收藏不修改已应用工程。

## 已运行验证

`DIRECTOR_MODEL_UI_SMOKE=1` 的 Chrome 导入面板专项 28 项通过，使用原创 GLB、带纹理 glTF、带 MTL/纹理 OBJ 与 FBX。覆盖文件 input 的真实 change 处理、主文件识别、缺文件拒绝后重新选择补齐、取消不修改工程、米制尺寸、单位/朝向校正、放置、一次撤销和重做；不是仅调用加载器。报告 `.local/cache/director-web-model-ui/report.json`。后续读取前预算保护的核心及资源回归共 119 项通过，包含真实编码后超过 100 MiB 的包被拒绝。

Safari 后续原生 UI 观察到 DEV 页状态“浏览器能力验收通过 · 详见证据与范围”。该页面通过条件为 15 项编辑事务、两种格式的真实编码或明确能力降级、PNG/v3 读取及会话资源归零。此处只记录顶层通过状态；逐格式输出尚未展开，不推断两种编码都受支持。没有调整 Safari 远程自动化设置。

续验：Bun 1.3.13 重跑核心及 `director-web-{resources,document-operations,drafts,transactions}` 四个宿主专项文件，共 141 项、183 个断言通过；前端 typecheck 通过。Safari 原生界面已加载 DEV 页并打开空白场景，状态显示 `blank 可编辑 · 1503 ms`，截图确认布景/拍摄双视图和编辑控件实际渲染；不将此单个样本扩大为 Safari 完整验收。

| 验证 | 结果与证据 | 边界 |
| --- | --- | --- |
| `bun test src/lib/canvas/director/core/__tests__` | 102 项通过，22 个文件，0 失败 | 包含动作、空间、材质、镜头、批量导出、事务与新增销毁竞态测试 |
| `bun run typecheck` | 全前端类型检查通过 | 静态检查，不代表浏览器功能通过 |
| `bun scripts/director-web-chrome-e2e.mjs` | Chrome 153.0.8010.52；模板、资源释放、事件隔离、四种主题尺寸、真实 MP4/WebM 编码、取消恢复、标签输出隔离和请求边界全部通过；无核心未处理异常 | 独立临时 Vite、Chrome 用户目录和本机接口；不触碰真实账号数据；报告见 `.local/cache/director-web-core/report.json` |
| 所有 10 个模板 | 每个模板真实挂载、0/中间/末尾三时刻渲染、序列化后重新校验通过 | 不是每个按钮的完整交互覆盖 |
| 开关 20 次 | 每次关闭后核心 renderer DOM、帧回调、计时器、作用域监听器归零 | 同时主动释放 WebGL context；未以此替代 30 分钟编辑或 JS heap 长期测量 |
| 事件隔离 | Space 播放/暂停有效；快捷键不冒泡至宿主；输入框 Delete 不操作场景 | ShadowRoot 内的真实事件分发 |
| 明暗主题与尺寸 | 1920×1080、1280×720 两种主题均无横向工作区溢出；四张截图已目视检查 | 软件 WebGL 渲染，可视操作布局通过；不用于声称硬件 30 fps 指标 |
| 运行请求 | 未进入桌面服务，无核心 console error / 未处理异常 | 仅本次浏览器运行请求 |
| 真实视频编码 | 1 秒、640×360、24 fps 样本分别生成 MP4/H.264 和 WebM/VP9；Mediabunny 解析尺寸 640×360、时长约 1 秒、24 个视频包；取消在进度大于 0 后抛出 `AbortError` 且引擎恢复空闲 | Chrome 编解码能力与该规格；尚未覆盖所有浏览器和完整长视频矩阵 |
| 批量导出状态 | 7 项专项单测通过：逐场完成、资源/编码/保存失败、取消保留已完成项、失败/未完成重试和规格快照；覆盖 6 画幅 × 3 长边 × 7 帧率的偶数尺寸与帧数计划 | 未将全量批量浏览器操作误写成已通过 |
| 标准性能样本 | 硬件默认 GPU 的 Chrome 153，1920×1080，60 秒、50 道具、4 人物、3 摄影机；实际 1,800,010 ms，106,735 帧，895 次编辑，median 59.88 FPS，参数编辑 P95 60.9 ms，0 异常 | 单次本机实测；不代表其他设备或浏览器 |
| MP4/WebM 输出 | 实际编码并校验尺寸、时长、帧数；标签和选择辅助线不进入输出 | Chrome 软件编码样本，不代表全部设备性能 |

生成证据保存在 Git 忽略的 `.local/cache/director-web-core/report.json` 与同目录四张 PNG。脚本可重复生成。原 `director-repro` DEV 页面已改为新版核心实验室，提供全部模板选择、开关 20 次及 `window.__directorWebLab` 自动验收入口；路由仍只在开发构建注册。

## 生命周期修复

- 用户反馈新增对象后持续转向：修复前真实 Chrome 鼠标回归在“松开后不再改变视角”断言失败；原因是 Three r185 的 OrbitControls 将 pointerup 注册到 ownerDocument，事件被 ShadowRoot 隔离。现在通过 canvas 的公共 pointercancel 路径结束 Orbit 手势，正常 pointerup 先完成 TransformControls 提交，随后在作用域根收尾，不向宿主转发事件。失焦、丢失捕获、页面隐藏和销毁同时清理手势。
- 修复后 `.local/cache/director-web-orbit-after/report.json` 11 项通过，包含从资产面板添加对象、真实旋转与停止、失焦/丢失捕获、事件隔离、gizmo 提交/撤销/失焦回滚。补测初期缺少 CDP 移动按键字段导致捕获中断，已用事件与捕获调用栈诊断修正；失败证据保留。完整核心报告 `.local/cache/director-web-core-orbit-regression/report.json` 14 项通过，生产构建通过；浏览器能力验收按钮在 Chrome 完成 15 项编辑检查和 MP4/WebM 短视频编码与释放，报告 `.local/cache/director-web-browser-button/report.json`。
- Scope 独占 ShadowRoot 的 DOM、快捷键、监听器、RAF、计时器、Observer 和小型账号偏好；临时监听器及预览释放后同步解除作用域引用。
- 主/副 renderer、动作预览、材质解码器、模型异步缓存和下载 Blob URL 在关闭时释放；异步加载在关闭后不能复活资源或修改下一账号。
- 关闭或取消导出时不会调用已销毁 renderer 恢复画面；退出时停止录像与生产包任务。
- 截图/视频在开始时获取输出身份 token；直接视频 API 冻结来源戏段、提示词并锁住编辑，关闭会取消编码。最终账号/画布/版本校验仍归宿主。
- 保存响应只清除其对应编辑 revision 的脏状态；窗口失焦取消数值、材质、形变和绘制事务。

## 尚不能由本记录认定通过的项目

本轮核心验收扩展到 14 项，新增原创 GLB/glTF 外部纹理/OBJ+MTL/FBX 样本，实际加载器核验三角形数、纹理解码与米制尺寸；缺文件拒绝和补齐也通过。不是复杂外部骨架模型的完整验收。

`DIRECTOR_VIDEO_MATRIX=1 bun run test:director:e2e` 独立运行 16 个实际编码样本：14 个短样本覆盖六画幅、三长边、七帧率、MP4/WebM，另加两种格式各 60 秒，核验真实尺寸/时长/视频包数。规格计划的 252 个组合仍由单测覆盖，未声称全部组合都实际编码。真实三戏段批量在第二项中途取消，第一项保留，重试只完成第二/三项，场景恢复空闲。证据：`.local/cache/director-web-video/report.json`。

`DIRECTOR_EDITING_SMOKE=1 bun run test:director:e2e` 已完成 15 项真实 DOM 交互检查：数值事务、一次撤销、重做、Esc/失焦取消、锁定禁用及强发事件拒绝、最后戏段保护、三戏段复制/末帧接拍/来源不变/排序/删除/撤销/切换。

追加的真实 CDP 鼠标检查已通过动作移动/撤销重做/Esc/失焦、Ctrl 多选、整组移动/时长/撤销、曲线控制柄拖动/撤销/Esc/失焦、整组分割，以及时间范围选择/播放停止/循环和内容不变。范围测试曾点击到固定标签，三次定位失败后通过命中元素证据修正坐标路径；没有跳过功能断言。

`DIRECTOR_PRODUCTION_SMOKE=1 bun run test:director:e2e` 已通过备注/图片上传/角色与场景关联/两场独立提示词和真实 ZIP 内容检查。ZIP 证据 `.local/cache/director-web-production/production-bundle.zip` 包含完整工程、逐场文稿及当前戏段素材；场景复用/取消/引用去重/撤销、资源统计及键盘录制取消/完成/一次撤销也已通过。

`bun run test:director:roundtrip` 的 5 项真实往返检查通过：影策外置资源导出 v3、固定上游 Web 打开并实际保存、重新导回影策。包含三戏段、模型、动作、切镜、参考图和制作信息，逐字段一致；参考目录未修改。证据 `.local/cache/director-web-upstream/report.json`。

真实账号、双标签、断网、旧档案和无 WebGL 降级的证据见总待办的 API/宿主报告。Chrome 153、Edge 153 和 Firefox 156 均已完成本机自动验收；Firefox 使用官方 SHA-512 已核对的只读镜像，实测短 MP4/WebM 编码。Safari WebDriver 此前因未开启“允许远程自动化”受阻；后续原生 UI 已成功打开空白场景，设备锁定不再是当前阻塞，完整编辑/编码验收仍待完成。Chrome 动作报告另覆盖原创 15 骨骼外部模型的映射、原生动作、收藏隔离、删除收藏后便携工程重开播放；不代表任意复杂骨架均已验证。标准样本的 30 分钟连续编辑与性能阈值已经在本页记录，不再标为待测。
