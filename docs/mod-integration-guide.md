# Desktop Mod 接入指南（当前实现）

> **状态（2026-09-24）**：Desktop 主进程的旧 Mod 宿主、技能系统及其接线已删除（见
> [platform-core-integration.md](./architecture/platform-core-integration.md)「旧包断开」）。Mod 体系与
> 技能体系之后在当前 Platform 上重新设计；本文描述的实现已不存在，只作重新设计时的参考。

> 本文回答三个问题：**现在有哪些接口、怎样接入、能做到什么程度**。
>
> 当前事实版本：VelarOS Desktop `0.1.25`，Platform generation `0.6`。本文是 Desktop
> 宿主兼容说明；通用 manifest、Loader 与 `.velarmod` 格式的公开契约仍由
> `../VelarOS-Platform/docs/mod-dev/`、`@velaros-ai/kernel/contracts/protocol` 的统一信封
> schema 与 `@velaros-ai/agent` 的领域 schema 拥有。
> 代码与本文冲突时，以代码和机械检查为准，并在同一改动中修正文档。

## 先看结论

Desktop 对开发者只有一个 Mod 入口：一份 `velaros.mod.json`，经同一个安装、信任、启停与
生命周期门进入宿主。下面两档只是**入口内部按信任级选择的载荷执行方式**，不是两套注册协议：

Mod 的职责边界是轻量、可组合、用户可自定义的有限能力：只能使用宿主明确开放的贡献点、受控
执行环境和可审计权限。需要外部软件、SDK、原生运行库、独立运行环境、浏览器桥或更深系统集成，
并可能改变系统运行行为的扩展，必须使用资源插件系统，不得同时声明同名 Mod 或复制第二套入口。

| 载荷档               | 适合谁                                   | 代码在哪里运行                                                                          | 当前能力上限                                                                                         |
| -------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **官方编译期 Mod**   | Desktop 自带能力、可信实验、产品级工作台 | 随 Desktop 编译，可进入 main 与 renderer                                                | 工具、Skill、页面、设置、IPC、服务、生命周期、Kernel module、能力、工作区和产品壳注册点              |
| **外部 `.velarmod`** | 独立项目、用户拖拽导入、市场包           | 数据贡献直接读取；Hook/Tool command 在受控子进程；T2 在 iframe；签名 T3 才能进 renderer | 提示词、Skill、子 Agent、Hook、Tool、空间配方、设置、页面、Dock/操作按钮、右侧面板、工具卡和有限槽位 |

当前最重要的限制：

- 外部 `.velarmod` 可以用 `ui.pages` 注册受控整页，但只能声明局部 `id`、字面量标签、图标、排序、
  侧边栏可见性和 T1/T2/T3 renderer。包不能声明任意路径或内置 `PageId`；Host 固定派生
  `/mods/<encoded-mod-id>/<local-id>` 与全局页面 key。
- 外部 `.velarmod` **不能执行任意 Node/Electron main 代码**，也不能自行注册 IPC、后台服务或
  Kernel module。
- 外部 `tools` / `hooks` 已与编译期 Mod 对齐到同一声明与 Loader；外部包使用
  `handler.type = "command"` 物化成标准 binding，再进入统一 ToolExecutor / Hook dispatcher。
- `turnContextSources` 与 `executionModes` 已进入 Platform 协议，但 Desktop 还没有真实落点；声明后会
  进入 `unrouted/partial`，写进 `requiredAxes` 则直接拒载。
- 外部未签名包由宿主盖章为 `local-dev`。它可以使用 T1/T2，但不能使用 T3 原生 React、原生槽位或
  `code-handler`。T3 只对 `bundled-official` 与经 Desktop 内置公钥验签的
  `marketplace-signed` 开放。

## 1. 一份 Mod 的组成

标准交付单元必须是一个 `.velarmod` 文件。它是受约束的 ZIP，包根必须有：

```text
my-mod.velarmod
├── velaros.mod.json
├── skills/<skillId>.md        # 可选：外部 Skill 正文
├── agents/<typeId>.md         # 可选：外部子 Agent 提示词
├── hooks/*.mjs                 # 可选：受控 Hook command handler
├── tools/*.mjs                 # 可选：受控 Tool command handler
├── panels/*.html              # 可选：T2 沙箱面板或页面
└── velaros.mod.sig.json       # 可选：官方市场签名
```

`velaros.mod.json` 是分节单文件：

| 节       | Owner            | 内容                                             |
| -------- | ---------------- | ------------------------------------------------ |
| `module` | Kernel / 安装器  | 身份、版本、能力依赖、权限上界、隔离与入口元数据 |
| `agent`  | Agent Mod Loader | 九根 Agent 贡献轴、兼容版本、信任意图与预算      |
| `ui`     | Desktop Shell    | 设置 DSL 与壳 UI DSL；Platform 主干不解释这一节  |

`module.id` 与 `agent.id` 必须一致。真正执法的权限事实是 `module.permissions`；
`agent.permissions` 只是领域元数据，建议保持完全一致。

