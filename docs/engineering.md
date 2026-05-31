# 工程组织说明

> 本文说明当前代码归属。旧的 `src/main/services/**`、`src/main/domain/**`、`src/main/infrastructure/**` 已经收敛为按能力聚合的 `src/main/*` 和可独立安装的 `packages/*`。

## 总原则

- `src/main/bootstrap/**` 只做对象图装配和生命周期。
- `src/main/{chat,config,knowledge,memory,model,system,tools,workspace}/**` 放 Electron main 侧应用 façade、IPC、runtime glue 和宿主上下文。
- `src/main/execution/devWorkbench/**` 提供开发工作台运行/验证账本（文件态 `.velaros/agent-runs/`）与 session worktree 生命周期；外部 Agent 通过 `velaros agent` / `velaros quality` CLI 驱动质量门禁，不再使用 HTTP 网关或 aiManager 命名。
- 通用能力优先进入 `packages/*`，确保未来可以作为 npm 包独立安装。
- `src/main/agent/**` 保留宿主装配、角色、skills、ToolContext bridge；通用 loop、history、tool executor、prompt、team helper 放 `packages/agent-runtime`。
- 工具集合按真实能力来源聚合，不再为每个 package 留 main 桥接文件。

## Bootstrap

适合：

- `Bootstrap.ts` / `Composition.ts` / `Services.ts`
- runtime/service/store/provider 装配
- warmup / register / dispose 编排

不适合：业务规则、SQL、工具定义、prompt 逻辑。

## IPC

- IPC channel 只在 `packages/ipc/src/channels.ts` 定义，并通过 `@velaros/ipc` 引用。
- Feature IPC 就地放在 `src/main/*/Ipc.ts`；system 当前也收口在 `src/main/system/Ipc.ts`。
- 通用基类是 `src/main/ipc/Base.ts`，底层注册使用 `@electron-toolkit/typed-ipc`。
- preload 侧调用统一使用 `@electron-toolkit/preload`。
- 新增 IPC handler 不写进 service；service 只暴露可单测方法。
- preload 只做安全桥接，不承载业务规则。

## Main Feature Façade

按能力就地组织：

```text
src/main/chat/
src/main/config/
src/main/execution/
src/main/knowledge/
src/main/memory/
src/main/model/
src/main/system/
src/main/tools/
src/main/workspace/
```

适合：Electron/main 依赖注入、请求级编排、与 storage/runtime/package 组合。

不适合：可复用算法、模型 provider、browser session runtime、workspace tool schema、memory/knowledge domain 这类可独立成包的实现。

开发工作台：

```text
src/main/execution/devWorkbench/
src/renderer/src/features/devWorkbench/
```

提供 dev 会话下的完整聊天能力 + 轻量运行/验证账本。已移除 selfIteration / aiManager / AppTaskServer HTTP 网关；外部控制统一走 `velaros agent` / `velaros quality` CLI 与 `.velaros/agent-runs/` artifact 桥。

## Packages

当前主要包：

| 包                          | 职责                                                                        |
| --------------------------- | --------------------------------------------------------------------------- |
| `@velaros/agent-runtime`    | agent loop、history、prompt、execution helpers、tool executor、team helpers |
| `@velaros/model-runtime`    | model resolver、provider adapter、AirJelly gateway、embedding factory       |
| `@velaros/memory-knowledge` | memory/knowledge domain、storage、runtime、tools                            |
| `@velaros/browser-runtime`  | Electron browser session、脚本构建、artifact 管理                           |
| `@velaros/browser-tools`    | browser LLM tools                                                           |
| `@velarosDesktop workspace collection`  | workspace inspect/edit/execute/refactor tools                               |
| `@velaros/system-tools`     | system-control tools                                                        |
| `@velaros/office-tools`     | office/document tools                                                       |
| `@velaros/workspace`        | workspace kernel                                                            |
| `@velaros/core`             | logger/error/types/shared utilities                                         |

开发模式通过 vite alias 走 package 源码；测试通过根 `tsconfig.json` paths 走 package 源码。

## Tools

`src/main/tools/ToolCollections.ts` 是工具分类的唯一聚合点。新增工具时：

1. 在对应 package 或 main collection 实现工具。
2. 加入 `ToolCollectionsByCategory`。
3. 更新角色可见性、renderer rendering 和测试。

工具执行策略在 `packages/agent-runtime/src/tools/**`；不要把 policy 再塞回 main。

## Agent

`AgentRunner` 只保留宿主编排：

- role/profile 解析
- `RunContext` / `ToolContext` 装配
- solo/query 入口调用
- execution 协调

通用 turn loop、stream consumer、history、prompt state、reminders、coding memory、tool executor 都应留在 `packages/agent-runtime`。

## Storage

`src/main/storage/core/**` 只放数据库、路径、HTTP、shell env、singleton 等基础设施。Feature storage 跟随 feature 或 package 归属：workspace storage 在 `src/main/workspace/storage/**`，memory/knowledge storage 在 `packages/memory-knowledge`。

## Shared

`src/shared/**` 和 `packages/core/**` 只放跨端/跨包共享的类型、常量、错误、日志和纯工具，不能依赖 main、renderer 或 Electron。
