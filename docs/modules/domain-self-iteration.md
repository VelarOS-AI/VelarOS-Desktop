# Self Iteration

## 模块范围

- Main domain/service/runtime/storage：`src/main/selfIteration/**`
- Target inspector package：`packages/agent-runtime/src/self/**`
- System tools：`packages/system-tools/src/SelfIteration.ts`
- 外部任务契约草稿：`scripts/self-iteration/task-schema.mjs`
- 相关测试：`src/test/domain/selfIteration/**`、`src/test/tools/collections/SystemSelfIterationTools.test.ts`、`src/test/renderer/features/devConsole/**`

## 职责

- 管理自迭代 run、target process、target workspace 和诊断。
- 提供 self-iteration service 和 IPC。
- 为系统工具提供 developer-context gated 的 target 控制能力。
- 固定外部 AI 调内部 AI 的任务 request / result / evidence schema，供后续 gateway、CLI、MCP/tool 和 Dev Console 复用。
- 明确外部 AI 是开发者 / 老师，内部 AI 是被观察、被评估、被优化的 VelarOS 产品能力；本模块提供观测、证据和受控执行边界，不把内部 AI 升级成无监督的自驱开发者。
- 涉及修改 VelarOS 自身代码时，继续通过 target workspace/worktree 隔离执行，再由质量门禁和 promotion 决定是否合回源工作区。
- 为 Dev Console 提供 workspace 级 run 观测视图：外部 AI 通过 gateway 创建的 `gateway:<taskId>` 会话，也应能在同一 workspace 的观测台中被看到、检查、打断和补充消息。
- Dev Console 可展示外部任务 decision 和 repair request 调试入口，但不直接接管外部任务调度。

## 不负责

- 不直接修改 agent loop。
- 不绕过显式人工确认把宿主消息发给分身。
- 不管理普通 workspace domain 的文件写入规则。
- 不把 Dev Console 当作任务调度器；Dev Console 只做外部任务观测、debug chat、打断和补充消息。
- 不让 Dev Console 的本地聊天 runtime 自动改写外部 run 状态；外部任务的状态、事件和证据应由 gateway / 内部 runner 写入账本。
- 不做无外部 AI / 人类开发者监督的长期自触发、自 promotion 或自我改写主线。

## 入口文件

- `src/main/selfIteration/Domain.ts`
- `src/main/selfIteration/Service.ts`
- `src/main/selfIteration/Runtime.ts`
- `src/main/selfIteration/RuntimeProcess.ts`
- `src/main/selfIteration/RuntimeWorkspace.ts`
- `src/main/selfIteration/RunStore.ts`
- `src/main/selfIteration/TargetProcess.ts`
- `src/main/selfIteration/TargetWorkspace.ts`
- `src/main/selfIteration/AppTaskServer.ts`
- `src/main/selfIteration/InternalRunner.ts`
- `src/main/selfIteration/TaskArtifactStore.ts`
- `src/main/selfIteration/TaskGateway.ts`
- `packages/agent-runtime/src/self/target-inspector.ts`
- `scripts/self-iteration/task-schema.mjs`
- `scripts/self-iteration/task-client.mjs`
- `scripts/self-iteration/task-gateway.mjs`
- `scripts/self-iteration/task-server.mjs`

## 测试锚点

- `src/test/domain/selfIteration/SelfIterationDomainService.test.ts`
- `src/test/domain/selfIteration/SelfIterationTaskGateway.test.ts`
- `src/test/tools/collections/SystemSelfIterationTools.test.ts`
- `src/test/renderer/features/devConsole/**`
- `bun run self-iteration:task-schema`
- `bun run self-iteration:task-plan`
- `bun run self-iteration:task-dispatch`
- `bun run self-iteration:task-client`
- `bun run self-iteration:task-client -- observe --workspace-root <path> --task-id <id>`
- `bun run self-iteration:task-client -- repair --workspace-root <path> --task-id <id>`
- app IPC：`selfIteration.executeSelfIterationTaskRun`
- app HTTP：`POST /tasks/execute`、`GET /tasks/latest`、`GET /tasks/:taskId`、`POST /runs/events`、`POST /runs/abort`
- `bun run self-iteration:task-run`
- `bun run self-iteration:task-status`
- `bun run self-iteration:task-server -- --smoke`