官方 Mod 使用相同的 manifest/bindings 语义，但由 Desktop 构建图静态导入，不从用户压缩包动态加载
main/renderer 代码。**同一模型不等于同一信任级，也不等于第三方自动拥有官方代码接口。**

领域路由只看 section：有 `agent` 就交给 Agent owner，有 `ui` 就交给 Desktop Shell，有可执行
module 才交给 Kernel module host。`module.provides` 只列真实 callable capability，不再承担
“这是 Agent Mod”的标记职责。

## 2. 当前接口总表

### 2.1 Agent 贡献轴

这些字段写在 `agent.contributes`。Platform 协议有九轴，Desktop 当前真实接通七轴：

| 轴                   | Desktop    | 外部 `.velarmod`                              | 能做什么                                                             |
| -------------------- | ---------- | --------------------------------------------- | -------------------------------------------------------------------- |
| `tools`              | 已接通     | **受控可用**：`command` 物化为标准 `VelaTool` | 给 Agent 注册真实工具；工具 ID 必须是 `namespace:tool` canonical ID  |
| `toolCategories`     | 已接通     | **可用**：物化成受 Mod 域约束的标准类别       | 注册工具分类和说明，供同一外部 Mod 的工具引用                        |
| `promptSegments`     | 已接通     | **可用**：正文直接写 `text`                   | 给系统提示词增加稳定或动态片段                                       |
| `skills`             | 已接通     | **可用**：正文放 `skills/<id>.md`             | 注册按需 Skill；身份、空间和优先级由 manifest 决定                   |
| `spaces`             | 已接通     | 可用数据面                                    | 组合空间的工具分类、常驻工具、继承与能力绑定配方；不等于创建完整页面 |
| `subAgentTypes`      | 已接通     | **可用**：提示词放 `agents/<id>.md`           | 注册子 Agent 类型的提示词与受宿主管理的路由描述                      |
| `hooks`              | 已接通     | **可用**：`command` 适配成同形 binding        | 在已接线 Hook event 上观察、拦截或改写 Agent 运行行为                |
| `turnContextSources` | **未接线** | 不生效                                        | Platform 有声明类型，Desktop 暂无消费落点                            |
| `executionModes`     | **未接线** | 不生效                                        | Platform 有声明类型，Desktop 执行模式仍走 Host 直连                  |

Desktop 当前真正派发的 Hook event 有五个：

- `tool-call:before`
- `tool-result:after`
- `turn-context:assemble`
- `session:start`
- `session:end`

协议里的其他 event 目前只完成了类型登记，没有运行时派发点；注册会产生
`mod.seam-not-wired` 诊断。

#### 标准 Hook 声明

`event` 是唯一标准字段；旧内置 manifest 的 `seam` 仅作过渡输入别名，解析后同样归一成
`event`。外部与编译期 Mod 共用下列声明：

```json
{
  "id": "acme.guard.shell",
  "event": "tool-call:before",
  "priority": 50,
  "matcher": { "toolNames": ["system:run_command"] },
  "mode": "blocking",
  "timeoutMs": 3000,
  "reason": "拦截不符合项目规则的命令",
  "handler": {
    "type": "command",
    "entry": "hooks/guard.mjs",
    "permissions": []
  }
}
```

- `matcher` 字段间是 AND，列表内是 OR；当前支持 `toolNames` / `phases` / `statuses`。
- `blocking` 按 `priority → modId → hookId` 确定性执行，可消费结果面；`background` 只观察，
  忽略所有拦截/改写返回值。
- 默认超时 5 秒，允许 100–30000ms；超时会 abort 并记 `mod.hook-timeout`，不打断主链。
- Hook 只能更严：`tool-call:before` 可 `block`/改 `args`，没有 `allow`；改写后仍走完整策略和审批门。
- 编译期 Mod 不写 `handler`，以同 id 的 TypeScript binding 承载；外部 `.velarmod` 写
  `handler.type = "command"`，但进入 Loader 后两者都是同一 `AgentModHookHandler`。
- command 的 stdin 是版本化 JSON 信封，stdout 只能输出一个 JSON outcome，日志写 stderr。
  输入上限 512KiB，stdout/stderr 共享 64KiB 总门限。
- 外部 Hook 必须在 `module.permissions` 声明 `agent:hooks` 与 `process:exec`；网络或不受限进程
  还要在 handler 和 module 权限上界同时声明。`handler.type = "command"` 自己表达“一次调用一个
  受控子进程”；`module.isolation` 只描述未来 Kernel module 的部署方式，不是 Hook 的运行开关。

command Hook 收到的 stdin v1 形状与编译期 handler 的 `(event, context)` 对齐：

```json
{
  "protocolVersion": 1,
  "event": { "toolName": "system:run_command", "args": {} },
  "context": {
    "modId": "acme.guard",
    "hookId": "acme.guard.shell",
    "event": "tool-call:before"
  },
  "source": { "trust": "local-dev" }
}
```

最小 `hooks/guard.mjs` 只从 stdin 读一个 JSON，并且只向 stdout 写 outcome：

```js
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  input += chunk
})
process.stdin.on('end', () => {
  const { event } = JSON.parse(input)
  const blocked = event.toolName === 'system:run_command' && event.args?.command === 'rm -rf /'
  process.stdout.write(JSON.stringify(blocked ? { block: { reason: '拒绝破坏性命令' } } : {}))
})
```

