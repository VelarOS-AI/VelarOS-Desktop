# 工具系统

## 模块范围

- 代码目录：`src/main/tools/**`
- 上游：`AgentRunner`、`ToolExecutor`、角色策略
- 下游：domain/service/runtime facade
- 相关测试：`src/test/tools/**`

## 职责

- 定义 LLM 可见工具 schema、描述、权限、可用性和并发安全。
- 按分类注册内建工具。
- 将 `VelaTool` 转换成 AI SDK tool。
- 根据角色、配置、session、权限过滤可见工具。

## 不负责

- 工具不持有长期业务状态。
- 工具不直接拼 SQL。
- 工具不实现复杂业务策略。
- 工具不直接越过 domain/storage 边界读写底层状态。

## 入口文件

- `ToolBootstrap.ts`
- `ToolRegistry.ts`
- `ToolTypes.ts`
- `ToolCatalog.ts`
- `ToolCollections.ts`
- `providers/BuiltinToolProvider.ts`
- `collections/**`
- `utils/ToolRegistryHelper.ts`
- `utils/ToolAccessPolicy.ts`

## 注册流程

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinToolProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

## 可见性流程

```text
ToolRegistry.toAiTools(ctx, allowList)
  -> ToolRegistryHelper.listAvailableEntries()
  -> category available
  -> system config enabled
  -> role / profile allow list
  -> granted permissions
  -> tool.isAvailable(ctx)
```

## 当前重点

- `BrowserTools.ts` 文件过大，后续应按 navigation、inspection、interaction、artifact、recipe 拆分。
- `SystemTools.ts`、`CodingTools.ts`、`RichOutputTools.ts` 也应逐步按工具族拆分。
- 工具迁移时保留 `ToolCollectionsByCategory` 作为外部注册契约。

## 扩展点

- 新增工具：定义 schema、权限、category、renderer rendering、角色可见性和测试。
- 新增分类：改 `ToolCatalog`、`ToolCollections`、角色策略和可见性测试。
- 新增权限：同步 `ToolTypes`、permission policy、UI 展示。

## 测试锚点

- `src/test/tools/ToolCollections.test.ts`
- `src/test/tools/ToolRegistry.test.ts`
- `src/test/tools/utils/ToolRegistryHelper.test.ts`
- `src/test/tools/utils/ToolAccessPolicy.test.ts`
- `src/test/tools/collections/**`

## 常见风险

- 只新增工具但忘记角色白名单，导致模型看不到工具。
- 改工具名但忘记 renderer tool rendering。
- 把可复用业务逻辑写进 `execute`，后续 team-agent、IPC 或 UI 无法复用。

## 文档同步触发点

新增、删除、重命名工具、分类、权限、可见性规则或工具集合拆分时，同步本文档和 [../architecture-map.md](../architecture-map.md)。

