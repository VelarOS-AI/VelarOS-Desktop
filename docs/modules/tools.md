# 工具系统

## 模块范围

- Main 注册与本地工具：`src/main/tools/**`
- 通用工具策略：`packages/agent-runtime/src/tools/**`
- Browser 工具：`packages/browser-tools/src/**`
- Workspace 工具：`packages/workspace-tools/src/**`
- System 工具：`packages/system-tools/src/**`
- Memory / Knowledge 工具：`packages/memory-knowledge/src/**`
- Office 工具：`packages/office-tools/src/**`

## 职责

- 定义 LLM 可见工具 schema、描述、权限、可用性和并发安全。
- 按分类注册内建工具。
- 将 `VelaTool` 转换成 AI SDK tool。
- 根据角色、配置、session、权限过滤可见工具。

## 入口文件

- `src/main/tools/ToolBootstrap.ts`
- `src/main/tools/ToolRegistry.ts`
- `src/main/tools/ToolCollections.ts`
- `src/main/tools/ToolTypes.ts`
- `src/main/tools/ToolContextTypes.ts`
- `packages/agent-runtime/src/tools/catalog.ts`
- `packages/agent-runtime/src/tools/registry.ts`
- `packages/agent-runtime/src/tools/ExecutionPolicy.ts`
- `packages/agent-runtime/src/tools/Executor.ts`

## 工具来源

| 分类 | 来源 |
| --- | --- |
| general / widget / rich output | `src/main/tools/collections/**` |
| browser | `packages/browser-tools/src/Collection.ts` |
| workspace inspect/edit/execute/refactor | `packages/workspace-tools/src/Collection.ts` |
| system-control | `packages/system-tools/src/Collection.ts` |
| memory / knowledge / recall | `packages/memory-knowledge/src/**Tools.ts` |
| office | `packages/office-tools/src/index.ts` |

## 注册流程

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

## 可见性流程

```text
ToolRegistry.toAiTools(ctx, allowList)
  -> registry helper
  -> category available
  -> system enabled
  -> role/profile allow list
  -> granted permissions
  -> tool.isAvailable(ctx)
```

## 扩展点

- 新增工具：在对应 package 或 main collection 定义 schema/execute/permission，并加入 `ToolCollectionsByCategory`。
- 新增分类：改 `packages/agent-runtime/src/tools/catalog.ts`、`ToolCollections.ts`、角色策略和测试。
- 新增工具上下文能力：改 `src/main/agent/context/ToolContext.ts` 和对应 `*Tools.ts` helper。

## 测试锚点

- `src/test/tools/ToolCollections.test.ts`
- `src/test/tools/ToolRegistry.test.ts`
- `src/test/tools/collections/**`
- `src/test/main/agent/ToolExecutor.test.ts`

## 常见风险

- 只新增工具但忘记角色白名单，导致模型看不到工具。
- 改工具名但忘记 renderer tool rendering。
- 把可复用业务逻辑写进 `execute`，导致 team-agent、IPC 或 UI 无法复用。