外部进程无法接收跨进程的 `AbortSignal` 对象；超时时宿主会终止整个进程组，语义上与编译期
handler 的 `context.signal` 取消对齐。

#### 标准外部 Tool 声明

编译期 Mod 可以继续只声明工具元数据并提供同名 TypeScript `VelaTool` binding；外部包在同一个
`tools` contribution 上补标准 JSON Schema 与 command handler：

```json
{
  "name": "acme.notes:search",
  "categoryId": "knowledge",
  "summary": "Search the imported note index.",
  "readOnly": true,
  "permissions": ["fs:read"],
  "inputSchema": {
    "type": "object",
    "properties": { "query": { "type": "string" } },
    "required": ["query"],
    "additionalProperties": false
  },
  "handler": {
    "type": "command",
    "entry": "tools/search.mjs",
    "permissions": ["network"]
  }
}
```

- `inputSchema` 必须是根类型为 `object` 的标准 JSON Schema；不能编译并回转成 provider 输入契约时
  整个工具拒载，不降级成任意对象。
- `categoryId` 可以引用 Desktop 已注册类别，也可以引用同一 Mod 在 `toolCategories` 中声明的类别。
  外部类别由 reader 物化为标准 `ToolCategoryDefinition`：缺省说明为空字符串，`toolOs.domain` 固定为
  `mod:<modId>`，初始状态固定为 `loadable`，然后与工具一起进入同一 Loader。工具的运行权限是
  `tools[].permissions ∪ handler.permissions`，原样进入 `VelaTool.permissions`，因此继续经过统一
  ToolExecutor / Approval；command 启动还固定需要 `agent:tools` 与 `process:exec`。上述全部权限都
  必须位于 `module.permissions`，并由导入授权账本和运行时 broker 再次核对。
- `handler.entry` 只能是包内相对 `.js/.mjs/.cjs` 真实路径；拒绝绝对路径、PATH 命令、`..` 和
  越界符号链接。宿主固定用 Electron 自带 Node 子进程启动，不动态 import 到 Electron main。
- command 默认在只读进程沙箱运行；只有明确声明并获批 `network` 才开放网络，只有
  `process:exec:unsafe` 才关闭进程沙箱。`module.isolation` 不参与本判定。
- stdin 是下列 v1 JSON；stdout 必须是一个不超过 64KiB 的 JSON 值，stderr 只作日志。宿主只把
  解析后的 JSON 当工具结果，不会 spread/assign 成宿主配置或服务对象。

```json
{
  "protocolVersion": 1,
  "input": { "query": "release notes" },
  "context": { "modId": "acme.notes", "toolName": "acme.notes:search" },
  "source": { "trust": "local-dev" }
}
```

中止时先终止整棵进程树，再升级强杀；Windows 使用 `taskkill /T`（强杀为 `/F`），POSIX 使用
detached 进程组。当前测试覆盖跨平台终止计划，真实 Windows 运行证明仍应由 Windows CI/真机给出。

`requiredAxes` 表示硬需求：缺一根就拒载；未写入 `requiredAxes` 的无落点轴会被裁掉，其余贡献以
`partial` 状态继续工作。

### 2.2 外部包可用的 Desktop UI 接口

这些字段写在 `ui` 节，由 Desktop 主进程解析后下发 renderer。Mod 停用后贡献立即消失，设置值按
orphaned-but-preserved 保留。

| 接口                                       | 状态                   | 能做什么                                                                    |
| ------------------------------------------ | ---------------------- | --------------------------------------------------------------------------- |
| `ui.settings`                              | 已实现                 | 注册设置分组；字段支持 `toggle`、`select`、`text`、`number`                 |
| `ui.dock`                                  | 已实现                 | 向应用头部 Dock 增加入口、徽标和声明式命令                                  |
| `ui.actions`                               | 已实现                 | 向工作区右侧操作区增加图标按钮                                              |
| `ui.sidePanels`                            | 已实现                 | 增加右侧栏选项卡；内容可用 T1/T2/T3 三档渲染                                |
| `ui.toolCards`                             | 已实现                 | 为 Mod 自己的工具结果提供 T1/T2 卡片；不接受 T3                             |
| `ui.slots`                                 | 已实现、闭集           | 用 T3 替换 `message.markdown` 或 `message.codeBlock`；冲突时回落官方实现    |
| `ui.pages`                                 | 已实现、受控命名空间   | 增加独立路由和可选侧边栏入口；内容复用 T1/T2/T3，路径与全局 id 由 Host 派生 |
| `settingsRenderers` / `surfaces` / `tours` | **未作为外部协议开放** | 只能使用上面的声明式设置和壳 UI 面                                          |

设置分组默认只在 Mods 管理页该 Mod 名下出现；可以：

- 通过 `domain` 额外投影到 `preferences`、`permissions`、`model`、`memory` 或 `extensions`；
- 通过 `ownTab: true` 创建 `mod.<modId>` 设置标签；
- 读写 `mods.<modId>.<key>` 自己的设置分片。

