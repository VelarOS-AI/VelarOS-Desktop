# 工程组织说明

> 本文说明当前代码归属。重生批次后，代码分成两半：Electron 宿主壳 `apps/desktop/src/**`（批 0b 由旧 `src/` 平移而来）与可独立安装、host 无关的 `packages/**` 簇。旧的 `services/domain/infrastructure` 大目录早已收敛为按能力聚合的 `apps/desktop/src/main/*`，九大装配件 + 32 个 generic 工具实体已吸收进 `@velaros-ai/agent-runtime`。簇边界与并行防踩踏所有权见 [`workstreams.json`](../workstreams.json)（`git diff --cached --name-only` 机械门）。

## 总原则

- `apps/desktop/src/main/bootstrap/**` 只做对象图装配和生命周期（`Composition.ts` 270 行编排器 + `composition/<domain>.ts` 每域一装配文件）。
- `apps/desktop/src/main/{chat,config,knowledge,memory,model,system,tools,workspace}/**` 放 Electron main 侧应用 façade、IPC、runtime glue 和宿主上下文。
- `tools/agent-lab/**` 提供 Agent benchmark 练习场；`apps/desktop/src/main/hooks/**` 与 `scripts/tools/velar-hooks.mjs` 提供受控的 headless 驱动入口。它们是验证与控制面，不属于产品 Workbench 编辑器实现。
- 通用能力优先进入 `packages/*`，确保未来可以作为 npm 包独立安装；抽取即清扫（跨界过 [kernel-contract.md](./kernel-contract.md) §12 九条法），包外残留 = 污染区随壳整体摘除。
- `apps/desktop/src/main/agent/**` 保留宿主装配、角色、skills、ToolContext bridge；通用 loop、history、tool executor、prompt、team helper、dispatch、执行三件套放 `packages/agent-runtime`。
- 工具集合按真实能力来源聚合：generic 工具实体在 `packages/agent-runtime/src/tool-library/**`，main collection 只留装配壳与宿主专属工具。

## Bootstrap

适合：

- `Bootstrap.ts` / `Composition.ts` / `Services.ts`
- runtime/service/store/provider 装配
- warmup / register / dispose 编排

不适合：业务规则、SQL、工具定义、prompt 逻辑。

## IPC

