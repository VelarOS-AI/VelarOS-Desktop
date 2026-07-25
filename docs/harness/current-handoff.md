# Current Handoff

## 当前架构状态

> 包位置提醒：Kernel（含 Core 与 Agent）、Capabilities（含 Workspace 与设备能力）、Model、
> Browser、UI、Memory / Knowledge 与 Workbench 均已拆到独立仓；
> Desktop 只通过私有 registry 的版本化包契约消费，不再拥有这些产品源码。

main 已从旧的 `services/domain/infrastructure` 大目录和多层桥接文件，收敛为按能力聚合的 `src/main/*` 加可独立安装的 `packages/*`：

- Agent loop / history / prompt / tool executor / team helpers：`packages/agent-runtime`
- Model provider / resolver / provider-script runtime：`packages/model-runtime`
- Memory / Knowledge / Adapter：`../VelarOS-Memory/packages/{memory,knowledge,memory-adapter-kernel}`
- Browser runtime：`packages/browser-runtime`
- Browser / Workspace / System / Office 工具：`packages/*-tools`
- Main 宿主装配和 Electron façade：`src/main/**`

## 已清理的桥接

以下 main 桥接/旧目录已经退场：

- `src/main/services/**`
- `src/main/domain/**`
- `src/main/infrastructure/browser/**`
- `src/main/events/**`
- `src/main/agent/utils/**`
- `src/main/agent/prompts/**`
- `src/main/agent/reminders/**`
- `src/main/agent/roles/**`
- `src/main/model/*Adapter.ts` 等 provider 实现
- `src/main/tools/ToolHelper.ts`
- `src/main/agent/context/index.ts`、`src/main/agent/runtime/index.ts` 等纯转发 index

## 当前主线入口

- 启动：`src/main/index.ts` -> `src/main/bootstrap/Bootstrap.ts` -> `src/main/bootstrap/Composition.ts`
- 聊天：`src/main/chat/Ipc.ts` -> `src/main/chat/Service.ts` -> `src/main/chat/ExecutionCoordinator.ts`
- Execution：`src/main/execution/Runtime.ts`、`src/main/execution/domain/ExecutionService.ts`
- Agent：`src/main/agent/AgentRunner.ts` + `packages/agent-runtime/src/agent/**`
- Tool registry：`src/main/tools/ToolCollections.ts`、`src/main/tools/ToolRegistry.ts`
- Workspace：`src/main/workspace/domain/**`、聊天页轻量项目面 `src/main/workspace/project/**`

## 仍偏重但不是桥接壳的文件

这些后续若继续拆，应按真实能力抽包或拆协作者：

- `apps/desktop/src/main/memory/**` 与 `apps/desktop/src/main/knowledge/**` 只保留宿主注入和 façade
- `src/main/tools/ToolContextTypes.ts`
- `src/main/system/domain/Project.ts`
- `src/main/workspace/domain/Roots.ts`
- `src/main/execution/domain/ExecutionService.ts`
- `src/main/workspace/storage/commands/Runner.ts`

## 最近验证

- `bun run scripts:run typecheck:node`
- `bun run --cwd ../VelarOS-Kernel/packages/agent-runtime typecheck`
- `bun run --cwd ../VelarOS-Kernel/packages/model-runtime typecheck`
- `bun run --cwd ../VelarOS-Memory check`
- `bun run scripts:run check:architecture`
- 目标测试：ToolExecutor、team、tool collections/schema 与 Memory 跨仓门禁等。

## 已知测试风险

完整测试里历史遗留的 `src/test/main/agent/utils/AgentContextHelper.test.ts` 有旧期望失败记录；不要把它当成本轮拆包新增问题，修它需要单独处理 workspace root admission / cwd mutation mock 语义。
