# Self Iteration

## 模块范围

- Main domain/service/runtime/storage：`src/main/selfIteration/**`
- Target inspector package：`packages/agent-runtime/src/self/**`
- System tools：`packages/system-tools/src/SelfIteration.ts`
- 相关测试：`src/test/domain/selfIteration/**`、`src/test/tools/collections/SystemSelfIterationTools.test.ts`、`src/test/renderer/features/devConsole/**`

## 职责

- 管理自迭代 run、target process、target workspace 和诊断。
- 提供 self-iteration service 和 IPC。
- 为系统工具提供 developer-context gated 的 target 控制能力。

## 不负责

- 不直接修改 agent loop。
- 不绕过显式人工确认把宿主消息发给分身。
- 不管理普通 workspace domain 的文件写入规则。

## 入口文件

- `src/main/selfIteration/Domain.ts`
- `src/main/selfIteration/Service.ts`
- `src/main/selfIteration/Runtime.ts`
- `src/main/selfIteration/RuntimeProcess.ts`
- `src/main/selfIteration/RuntimeWorkspace.ts`
- `src/main/selfIteration/RunStore.ts`
- `src/main/selfIteration/TargetProcess.ts`
- `src/main/selfIteration/TargetWorkspace.ts`
- `packages/agent-runtime/src/self/target-inspector.ts`

## 测试锚点

- `src/test/domain/selfIteration/SelfIterationDomainService.test.ts`
- `src/test/tools/collections/SystemSelfIterationTools.test.ts`
- `src/test/renderer/features/devConsole/**`
