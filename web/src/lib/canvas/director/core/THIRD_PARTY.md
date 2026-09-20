# DirectorDesk Web 核心来源与许可

迁入基线为 DirectorDesk 0.4.8，提交 `eee9234ae38ffc61a7d4576298a0f23739474597`。完整文件来源清单见 `UPSTREAM.json`。上游 MIT 许可及版权声明原样保存在 `LICENSE`；工作台入口、事件作用域、存储、导出交付与生命周期是影策的 Web 适配。

| 内容 | 许可 | 声明及来源 |
| --- | --- | --- |
| DirectorDesk 创作引擎、界面与内置程序化资产 | MIT | 本目录 `LICENSE` |
| 人形动作数值资源与白模派生数据 | CC0-1.0 | `animation/library/NOTICE.txt`；Quaternius Universal Animation Library Standard |
| Three.js 及其 GLTF / FBX / OBJ loaders、controls | MIT | 复用影策 `three`；依赖包 `LICENSE` |
| Mediabunny 浏览器视频解码/编码 | MPL-2.0 | `mediabunny` 1.55.7，依赖包 `LICENSE`；未修改依赖源码，源码见 https://github.com/Vanilagy/mediabunny |
| fflate 压缩 | MIT | 复用影策 `fflate`；依赖包 `LICENSE` |
| localforage 本机动作收藏 | Apache-2.0 | 复用影策 `localforage`；依赖包 `LICENSE` |

不迁入 Electron、preload、IPC、桌面 AI、MCP、本机文件服务、更新检查、安装包构建。`workbench.ts` 是唯一核心装配入口；账号、画布、版本、服务器保存和输出事务由宿主管理。浏览器的文件选择/下载与可选 File System Access API 不提供任意本机路径访问。

发布构建应连同影策现有第三方许可流程保留本声明、MIT 版权声明、CC0 来源，以及 Mediabunny 的 MPL-2.0 许可和对应源码获取说明。当前保留未修改依赖，未把 MPL 文件代码复制改写成项目源码。