`$` 开头的设置键由宿主保留，外部声明会被跳过并产生诊断。

`ui.pages` 的 v1 单项形状是：

```json
{
  "id": "library",
  "label": "资料库",
  "iconId": "book",
  "order": 1000,
  "showInSidebar": true,
  "renderer": { "tier": "t2", "entry": "panels/library.html" }
}
```

`id` 必须是小写 slug。`path`、`pageId`、`globalId` 都是保留字段，出现即拒载该页面；Host 将上例
派生为 `mod-page:<encoded-mod-id>:library` 和 `/mods/<encoded-mod-id>/library`。动态页 id/path 冲突时
不挑扫描顺序赢家，冲突项全部不注册。Mod 启用时页面与侧边栏入口出现，停用时立即消失；首次快照
到达前深链保持 pending，快照确认页面不存在后跳回默认页。

### 2.3 壳 UI 的三档渲染

| 档位 | 形态                          | 信任要求                                  | 隔离与用途                                                     |
| ---- | ----------------------------- | ----------------------------------------- | -------------------------------------------------------------- |
| T1   | CardKit 声明式卡片            | 任意已允许信任级                          | Mod 不运行渲染代码；适合状态、文本和按钮                       |
| T2   | 内联 HTML 或包内 `.html/.htm` | 任意已允许信任级                          | 复用 HTML artifact iframe 沙箱；适合图表、小工具和任意布局     |
| T3   | 包内 `.js/.mjs` 原生模块      | `bundled-official` / `marketplace-signed` | Blob URL 动态 import，进入壳渲染树；无进程隔离，只用于深度集成 |

T2/T3 单入口最大 512 KiB，路径必须留在包目录内。T3 不是 `eval`，但仍与壳同一 renderer，错误边界
只能防 bug，不能防恶意代码，因此未签名 `local-dev` 不放行。

壳命令闭集：

| 命令                | 作用                                  |
| ------------------- | ------------------------------------- |
| `send-prompt`       | 向当前会话投递预置提示词              |
| `open-panel`        | 打开已注册的右侧面板                  |
| `invoke-capability` | 通过主进程 Ring 0 broker 调用公开能力 |
| `open-url`          | 按 Host URL 策略交给外部浏览器        |
| `code-handler`      | T3 专用代码导出；不属于声明式命令闭集 |

可见性条件 `when` 只接受 `space`、`stageVisible`、`stageOpen`、`hasProjectStage`、
`debugFeatures`，条件间为 AND。不能写任意 JavaScript 谓词。

### 2.4 Desktop v1 公开 capability

`invoke-capability` 不是对 Kernel 服务表的任意访问。当前公开闭集只有：

| Capability        | Operation                             |
| ----------------- | ------------------------------------- |
| `velaros.model`   | `supports_provider`                   |
| `velaros.browser` | `close_session`、`close_all_sessions` |
| `velaros.agent`   | `health`、`execute`                   |

调用链固定为：激活态回查 → 公开操作白名单 → capability 解析 → manifest 权限复核 → 用户授权 →
执行 → 审计。单次调用墙钟上限 30 秒。内部新注册一个 capability 不会自动变成外部 API；要公开新操作
必须显式扩充闭集并补齐输入、权限和审计测试。

### 2.5 权限目录

外部 Mod 可以申请高级能力，但只能申请宿主已经公开、能够解释和审计的权限：

| 风险   | 权限                                                                                                                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 常规   | `fs:read`、`browser:control`                                                                                                      |
| 敏感   | `network`、`memory:read`、`system:open`、`screen:capture`                                                                         |
| 高风险 | `fs:write`、`memory:write`、`input:control`、`process:exec`、`agent:execute`、`agent:hooks`、`agent:tools`、`process:exec:unsafe` |

导入时会展示完整申请列表，支持逐项勾选、一键全选和全部取消。扫描票据绑定整包摘要并在十分钟后
过期；确认安装时主进程重新扫描，文件被替换就整次作废。未勾选权限不会被安装界面偷偷授予；后续
真实调用如需该权限，仍只能经过原生权限 broker 再问用户。授权按 `(modId, permission)` 保存，可在
Mods 管理页逐项撤销；卸载会清除授权，重新安装需要重新决定。

未知权限、重复权限、签名异常或阻断级扫描项会直接阻止安装。

## 3. 官方编译期 Mod 的私有注册接口

官方 Mod 的源码唯一业务目录是 `src/mods/<mod-id>/`：

```text
src/mods/<mod-id>/
├── identity.ts
├── manifest.ts
├── index.ts
├── main/
│   ├── contribution.ts
│   └── index.ts
└── renderer/
    ├── contribution.tsx
    └── index.ts
```

### 3.1 main 注册点

`DesktopModMainContribution` 固定有五轴；没有贡献也必须给空数组：

| 轴              | 用途                                                         |
| --------------- | ------------------------------------------------------------ |
| `services`      | 在现有 `ServiceBundle` 上做窄初始化与逆序释放                |
| `ipc`           | 创建该 Mod 自己的 IPC adapter                                |
| `lifecycle`     | 响应 `onActivated`、`onDisabled`、`onUninstalled`            |
| `kernelModules` | 向唯一 Kernel module host 提交 module definition             |
| `capabilities`  | 用快捷工厂提供 callable capability，最终仍折成 Kernel module |

