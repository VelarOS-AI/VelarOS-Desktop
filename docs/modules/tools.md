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

## 工具说明规范

面向模型的 `description` 必须像操作手册，而不是宣传文案。Workspace kernel 工具当前使用统一结构：

```text
用途
适合
不适合/禁止
用法
示例
注意（可选）
```

新增或修改工具说明时遵守这些规则：

- 先说明工具的主要副作用和返回值边界。
- 明确什么时候应该用，什么时候不应该用或禁止用。
- 写出关键参数如何组合，尤其是互斥字段、必填上界和 revision/transactionId 这类状态字段。
- 至少给一个贴近真实调用的例子。
- 不要在描述里制造全局默认偏好；只在上下文条件满足时给选择建议。

Workspace 编辑工具有一条额外约束：只有当模型明确知道其他项目线程、session 线程或 team worker 可能同时修改同一文件时，才优先选择 `oldText`、`anchorText`、符号名、import 语义、`append_text` / `prepend_text` 这类排队后更容易安全重放的操作。如果只是当前模型自己在改，优先选择最贴合语义、最容易审 diff 的工具。

## 测试锚点

- `src/test/tools/ToolCollections.test.ts`
- `src/test/tools/ToolRegistry.test.ts`
- `src/test/tools/collections/**`
- `src/test/main/agent/ToolExecutor.test.ts`

## 常见风险

- 只新增工具但忘记角色白名单，导致模型看不到工具。
- 改工具名但忘记 renderer tool rendering。
- 把可复用业务逻辑写进 `execute`，导致 team-agent、IPC 或 UI 无法复用。
