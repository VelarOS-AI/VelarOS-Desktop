# Desktop Mod 源码边界

当前可用接口、官方/外部接入步骤与能力边界见
[`docs/mod-integration-guide.md`](../../docs/mod-integration-guide.md)。本文件只规定源码物理边界。

Mod 是轻量、可组合、用户可自定义的有限能力单元，只能进入 Host 明确开放的贡献点并使用受限
权限。需要外部软件、SDK、原生运行库、独立运行环境、浏览器桥或更深系统集成的能力属于插件；
同一能力只能由一套注册表和一个管理入口拥有，禁止同时建立 Mod 与插件身份。

`src/mods/<mod-id>/` 是 Desktop 官方 Mod 的唯一业务实现目录。这里不是 manifest 挂名层；
一个 Mod 必须拥有自己的声明、主进程实现和产品界面，宿主只通过公开入口装配。

```text
<mod-id>/
├── identity.ts       # 跨进程安全的纯身份（id / version），不导入 manifest 或 bindings
├── manifest.ts       # 权限、贡献轴、bindings 与默认启用策略（main/bundled pack 侧）
├── index.ts          # 环境无关入口，只导出 manifest
├── main/             # 受信官方 Mod 的主进程实现
│   ├── contribution.ts # services / IPC / lifecycle / Kernel module / capability
│   └── index.ts      # 主进程公开端口与 contribution
└── renderer/         # Mod 的页面、组件、Hook、样式和壳贡献
    ├── contribution.ts(x) # 页面、设置、侧栏、舞台、会话卡片、Provider 等
    └── index.ts      # renderer 公开端口与 contribution
```

边界规则：

1. `src/main` 只保留启动、窗口、IPC 基座、安全、存储原语、Kernel/Mod Loader 与跨 Mod Host。
2. `src/renderer/src` 只保留 App Shell、通用聊天、通用工作区、注册表、IPC facade 与公共 UI。
3. Mod 可以依赖 Host 公共端口；跨 Mod 只能依赖对方公开入口或共享契约，不能反向偷取私有文件。
4. 外部 `.velarmod` 默认是声明式能力包。`main/` 是随 Desktop 编译的受信官方代码，不能据此
   推导第三方包拥有任意 Node/Electron 执行权。
5. 正式发行只携带核心 Mod；其余官方 Mod 由
   `resources/mods/release-mods.json` 决定随定制包交付或发布到远端 Mod 市场。
6. `identityCatalog.ts` 是 main/renderer 都能读取的环境中立官方身份目录；它只导入各
   Mod `identity.ts`，不得导入 manifest、bindings 或 contribution。`catalog.ts` 是 bundled pack /
   release 工厂目录，会物化 manifest 与 bindings，只供 main/构建侧消费。`mainCatalog.ts`、
   `rendererCatalog.tsx` 分别物化各自贡献；renderer 只用 `identityCatalog.ts` 做同构校验，
   禁止经 `catalog.ts` 把 Node bindings 拖进 Web 构建。
7. Mod 拥有的工具、工具分类与 Skill 必须在 `manifest.ts` 和 `bindings` 同步出现，由唯一
   Agent Mod Loader 物化；产品壳本身拥有的常驻能力由 Host 内置目录直接注册，不能伪装成 Mod。
8. `codeViewerPreviewRenderers` 等 renderer 扩展也必须由 Mod contribution 注册。文件
   查看器只消费注册表，不得静态识别 Office 或其他具体格式实现。

当前官方 Mod：`system`、`project`、`browser`、`memory`、`web-search`、`image-generation`、
`video-generation`、`office`、`scheduled-tasks`、`flagged-tasks`、
`cli-connectors`。

- 默认随包并首次启用：System、Project、Memory、Browser。
- 默认从 Mod 市场按需下载：Flagged Tasks、Office、Web Search、图片生成、
  视频生成、CLI Connectors、Scheduled Tasks。

开发引擎持久化模型与注册面属于 Host；Claude SDK、Codex SDK 与 ChatGPT 网页桥分别归属资源
插件，由插件市场安装、启停并注册能力。资源型插件由插件目录和构建脚本共同定义；有产品代码的
插件实现放在 `src/plugins/<plugin-id>/`。两种形态都不得再创建同名 Mod 身份或第二个管理入口。

市场 Mod 仍使用静态编译进宿主的安全 bindings；下载包负责身份、版本、权限与签名，不允许把任意
主进程 JavaScript 注入 Electron。Agent / Kernel / chat 执行主链和 `src/main/ports/cli/**`
的共享 CLI 进程端口属于 Host。