正式版只执行 `bundled-official` main contribution。`local-dev` main contribution 也必须先编译进
Desktop 开发构建的 catalog；磁盘外部包不能把一个工厂塞进 main 注册表。

新服务依赖仍应由组合根显式拥有。`services.initialize()` 是接入点，不是让 Mod 随意从全局容器抓取
任意对象的服务定位器。

`capabilities.create(...)` 除显式的 Host 组合依赖外，还会收到一个 Platform Kernel 激活上下文：

- `state` 是绑定当前 module id 的 `KernelStateStore`，只有 `get/set/delete/list`；
- Desktop 将每个 module namespace 落在独立 SQLite 数据库，Mod 拿不到路径、SQL 或别的 namespace；
- `signal` 与 module 生命周期绑定，停用/卸载时用于终止长任务；
- `rendererOperations` 必须显式列出。它只对该 Mod 自己的页面发布，仍通过激活、权限、超时和审计链；
  不会自动变成所有外部 Mod 可调的公共 API。

### 3.2 renderer 注册点

`DesktopRendererModContribution` 当前提供：

- `pages`
- `settingsSections`
- `sidebarSlots`
- `conversationRenderSlots`
- `runtimeProviders`
- `specialWindows`
- `brand`
- `workspaceStages`
- `chatSessionBoundaries`
- `topBarStatus`
- `workspaceCreationDialogs`
- `workspaceSetupPlaceholders`
- `browserWorkspaceSurfaces`
- `navigationEffects`
- `codeViewerPreviewRenderers`

这些是 Desktop 私有、编译期、强类型的 React 注册点，不是外部 `.velarmod` manifest API。

页面注册的当前行为：

- Desktop 仓内官方 Mod 声明 `id/path/labelKey/icon/order/showInSidebar/render`，官方静态 `PageId`
  仍须同步扩展 `PageIds`；catalog 自动注入 `ownerModId`，Mod 不能伪造 owner；
- 仓外可信编译期 Mod 使用与外部页面相同的 namespaced id/path（`mod-page:<mod>:<page>` /
  `/mods/<mod>/<page>`），不修改正式 Desktop 的 `PageIds`；
- 外部 Mod 只声明 `ui.pages[].id/label/iconId/order/showInSidebar/renderer`，全局 id、路径、owner 都由
  Host 从激活快照派生；
- owner Mod 未激活时，侧边栏不显示，深链接跳回默认页面；
- 首次激活快照到达前保持 pending，避免启动时错误重定向；
- 静态页与外部动态页共用 runtime page registry；任意路径、内置 PageId、重复动态 id/path 都
  fail closed。

定时任务 Mod 是当前标准示例：它注册 `/scheduled-tasks` 独立页，启用后动态插入侧边栏，停用后
页面和路由立即退出；Host `/tasks` 只保留后台任务。

### 3.3 仓外可信编译期 composition

私有实验或个人构建不能把领域源码复制进 `src/mods`，也不能让正式 Desktop 依赖私有仓。Desktop
提供一个领域无关的构建期注入点：

```bash
VELAROS_DESKTOP_MOD_COMPOSITION=/absolute/path/velaros.desktop-composition.json bun run dev
```

配置文件 schema v1：

```json
{
  "schemaVersion": 1,
  "main": "src/main.ts",
  "renderer": "src/renderer.tsx",
  "sourceRoots": ["../.."]
}
```

- `main` 导出 `DesktopBuildTimeBundledModCatalogEntries` 与
  `DesktopBuildTimeMainContributions`；
- `renderer` 导出 `DesktopBuildTimeRendererContributions`；
- `main/renderer` 入口必须位于配置目录或显式 `sourceRoots` 中，越界 fail closed；
- 快速开发与标准构建读取同一份配置；主进程会内联 composition 自有的 workspace 包，页面与能力不会
  出现单边注入；
- 正式构建未设置环境变量时使用空 composition，发布图不发生变化；
- 注入的 Mod 仍经过 bundled pack、启停、owner page gate、main trust policy 和贡献 id 冲突检查，
  不能绕开现有 Loader/Registry。

composition 只接受开发者显式指定的可信本地源码。`sourceRoots` 是入口与开发服务器文件访问的
allowlist，不是代码沙箱；注入代码与官方 T3 一样进入 Desktop 进程/渲染树。因此用户安装包、下载内容
或未经审核的仓库不能走这条通道，仍必须使用标准 `.velarmod` 扫描、信任与权限链。

页面 `render(context)` 还能消费三个 owner-bound port：

- `context.hostSurfaces.AgentChatPanel`：Host 持有的通用 Agent 会话表面，复用现有模型、会话、
  Execution、确认门、composer 与工具卡。Mod 传入 Platform `AgentProductSurfaceDefinition`
  （surface id + 默认 Skill）和可选领域快照，不得 import 聊天页私有 Hook；