- IPC channel 只在 `packages/ipc/src/channels.ts` 定义，并通过 `@velaros/ipc` 引用。
- Feature IPC 就地放在 `apps/desktop/src/main/*/Ipc.ts`；system 当前也收口在 `apps/desktop/src/main/system/Ipc.ts`。
- 通用基类是 `apps/desktop/src/main/ipc/Base.ts`，底层注册使用 `@electron-toolkit/typed-ipc`。
- preload 侧调用统一使用 `@electron-toolkit/preload`。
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
tools/agent-lab/
apps/desktop/src/main/hooks/
scripts/tools/velar-hooks.mjs
```

Agent Lab 负责可重复的场景与回归门；Hooks 负责在明确会话、权限和 Cloud 登录边界内驱动真实产品链路。
Workbench 产品代码已迁至 sibling 仓 `../VelarOS-Workbench`；Desktop 只在
`apps/desktop/src/main/workspace/project/**` 与聊天页 `features/codeViewer/**` 保留轻量项目面。

## Packages

包按终局分仓簇归属（簇 = [`workstreams.json`](../workstreams.json) 的目录镜像集合，终局分仓与拆仓触发见 [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)）：

| 包                               | 簇（终局仓） | 职责                                                                                        |
| -------------------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| `@velaros-ai/agent-runtime`         | kernel       | agent loop、history、prompt、执行三件套、dispatch、team、tool-library、tool executor policy |
| `@velaros-ai/kernel-protocol`       | kernel       | transport 无关内核契约：执行信封、契约租约、会话 entry 类型学、schema 快照、握手            |
| `@velaros-ai/model-runtime`         | model        | `/contracts` 类型、`/catalog` 纯目录查询与 Node 侧 model runtime                            |
| `@velaros-ai/workspace`             | capabilities | workspace 独立包；`/contracts` 浏览器契约 + 根能力 + `/agent` 可选适配                      |
| `@velaros-ai/system-tools`          | capabilities | system-control tools；`/contracts` 与 `/platform-compatibility` 可供 browser 使用            |
| `@velaros-ai/office-tools`          | capabilities | office/document tools                                                                       |
| `@velaros-ai/computer-tools`        | capabilities | 桌面控制（computer-use）工具（插件式，运行态门控）                                          |
| `@velaros-ai/computer-runtime`      | capabilities | 桌面控制运行时                                                                              |
| `@velaros-ai/cli`                   | capabilities | CLI 入口                                                                                    |
| `@velaros-ai/core`                  | kernel       | logger/error/types/shared utilities、ForgivingSchema                                        |
| `@velaros-ai/memory`                | memory       | `/contracts` 跨进程类型 + memory tree、storage、tools                                       |
| `@velaros-ai/knowledge`             | memory       | `/contracts` 跨进程类型 + knowledge 索引、检索与同步                                        |
| `@velaros-ai/memory-adapter-kernel` | memory       | 记忆库对 kernel 的接线（三端口：turn-recall / evidence / dream）                            |
| `@velaros-ai/browser-runtime`       | capabilities | Electron 内嵌 WebView browser session、脚本构建、artifact 管理                              |
| `@velaros-ai/browser-core`          | capabilities | `/contracts` 浏览器契约与纯 helper + Node 侧 CDP runtime、脚本 builder 族                    |
| `@velaros-ai/browser-tools`         | capabilities | browser LLM tools                                                                           |
| `@velaros-ai/browser-composition`   | capabilities | renderer 无关的浏览器组合协议                                                               |
| `@velaros-ai/workbench`             | workbench    | 独立 IDE 产品（编辑器 / git / 运行控制台 / AI 补全 / 行内评论 / 语言服务）                  |
| `@velaros-ai/ui`                    | ui           | 统一可组合组件库（双色种子 + 形态封闭零件）                                                 |
| `@velaros-ai/conversation-ui`       | ui           | 会话渲染门面（tool-render / stream / status / render-slots / i18n）                         |
| `@velaros/ipc`                   | desktop      | IPC channel 定义与 transport 适配                                                           |

**簇拆仓现状**（2026-07 单源硬切）：Core、Agent 与 Kernel 四包位于 VelarOS-Kernel；
Model Runtime 位于 VelarOS-Model；Workspace、Browser、System、Office、Computer 与 CLI 位于
VelarOS-Capabilities，其中每项仍保持独立包与独立版本；`ui` 簇（ui / conversation-ui）也已整体迁出。本仓默认从
VelarOS-AI 组织的私有 GitHub Packages 按 semver 安装；`bun run link:local` 只用于显式的跨仓源码联调。
`packages/` 目录下已不存在这些包源码。本文下方沿用 `packages/agent-runtime/**`
等相对路径描述这些包的内部结构，读到时按上表换算实际仓位置。本仓只保留 `ipc` 与
`arch-guard-velaros`；Memory 和 Workbench 均已迁至独立仓。

默认开发、测试与构建均消费版本化 dist；跨簇消费禁止 src 深路径 import。需要同时修改多个仓时，
先在各包仓构建，再运行 `bun run link:local` 显式切换为本地链接。

Model 的 renderer/browser 面由 `@velaros-ai/model-runtime/contracts` 与
`@velaros-ai/model-runtime/catalog` 显式组成；Electron main 才能使用
`@velaros-ai/model-runtime/node`。默认门禁会把两个 browser 子入口一起真实打包，并拒绝
任何 `node:*` 传递依赖，以及 renderer 对根入口或其他子路径的导入。

Capabilities 包采用显式的跨环境入口。renderer、`apps/desktop/src/shared` 与 renderer IPC
必须从 `@velaros-ai/workspace/contracts`、`@velaros-ai/browser-core/contracts`、
`@velaros-ai/system-tools/contracts` 读取类型和纯 helper；系统路径兼容逻辑使用
`@velaros-ai/system-tools/platform-compatibility`。这些区域不得导入三个包的 Node-capable
根入口，架构门禁会直接拒绝回退。Electron main 按需使用根入口完成宿主装配。

Memory 与 Knowledge 同样把跨进程 DTO 放在
`@velaros-ai/memory/contracts`、`@velaros-ai/knowledge/contracts`；renderer 和 renderer
IPC 不得依赖会加载存储、向量库或 Node 内建模块的根入口。

## Tools

`apps/desktop/src/main/tools/ToolCollections.ts` 是工具分类的唯一聚合点。generic 工具实体已入包 `packages/agent-runtime/src/tool-library/**`；main collection 壳从 `@velaros-ai/agent-runtime` 引入实体并按类别重组，只有宿主专属工具（CLI connectors、pet butler、code-intelligence 等）真正定义在 collection 里。新增工具时：

1. 在对应 package（首选 `tool-library` 或能力包）或 main collection 壳实现工具。
2. 加入 `ToolCollectionsByCategory`。
3. 更新角色可见性、renderer rendering 和 check 链。

工具执行策略在 `packages/agent-runtime/src/tools/**`；不要把 policy 再塞回 main。

## Agent

`AgentRunner` 只保留宿主编排：

- role/profile 解析
- `RunContext` / `ToolContext` 装配
- solo/query 入口调用
- execution 协调

通用 turn loop、stream consumer、history、prompt state、reminders、coding memory、tool executor 都应留在 `packages/agent-runtime`。

## Storage

`apps/desktop/src/main/storage/core/**` 只放数据库、路径、HTTP、shell env、singleton 等基础设施。Feature storage 跟随 feature 或 package 归属：workspace storage 在 `apps/desktop/src/main/workspace/storage/**`，memory/knowledge storage 由已发布的 `@velaros-ai/memory` 与 `@velaros-ai/knowledge` 包提供；Desktop 只保留宿主接线。

## Shared

`apps/desktop/src/shared/**` 和 `packages/core/**` 只放跨端/跨包共享的类型、常量、错误、日志和纯工具，不能依赖 main、renderer 或 Electron。
