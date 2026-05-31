# 后端瘦身与架构升级计划

> 本文件记录当前后端重构主线。旧的 services/domain/infrastructure 大目录计划已经完成并退场；后续只记录还需要继续拆的真实大模块。

## 当前状态

main 已收敛为按能力聚合的 `src/main/*`，通用实现进入可独立安装的 `packages/*`：

- agent loop/history/prompt/tool executor/team helpers -> `packages/agent-runtime`
- model provider/resolver/AirJelly gateway -> `packages/model-runtime`
- memory/knowledge domain/storage/tools -> `packages/memory-knowledge`
- browser runtime -> `packages/browser-runtime`
- browser/workspace/system/office tools -> `packages/*-tools`

main 现在主要负责 Electron 宿主装配、IPC、feature façade 和 workspace/system 这类 desktop-bound 能力。`selfIteration` / `aiManager` / AppTaskServer 已清退；开发工作台位于 `src/main/execution/devWorkbench/**` 与 `features/devWorkbench`。

## 已完成

- 旧 `src/main/services/**`、`src/main/domain/**`、`src/main/infrastructure/browser/**`、`src/main/events/**` 退场。
- 旧 agent utils/prompts/reminders/roles 大量迁入 `packages/agent-runtime`。
- model provider 实现迁入 `packages/model-runtime`。
- memory/knowledge domain/storage/tools 迁入 `packages/memory-knowledge`。
- browser runtime 和 browser tools 分离到 `packages/browser-runtime` / `packages/browser-tools`。
- workspace/system/office 工具抽到对应 package。
- 每包一层的 main 桥接和纯转发 index 已清掉。

## 后续优先级

继续拆时只处理真实偏重模块，不再为了“少文件”机械拆：

1. `src/main/tools/ToolContextTypes.ts`：适合按 workspace/system/browser/execution/memory/governance API 类型分组，为 Capability Registry 铺路。
2. `src/main/execution/domain/ExecutionService.ts`：适合继续分离 source-session lifecycle、interaction handling、event projection 和 tool execution API。
3. `src/main/tools/ToolRegistry.ts` + `packages/agent-runtime/src/tools/**`：适合从 tool registry 继续演进 capability manifest、provider lifecycle、audit 和 policy decision。
4. `src/main/memory/Curation.ts`：适合继续抽出 curation planner / scoring / batching。
5. `src/main/system/domain/Project.ts`：适合抽出 project evidence / repo scoring / runtime summary。
6. `src/main/workspace/domain/Roots.ts`：适合抽出 root admission / browser-site context / cwd authorization。
7. `src/main/workspace/storage/commands/Runner.ts`：适合抽 command policy / streaming / journal integration。

## 不做

- 不再恢复 `src/main/services/**`、`src/main/domain/**` 这类大桶目录。
- 不为每个 package 增加 main 桥接文件。
- 不把只有一两个文件的工具拆成独立 npm 包。
- 不为了目录美观移动稳定代码。
- 不在 `devWorkbench` / AI manager 旧命名下新增现役执行、监督、质量或能力控制面；需要新增时落到 execution/tools/agent-runtime/capability 方向。

## 验收

- `bun run scripts:run typecheck:node`
- 相关 package typecheck
- `bun run scripts:run check:architecture`
- 对应目标测试
- 同步 `docs/modules/*` 和 `docs/architecture-map.md`