- `context.modCapabilities`：只能调用该页 owner Mod 明示发布的 renderer operation，页面无法自行填写
  或切换 `modId`；
- `context.modSettings`：复用壳已有声明式设置分片，读写永久绑定 owner namespace。

Agent 产品表面的公共语义归 Platform，Desktop 只是宿主适配器。默认 Skill 仍经启用态、scope、
entitlement 与纯聊天策略过滤；快照是有预算的数据块，不是系统指令或权限通道。Workflow
配方应住在选中的 Skill 中，实际编排复用 Platform 既有的 bounded Workflow Runtime，不再建第二套。

## 4. 怎样接入一个官方 Mod

### 第一步：建立完整 owner 目录

从 `src/mods/scheduled-tasks/` 或最接近的现有 Mod 复制**结构**，不要复制业务逻辑。
`identity.ts` 只放跨进程安全的 `id/version`，不得导入 manifest、binding 或 React/main 代码。

### 第二步：声明 manifest 与 bindings

在 `manifest.ts` 中定义：

- Mod 身份、版本、展示元数据、信任和权限；
- `requiredAxes`；
- `agent.contributes`；
- 与需要载荷的声明同名的 `bindings`；
- `defaultEnabled` 和可选 `ui` 声明。

官方 Desktop 的首次启用面由 `src/mods/catalog.ts` 中的
`DesktopFirstUseEnabledModIds` 统一覆盖；Mod 工厂里的 `defaultEnabled` 仍用于独立复用与私有构建，
不能凭自身声明进入新用户的默认展示面。

工具、工具分类和 Skill 的声明与 bindings 必须来自这一处。禁止再从 Host 的
`ToolCollections` 静态塞一份同名工具。

### 第三步：注册 main 与 renderer contribution

- main 用 `defineDesktopModMainContribution(...)`，五轴写全；
- renderer 导出完整 `DesktopRendererModContribution`，没有贡献的轴给空数组/空对象；
- 页面和大型表面必须 lazy import；一个 Mod 的渲染失败不得拖白整个应用。

### 第四步：进入四张编译期目录

当前需要同步登记：

1. `src/mods/identityCatalog.ts`：只登记纯身份；
2. `src/mods/catalog.ts`：bundled definition、发行策略和用户可见性；
3. `src/mods/mainCatalog.ts`：main contribution；
4. `src/mods/rendererCatalog.tsx`：renderer contribution。

四张目录有同构检查；少一张或重复 id 会在类型/启动/架构检查阶段失败。

### 第五步：决定发行与用户露面

- `required`：随发行交付，通常 `userVisibility: 'hidden'`；
- `release-configurable`：必须加入 `DesktopConfigurableBundledModIds`，并在
  `resources/mods/release-mods.json` 显式写 `true/false`；
- `mods-page`：普通用户可见、可启停；
- `hidden`：仍走标准 Mod 生命周期，但不在 Mods 页面重复显示。

“源码存在”“正式版携带”“Mods 页显示”“默认启用”是四件不同的事，不能互相推导。
当前首次使用只启用 System、Project、Memory 与 Browser；其他官方 Mod 保持可见、可手动开启。

当前正式发行配置携带 Browser，但不携带 Scheduled Tasks；开发环境为了开发会装入可配置官方
Mod，实际是否运行仍由其启用位决定。

### 第六步：验证

至少运行：

```bash
bun run scripts:run check:agent-mods
bun run scripts:run check:release-mods
bun run scripts:run check:mod-installer
bun run scripts:run check:settings-registry
bun run scripts:run check:shell-contributions
bun run scripts:run check:shell-renderers
bun run scripts:run check:shell-slots-broker
bun run check
bun run test
```

新增页面还要验证：未启用不可见、启用即时出现、停用即时消失、深链接 fail closed。

## 5. 怎样开发一个外部 `.velarmod`

外部 Mod 应在自己的独立项目维护源码，不依赖 Desktop 私有深路径。

### 第一步：先选能力档

| 需求                         | 当前推荐接口                                      |
| ---------------------------- | ------------------------------------------------- |
| 增加一段 Agent 规则          | `promptSegments.text`                             |
| 增加一项可按需读取的工作方法 | `skills` + `skills/<id>.md`                       |
| 增加一种子 Agent 人格/职责   | `subAgentTypes` + `agents/<id>.md`                |
| 增加配置项                   | `ui.settings`                                     |
| 增加入口或操作按钮           | `ui.dock` / `ui.actions`                          |
| 增加自定义界面               | `ui.sidePanels` + T1 或 T2                        |
| 增加完整侧边栏页面           | `ui.pages` + T1/T2；签名包也可使用 T3             |
| 调用 Host 副作用             | 声明式 `invoke-capability` + manifest 权限        |
| 观察/拦截 Agent 生命周期     | `hooks` + `handler.type = "command"` + 权限声明   |
| 增加真实工具/后台服务/IPC    | 当前外部包做不到；Hook 不等于通用 main 扩展运行时 |

### 第二步：写最小可运行包

下面的外部包只使用 Desktop 当前真实支持的能力：内联提示词、Markdown Skill、设置与 T2 面板。

