# Desktop Mod 源码边界

当前可用接口、官方/外部接入步骤与能力边界见
[`docs/mod-integration-guide.md`](../../docs/mod-integration-guide.md)。本文件只规定源码物理边界。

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
5. 正式发行是否携带可选官方 Mod 由 `resources/mods/release-mods.json` 唯一决定；源码存在不等于内置。
6. `identityCatalog.ts` 是 main/renderer 都能读取的环境中立官方身份目录；它只导入各
   Mod `identity.ts`，不得导入 manifest、bindings 或 contribution。`catalog.ts` 是 bundled pack /
   release 工厂目录，会物化 manifest 与 bindings，只供 main/构建侧消费。`mainCatalog.ts`、
   `rendererCatalog.tsx` 分别物化各自贡献；renderer 只用 `identityCatalog.ts` 做同构校验，
   禁止经 `catalog.ts` 把 Node bindings 拖进 Web 构建。
7. 工具、工具分类与 Skill 的声明必须在 `manifest.ts` 和 `bindings` 同步出现，由唯一
   Agent Mod Loader 物化；禁止 Host `ToolCollections` 再静态塞一份同名工具。
8. `codeViewerPreviewRenderers` 等 renderer 扩展也必须由 Mod contribution 注册。文件
   查看器只消费注册表，不得静态识别 Office 或其他具体格式实现。

当前官方 Mod：`system`、`project`、`browser`、`development`、`memory`、`feedback`、
`web-search`、`image-generation`、`video-generation`、`office`、`computer-use`、`agent-engines`、`web-agent-bridge`、
`scheduled-tasks`、`flagged-tasks`、`cli-connectors`。其中 Browser 是隐藏的可信内置实验；Scheduled Tasks 是开发期
可安装 Mod，正式发行默认不携带。Memory、Office 与 Computer Use
当前都是随产品交付但不在 Mods 页重复展示的标准能力 Mod。Feedback 贡献官方问题反馈 Skill 与
`feedback:submit` 工具，并在用户确认后上传本机脱敏的诊断 ZIP。Web Search、图片生成与视频生成
依赖用户选择第三方服务并配置密钥，会在 Mods 页显示并各自拥有独立设置页；Office 贡献文档工具与预览渲染器，Computer Use 贡献工具与权限
组合；Computer Use 依赖的平台 runtime 仍由设置里的资源插件独立下载。Flagged Tasks 与
CLI Connectors 也作为隐藏的必需官方 Mod 随产品交付：前者拥有 `task:flag`、问题账本服务、
Flagged Task IPC 与 `flaggedTaskSuggestion` 对话卡（语义是建议另行处理的项目问题，不是待办/定时任务）；后者拥有
连接器 registry、连接器工具、设置区与连接器 IPC。Agent / Kernel / chat 执行主链和
`src/main/ports/cli/**` 的共享 CLI 进程端口仍属于 Host，不因两项能力 Mod 化而下放。
