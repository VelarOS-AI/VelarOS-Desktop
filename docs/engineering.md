# 工程组织说明

> 本文说明当前代码归属。重生批次后，代码分成两半：Electron 宿主壳 `apps/desktop/src/**`（批 0b 由旧 `src/` 平移而来）与 host 无关的 `@velaros-ai/*` 包簇——后者已于 2026-07-29 全部并入 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/**`，单版本火车），本仓 `packages/` 下只剩 `ipc` 与 `arch-guard-velaros`。旧的 `services/domain/infrastructure` 大目录早已收敛为按能力聚合的 `apps/desktop/src/main/*`，九大装配件 + generic 工具实体已吸收进 `@velaros-ai/agent`。簇边界与并行防踩踏所有权见 [`workstreams.json`](../workstreams.json)（`git diff --cached --name-only` 机械门）。

## 总原则

- `apps/desktop/src/main/bootstrap/**` 只做对象图装配和生命周期（`Composition.ts` 顶层编排器 + `composition/<domain>.ts` 每域一装配文件）。
- `apps/desktop/src/main/{chat,config,knowledge,memory,model,system,tools,workspace}/**` 放 Electron main 侧应用 façade、IPC、runtime glue 和宿主上下文。
- `dev/agent-lab/**` 是真实任务审计与显式单案例复跑在本仓的薄接入（能力在 Platform 的 `@velaros-ai/agent-lab` 包里）；`apps/desktop/src/main/hooks/**` 与 `scripts/tools/velar-hooks.mjs` 提供受控的 headless 驱动入口。它们是验证与控制面，不属于产品 Workbench 编辑器实现。
- 通用能力优先进入 Platform 的 `packages/*` 包簇（跟单版本火车发布，npm 发布只在里程碑、服务对象是外部 mod 开发者）；抽取即清扫（跨界过 [kernel-contract.md](./kernel-contract.md) §12 九条法），包外残留 = 污染区随壳整体摘除。
- `apps/desktop/src/main/agent/**` 保留宿主装配、角色、skills、ToolContext bridge；通用 loop、history、tool executor、prompt、team helper、dispatch、执行三件套放 `@velaros-ai/agent`（`../VelarOS-Platform/packages/agent`）。
- 工具集合按真实能力来源聚合：generic 工具实体在 `@velaros-ai/agent` 的 `src/tool-library/**`，main collection 只留装配壳与宿主专属工具。

## Bootstrap

适合：

- `Bootstrap.ts` / `Composition.ts` / `Services.ts`
- runtime/service/store/provider 装配
- warmup / register / dispose 编排

不适合：业务规则、SQL、工具定义、prompt 逻辑。

## IPC

- IPC channel 只在 `packages/ipc/src/channels.ts` 定义，并通过 `@velaros/ipc` 引用。
- 单一空间 IPC 就地放在 `apps/desktop/src/main/*/Ipc.ts`；跨空间桌面编排统一收口在 `apps/desktop/src/main/desktop/Ipc.ts`。
- 通用基类是 `apps/desktop/src/main/ipc/Base.ts`，底层注册使用 `@electron-toolkit/typed-ipc`。
- preload 侧走手写窄桥 `apps/desktop/src/preload/IpcBridge.ts`，不用 `@electron-toolkit/preload`（其通用 `electronAPI` 暴露裸 `ipcRenderer`，绕过 channel 白名单；`architectureIpcChecks.mjs` 拦回潮）。
- 新增 IPC handler 不写进 service；service 只暴露可单测方法。
- preload 只做安全桥接，不承载业务规则。

## Main Feature Façade

按能力就地组织（全部在 `apps/desktop/src/main/` 下）：

```text
apps/desktop/src/main/chat/
apps/desktop/src/main/config/
apps/desktop/src/main/execution/
apps/desktop/src/main/knowledge/
apps/desktop/src/main/memory/
apps/desktop/src/main/model/
apps/desktop/src/main/system/
apps/desktop/src/main/tools/
apps/desktop/src/main/workspace/
```

适合：Electron/main 依赖注入、请求级编排、与 storage/runtime/package 组合。

不适合：可复用算法、模型 provider、browser session runtime、workspace tool schema、memory/knowledge domain、agent loop / 执行三件套 / dispatch 这类已入包的实现。

Agent 验证与 headless 控制：

```text
dev/agent-lab/
scripts/agent-lab/check.mjs
apps/desktop/src/main/hooks/
scripts/tools/velar-hooks.mjs
```

Agent Lab 负责真实任务记录、确定性审计、问题固化与显式复跑（协议、审计、runner、归档在 `@velaros-ai/agent-lab`，本仓只做真实存储采集、执行体 Driver、隔离快照与验收，入口 `bun run agent-lab`）；Hooks 负责在明确会话、权限和 Cloud 登录边界内驱动真实产品链路。
Workbench 产品代码已迁至 sibling 仓 `../VelarOS-Workbench`；Desktop 只在
`apps/desktop/src/main/workspace/project/**` 与聊天页 `features/codeViewer/**` 保留轻量项目面。

## Packages

包按 **VelarOS-Platform 单仓内的目录**归属（终局四仓与发布节奏见
[ecosystem-repo-topology.md](./ecosystem-repo-topology.md) §1 / §4）。「位置」列一律相对
`../VelarOS-Platform/`，除最后两行标注为本仓包：

| 包                                  | 位置（Platform 单仓，本仓零源码）                                               | 职责                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@velaros-ai/agent`                 | `packages/agent`                                                                | agent loop、history、prompt、执行三件套、dispatch、team、tool-library、tool executor policy |
| `@velaros-ai/kernel`                | `packages/kernel`                                                               | `/contracts`、`/runtime`、`/client`、`/serve` 四个职责切片                                  |
| `@velaros-ai/kernel/contracts/protocol`  | `packages/kernel/src/contracts/protocol`                                        | transport 无关内核契约：执行信封、契约租约、会话 entry 类型学、schema 快照、握手            |
| `@velaros-ai/model`                 | `packages/model`                                                                | `/contracts` 类型、`/catalog` 纯目录查询与 Node 侧 model runtime                            |
| `@velaros-ai/project`               | `packages/project`                                                              | workspace 独立包；`/contracts` 浏览器契约 + 根能力 + `/agent` 可选适配                      |
| `@velaros-ai/system`                | `packages/system`                                                               | system tools；`/contracts` 与 `/platform-compatibility` 可供 browser 使用                   |
| `@velaros-ai/office`                | `packages/office`                                                               | office/document tools                                                                       |
| `@velaros-ai/computer/tools`        | `packages/computer/src/tools`                                                   | 桌面控制（computer-use）工具（插件式，运行态门控）                                          |
| `@velaros-ai/computer/runtime`      | `packages/computer/src/runtime`                                                 | 桌面控制运行时                                                                              |
| `@velaros-ai/cli`                   | `packages/cli`                                                                  | CLI 入口                                                                                    |
| `@velaros-ai/core`                  | `packages/core`                                                                 | 无领域语义的断言、错误、日志、类型守卫与通用 primitives                                    |
| `@velaros-ai/memory`                | `packages/memory`                                                               | `/contracts` 跨进程类型 + memory tree、storage、tools                                       |
| `@velaros-ai/memory/knowledge`      | `packages/memory/src/knowledge`                                                 | `/contracts` 跨进程类型 + knowledge 索引、检索与同步                                        |
| `@velaros-ai/memory/adapter-kernel` | `packages/memory/src/adapter-kernel`                                            | 记忆库对 kernel 的接线（三端口：turn-recall / evidence / dream）                            |
| `@velaros-ai/browser/runtime`       | `packages/browser/src/runtime`                                                  | Electron 内嵌 WebView browser session、脚本构建、artifact 管理                              |
| `@velaros-ai/browser/core`          | `packages/browser/src/core`                                                     | `/contracts` 浏览器契约与纯 helper + Node 侧 CDP runtime、脚本 builder 族                   |
| `@velaros-ai/browser/tools`         | `packages/browser/src/tools`                                                    | browser LLM tools                                                                           |
| `@velaros-ai/browser/composition`   | `packages/browser/src/composition`                                              | renderer 无关的浏览器组合协议                                                               |
| `@velaros-ai/game`                  | `packages/game`（`./core` `./runtime` `./tools` `./composition` 分区）          | 游戏能力域（场景清单 schema / Phaser 4 投影 + debug overlay / `game:*` 工具族 / 装配门面）  |
| `@velaros-ai/ui`                    | `packages/ui`                                                                   | 统一可组合组件库（双色种子 + 形态封闭零件）                                                 |
| `@velaros-ai/ui/conversation`       | `packages/ui/src/conversation`                                                  | 会话渲染门面（tool-render / stream / status / render-slots / i18n）                         |
| `@velaros-ai/workbench`             | **不在 Platform**：sibling 独立仓 `../VelarOS-Workbench`（终局归 velaros-apps） | 独立 IDE 产品（编辑器 / git / 运行控制台 / AI 补全 / 行内评论 / 语言服务）                  |
| `@velaros/ipc`                      | **本仓** `packages/ipc`（desktop 簇）                                           | IPC channel 定义与 transport 适配                                                           |

**Platform 单仓现状**（2026-07-29 七仓并入后）：Kernel / Agent / Core / Capabilities / Model /
Memory / UI 七个过渡仓**已全部并入 VelarOS-Platform 并 bundle 归档**，磁盘上不再存在；并仓时同步做了
**合包 + subpath 分区**改名（`agent-runtime` → `@velaros-ai/agent`、`browser-*` 四包 →
`@velaros-ai/browser` 的四个分区、`conversation-ui` → `@velaros-ai/ui/conversation`、`knowledge` /
`memory-adapter-kernel` → `@velaros-ai/memory` 的 subpath、`kernel-protocol` →
`@velaros-ai/kernel/contracts/protocol`；全表见 [ecosystem-repo-topology.md](./ecosystem-repo-topology.md) §2）。
**这些包不再各自发版，走 Platform 单版本火车**：一次架构判决常同时改契约、主干与能力包，逐包 semver
只会把它变成跨仓版本编舞。本仓（Desktop，未并入，终局归 velaros-apps）默认从 VelarOS-AI 组织的私有
GitHub Packages 按火车版本安装；`bun run link:local` 只用于显式的跨仓源码联调（链到
`../VelarOS-Platform`）。本仓 `packages/` 下只剩 `ipc` 与 `arch-guard-velaros`。

[`workstreams.json`](../workstreams.json) 的簇名（kernel / memory / browser / ui / workbench /
desktop / infra）**只用于本仓提交纪律**：前五簇在本仓 glob 为空（零源码），实际拦截的是 `desktop`
与 `infra` 两簇；跨簇即红的机械门不变。

默认开发、测试与构建均消费版本化 dist；跨包消费禁止 src 深路径 import。需要同时改 Desktop 与 Platform 时，
先在 Platform 构建，再运行 `bun run link:local` 显式切换为本地链接。

Model 的 renderer/browser 面由 `@velaros-ai/model/contracts` 与
`@velaros-ai/model/catalog` 显式组成；Electron main 才能使用
`@velaros-ai/model/node`。默认门禁会把两个 browser 子入口一起真实打包，并拒绝
任何 `node:*` 传递依赖，以及 renderer 对根入口或其他子路径的导入。

Capabilities 包采用显式的跨环境入口。renderer、`apps/desktop/src/shared` 与 renderer IPC
必须从 `@velaros-ai/project/contracts`、`@velaros-ai/browser/core/contracts`、
`@velaros-ai/system/contracts` 读取类型和纯 helper；系统路径兼容逻辑使用
`@velaros-ai/system/platform-compatibility`。这些区域不得导入三个包的 Node-capable
根入口，架构门禁会直接拒绝回退。Electron main 按需使用根入口完成宿主装配。

Memory 与 Knowledge 同样把跨进程 DTO 放在
`@velaros-ai/memory/contracts`、`@velaros-ai/memory/knowledge/contracts`；renderer 和 renderer
IPC 不得依赖会加载存储、向量库或 Node 内建模块的根入口。

## Tools

`apps/desktop/src/main/tools/ToolCollections.ts` 维护 Desktop 已知类别与产品专属工具。Project、Development、System、Browser、Game 等能力包通过 Mod Loader 的同一份 surface snapshot 贡献工具和类别；Desktop 不复制它们的实现或白名单。generic 工具实体位于 `@velaros-ai/agent` 的 `src/tool-library/**`，只有 richOutput、widget、通知、桌宠等宿主专属能力定义在 main collection。新增工具时：

1. 在拥有该职责的能力包实现工具，并从对应 Mod manifest 贡献；仅产品专属能力进入 main collection。
2. 新类别加入 `ToolCollectionsByCategory`，工具名由 Mod surface 自动投影。
3. 更新角色可见性、renderer rendering 和 check 链。

工具执行策略在 `@velaros-ai/agent` 的 `src/tools/**`；不要把 policy 再塞回 main。

## Agent

`AgentRunner` 只保留宿主编排：

- role/profile 解析
- `RunContext` / `ToolContext` 装配
- solo/query 入口调用
- execution 协调

通用 turn loop、stream consumer、history、prompt state、reminders、coding memory、tool executor 都应留在 `@velaros-ai/agent`（`../VelarOS-Platform/packages/agent`）。

## Storage

`apps/desktop/src/main/storage/core/**` 只放数据库、路径、HTTP、shell env、singleton 等基础设施。Feature storage 跟随 feature 或 package 归属：workspace storage 在 `apps/desktop/src/main/workspace/storage/**`，memory/knowledge storage 由已发布的 `@velaros-ai/memory` 与 `@velaros-ai/memory/knowledge` 包提供；Desktop 只保留宿主接线。

## Shared

`apps/desktop/src/shared/**` 和 `@velaros-ai/core`（Platform `packages/core/**`）只放跨端/跨包共享的类型、常量、错误、日志和纯工具，不能依赖 main、renderer 或 Electron。