```json
{
  "module": {
    "id": "acme.writing",
    "version": "1.0.0",
    "apiVersion": 1,
    "provides": [],
    "requires": [],
    "optionalRequires": [],
    "permissions": [],
    "isolation": "in-process"
  },
  "agent": {
    "id": "acme.writing",
    "version": "1.0.0",
    "publisher": "Acme",
    "displayName": "Writing Helper",
    "description": "提供写作提示、技能与辅助面板。",
    "manifestSchemaVersion": 1,
    "engines": {
      "velaros": "*",
      "agent": "*",
      "shell": { "desktop": "*" }
    },
    "trust": "local-dev",
    "requiredAxes": ["promptSegments", "skills"],
    "contributes": {
      "promptSegments": [
        {
          "id": "acme.writing.guidance",
          "stability": "stable",
          "priority": 100,
          "text": "写作时保持人物称谓与既有事实一致。"
        }
      ],
      "skills": [
        {
          "id": "acme.writing.chapter-review",
          "name": "章节复核",
          "description": "检查章节中的设定、时间线与人物一致性。",
          "skillKind": "capability",
          "spaces": ["system", "project"],
          "priority": 70
        }
      ]
    }
  },
  "ui": {
    "settings": {
      "groups": [
        {
          "id": "acme.writing.general",
          "title": "Writing Helper",
          "domain": "extensions",
          "fields": [
            {
              "key": "strictContinuity",
              "type": "toggle",
              "label": "严格检查连续性",
              "default": true
            }
          ]
        }
      ]
    },
    "dock": [
      {
        "id": "review-current-chapter",
        "iconId": "extension",
        "label": "复核章节",
        "command": {
          "kind": "send-prompt",
          "prompt": "请复核当前章节的设定、时间线和人物一致性。"
        }
      }
    ],
    "sidePanels": [
      {
        "id": "writing-reference",
        "title": "写作参考",
        "iconId": "extension",
        "renderer": {
          "tier": "t2",
          "entry": "panels/reference.html"
        }
      }
    ],
    "pages": [
      {
        "id": "library",
        "label": "写作资料库",
        "iconId": "book",
        "showInSidebar": true,
        "renderer": {
          "tier": "t2",
          "entry": "panels/reference.html"
        }
      }
    ]
  }
}
```

同时提供：

```text
skills/acme.writing.chapter-review.md
panels/reference.html
```

Markdown frontmatter 会被剥除，正文进入 Skill。Skill 的身份、名称、空间和优先级以 manifest 为准，
正文文件不能越权改写这些字段。

示例里的 `module.isolation: "worker"` 是 Kernel module 的装载描述元数据，不会让 Desktop 自动执行
外部 JavaScript，也不代表外部包已经获得 worker、main、IPC 或服务注册能力。当前外部路径仍只装载上文
列出的声明与有界文本/UI 资产。

### 第三步：验证和打包

在 VelarOS Platform 仓库执行：

```bash
bun run mod validate /absolute/path/to/acme-writing
bun run mod pack /absolute/path/to/acme-writing /absolute/path/to/dist/acme-writing-1.0.0.velarmod
bun run mod inspect /absolute/path/to/dist/acme-writing-1.0.0.velarmod
```

普通开发者不能使用 `--bundled` 制作外部分发包。已发布版本不得用相同 semver 替换成不同内容。

### 第四步：在 Desktop 导入

1. 打开 Mods 页面；
2. 拖入 `.velarmod`，或点击选择文件；
3. 查看身份、签名状态、体积、文件数、贡献轴和扫描发现；
4. 确认未签名来源是否可信；
5. 逐项勾选权限，或一键批准/取消；
6. 安装并启用；
7. 在 Mod 详情查看 `active / partial / rejected / inactive`、生效轴、未接线轴和原因。

启停会在当前进程即时生效。只有包不在清单或增量装载失败时才会要求重启。

## 6. 安装、升级与数据生命周期

导入扫描当前限制：

- `.velarmod` 压缩包不超过 32 MiB；
- 解压后不超过 128 MiB；
- 最多 512 个文件；
- 路径最多 8 层、240 字符；
- 拒绝绝对路径、`..`、反斜杠、控制字符、符号链接、加密 ZIP、CRC 错误、异常压缩比，以及
  大小写/Unicode 规范化后重名。

managed 安装按 `<modId>/<version>/` 版本化寻址，保留一档 previous version 支持回滚。
`marketplace-signed` 在安装时验签，之后每次列出时还会复验；被篡改的包进入隔离诊断，不会静默
降级成未签名包继续运行。

停用只摘除运行态贡献，不删除设置和领域数据。卸载默认解除登记并保留可恢复数据/产物；只有用户
明确选择清理时才删除 managed 版本目录。外部开发目录只解除登记，宿主绝不删除开发者源码。
安全授权不属于 Mod 业务数据：卸载时始终清除，防止重装自动继承旧授权。

数据存储按语义分开：领域真值、偏好、游标和缓存元数据放 module-private Kernel state；需要
来源、召回、保留、遗忘和治理语义的长期记忆，放 Platform Memory backend capability。不能为了
「都需要落盘」就把 Mod 私有数据混进全局用户记忆树。

