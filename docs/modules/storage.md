# Storage 与基础设施

## 模块范围

- 代码目录：`src/main/storage/**`
- 上游：domain、services、runtime factory
- 下游：文件系统、SQLite、LanceDB、shell、平台命令
- 相关测试：`src/test/storage/**`

## 职责

- 提供底层数据读写。
- 管理 config、chat payload、memory/knowledge repository、vector store、workspace file/git/command、system store、migration。
- 负责基础转换和平台适配。
- 通过 helper 封装可复用的底层算法。

## 不负责

- repository/store 不承载业务策略。
- storage 不依赖 service 或 tool。
- storage 不直接构建 prompt 或 renderer 状态。
- storage 不隐藏全局业务入口。

## 入口文件

- `storage/core/**`
- `storage/config/**`
- `storage/chat/**`
- `storage/migrations/**`
- `storage/memory/**`
- `storage/knowledge/**`
- `storage/workspace/**`
- `storage/system/**`
- `storage/selfIteration/**`
- `storage/runtimeTarget/**`

## 主流程示例

```text
MemoryDomainService
  -> MemoryRepository / MemoryVectorStore
  -> Database / LanceDB / EmbeddingService
```

```text
WorkspaceDomainService
  -> WorkspaceFileStore
  -> WorkspaceFileSearchService / WorkspaceFileEditService
  -> WorkspacePathHelper / WorkspaceSearchHelper / WorkspaceEditHelper
  -> fs/promises
```

```text
WorkspaceDomainService
  -> WorkspaceGitStore
  -> WorkspaceGitCommandRunner / WorkspaceGitLineStatsService / WorkspaceGitFileActionService
  -> git CLI / shell environment
```

```text
ConfigService / runtime factories
  -> ConfigStore
  -> ConfigStoreNormalizer
  -> electron-store / persisted config schema
```

## 当前重点

- `MemoryVectorStore` 只维护当前 LanceDB memory vector schema，不再运行旧 archived 字段归一化。
- `MemoryVectorSchemaHelper` 只保留当前 scalar index descriptor 判断工具。
- storage migration 列表不保留已退场的旧 memory chunk FTS 清理迁移；新增 migration 时按当前 schema 和 repository 语义推进。

## 扩展点

- 新增持久化表：schema、migration、repository、domain 顺序推进。
- 新增 workspace 基础能力：store/helper 先实现，domain 再暴露业务语义。
- 新增平台命令：system/workspace command runner 统一封装；workspace Git 命令执行优先扩展 `WorkspaceGitCommandRunner`。
- 新增 workspace Git line stats 或文件 stage/unstage/discard 行为：优先扩展 `WorkspaceGitLineStatsService` 或 `WorkspaceGitFileActionService`，保持 `WorkspaceGitStore` façade 稳定。
- 新增 config 字段：先同步 `configSchemas.ts` 和 shared config 类型，再扩展 `ConfigStoreNormalizer`，保持 `ConfigStore` 只做持久化 façade。

## 测试锚点

- `src/test/storage/core/**`
- `src/test/storage/config/**`
- `src/test/storage/memory/**`
- `src/test/storage/workspace/**`
- `src/test/storage/system/**`
- `src/test/storage/selfIteration/**`

## 常见风险

- 在 repository 中做业务过滤，导致 domain 策略失效。
- migration 与 config schema 或 repository 字段不同步。
- helper 变成跨层万能工具。

## 文档同步触发点

修改 schema、migration、repository/store 语义、路径策略、命令执行或底层 helper 行为时，同步本文档和对应 domain 模块文档。
