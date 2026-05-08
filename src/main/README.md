# src/main 目录地图

`src/main` 是 Electron 主进程，也是后端运行时。阅读时可以先按下面的执行顺序走，不必从几百个文件里硬找入口。

## 启动主线

1. `index.ts` 只做入口装载，然后调用 `MainProcessBootstrap.start()`。
2. `bootstrap/MainProcessBootstrap.ts` 接管 Electron 生命周期：配置路径/日志/调试端口，等待 `app.whenReady()`，注册 IPC，创建主窗口和 Workbench 窗口。
3. `bootstrap/MainProcessComposition.ts` 负责依赖组装：创建 store/helper/domain/service/runtime。
4. `bootstrap/MainProcessServices.ts` 负责服务生命周期：`warmup()` 预热，`registerHandlers()` 注册 IPC，`dispose()` 释放资源。
5. `bootstrap/runtime/*` 是各领域运行时工厂：workspace、system、memory、knowledge、self-iteration、execution。

## 聊天与执行流程

1. Renderer 通过 `ipc/*IpcAdapter.ts` 进入主进程。
2. `services/chat/ChatService.ts` 接收聊天/中断/输入/确认请求。
3. `services/chat/utils/ChatExecutionCoordinator.ts` 根据系统配置选择 solo 或 team。
4. `domain/execution/ExecutionService.ts` 创建执行记录、管理状态机、处理 abort/input/confirmation，并把事件写回 stream。
5. Solo 模式走 `services/solo/SoloExecutionService.ts`，再进入 `agent/AgentRunner.ts`。
6. Team 模式走 `services/team/TeamExecutionService.ts`，先分类意图和生成计划，再按依赖顺序调度 worker 节点。
7. LLM 调用工具时进入 `agent/ToolExecutor.ts`，由 `tools/ToolRegistry.ts` 查找工具并执行。

## 主要分层

- `agent/`：Agent loop、角色、提示词、工具执行编排。
- `bootstrap/`：主进程启动、依赖组装和 runtime 工厂。
- `domain/`：领域服务，维护执行、工作区、系统、知识、记忆等核心状态。
- `events/`：执行事件总线，把 agent/state/debug 事件统一转发给 renderer。
- `infrastructure/`：对浏览器、Electron 等外部运行时的封装。
- `ipc/`：Electron IPC 适配器，只做注册和参数转发。
- `model/`：模型供应商适配器。
- `services/`：面向 IPC/UI 的应用服务，组合 domain 和 runtime 能力。
- `storage/`：文件、数据库、命令、Git、向量索引等 I/O 实现。
- `tools/`：内置工具定义、工具集合、权限和执行上下文。

## 阅读建议

先看 `bootstrap/` 理清对象怎么被创建，再看 `services/chat` 和 `domain/execution` 理清一次用户请求怎么执行。底层 `storage/` 和 `tools/collections/` 文件很多，通常只在追某个具体工具或 I/O 行为时再深入。