## 7. 当前能力成熟度

| 能力                                    | 成熟度                         | 说明                                                                          |
| --------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| 标准包、扫描、信任确认、权限勾选        | **可用**                       | 已有拖拽/选择、摘要复扫、阻断项、安装与授权事务                               |
| 启停、卸载、回滚、诊断四态              | **可用**                       | 进程内即时投影，数据与启停分离                                                |
| 官方工具/Skill/生命周期 Mod             | **可用**                       | System、Project、Browser、Memory、Web Search、Office 等已走此路径             |
| 重型或外部资源插件                      | **可用**                       | Computer Use、LanceDB、Claude Agent、ChatGPT 按需下载后注册能力               |
| 官方动态页面                            | **可用**                       | 页面 owner 自动门控；Scheduled Tasks 已验证独立侧边栏页                       |
| 官方产品 Agent 表面                     | **可用**                       | Platform 定义 surface/Skill/context 语义，Desktop 复用现有会话、执行和确认链  |
| module-private 持久状态                 | **可用**                       | Kernel 绑定 namespace，Desktop 每 module 独立 SQLite，只暴露 JSON KV 动词     |
| owner-bound 页面能力/设置               | **可用**                       | 页面不能填写其他 modId；能力调用仍经激活、权限、超时和审计链                  |
| 外部提示词/Skill/子 Agent 文本          | **可用**                       | 纯文本绑定，不执行外部 main 代码                                              |
| 外部设置与壳 UI                         | **可用**                       | `settings/dock/actions/sidePanels/pages/toolCards/slots` 已有解析、注册和检查 |
| 外部 T2 自定义界面                      | **可用**                       | iframe 沙箱，仍需遵守入口体积和资源策略                                       |
| 外部 T3 原生 React                      | **受限可用**                   | 仅官方内置公钥认可的签名包；普通未签名侧载不可用                              |
| 外部完整页面                            | **可用**                       | Host 派生命名空间；生命周期、冲突与深链都 fail closed；内容走同一三档梯       |
| 外部 Hook 代码绑定                      | **受控可用**                   | command 子进程适配为通用 binding；权限/约束/超时/上限全部 fail-closed         |
| 外部工具代码绑定                        | **受控可用**                   | JSON Schema + command handler 物化为标准 VelaTool，继续走 Loader/ToolExecutor |
| 外部 main 服务/IPC/Kernel module        | **未开放**                     | 需要先有可审计的隔离执行环境，不能直接放开 Electron/Node                      |
| `turnContextSources` / `executionModes` | **Desktop 未接线**             | Platform 有协议，Desktop 必须先建立真实消费落点                               |
| 市场签发/吊销闭环                       | **宿主侧仍受官方基础设施约束** | 本地验签和隔离已在，公开发布者签发与吊销仍需市场服务闭环                      |

外部页面仍不等于开放 Desktop 私有 React/路由 API：`.velarmod` 只能交受控 descriptor；普通未签名
包的 T3 在主进程解析期即丢弃，T2 继续由既有 sandbox iframe 承载。

## 8. 代码入口与机械门

| 事实                 | 当前 owner                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| Platform 单一信封    | `../VelarOS-Platform/packages/kernel/src/contracts/protocol/mod-manifest.ts`                                    |
| Agent 领域 Loader    | `../VelarOS-Platform/packages/agent/src/protocol/mods.ts`、`src/mods/**`                                        |
| 官方 Mod 源码边界    | `src/mods/README.md`、`src/mods/<id>/**`                                                                        |
| bundled/release 目录 | `src/mods/catalog.ts`、`resources/mods/release-mods.json`                                                       |
| main 注册接口        | `src/mods/mainRegistry.ts`、`src/mods/mainCatalog.ts`                                                           |
| renderer 注册接口    | `src/mods/rendererCatalog.tsx`                                                                                  |
| Agent 轴宿主落点     | `src/main/kernel/AgentModRuntime.ts`                                                                            |
| 外部 pack/签名/回滚  | `src/main/storage/kernel/AgentModPackStore.ts`、`VelarModArchive.ts`、`ModSignature.ts`                         |
| UI 设置 DSL          | `src/main/kernel/ModUiSettings.ts`、`packages/ipc/src/desktopModSettingsContracts.ts`                           |
| UI 壳 DSL            | `src/main/kernel/ModShellContributions.ts`、`ModShellAssets.ts`、`packages/ipc/src/desktopModShellContracts.ts` |
| capability/权限      | `src/main/kernel/ModCapabilityBroker.ts`、`ModPermissionBroker.ts`                                              |
| 外部 command 运行时  | `src/main/kernel/ExternalModCommandRuntime.ts`、`ExternalModHookBindings.ts`、`ExternalModToolBindings.ts`      |
| 页面注册与激活门     | `src/renderer/src/pages/registry/**`、`src/mods/rendererCatalog.tsx`                                            |

更深的装配原理见 [desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md)；设计判据和长期边界见
[mod-architecture-blueprint.md](./mod-architecture-blueprint.md) 与
[kernel-contract.md](./kernel-contract.md)。
