# Storage 与基础设施

聊天持久化只支持当前 `CHAT_STORAGE_FORMAT_VERSION`。历史格式由启动期下载的签名 WASM 在本地 staging 中转换，主存储代码不保留历史解析分支；失败数据进入备份并以 `migration-failed` folder 状态留在当前 UI。完整协议见 [chat-storage-migrations.md](../chat-storage-migrations.md)。

## 模块范围

- 代码目录：`src/main/storage/core/**`、`src/main/storage/migrations/**`、各 feature 自有 storage 目录、以及拥有独立 runtime 的 packages。
- 上游：domain、services、runtime factory
- 下游：文件系统、SQLite、LanceDB、shell、平台命令

## 职责

- 提供底层数据读写。
- 管理 core path/database/http/shell 基础设施、storage migration、config store、chat state/payload store、workspace git/command、system command/process/project/log store，以及 memory/knowledge package storage。
- 负责基础转换和平台适配。
- 通过 helper 封装可复用的底层算法。

## 不负责

- repository/store 不承载业务策略。
- storage 不依赖 service 或 tool。
- storage 不直接构建 prompt 或 renderer 状态。
- storage 不隐藏全局业务入口。

## 入口文件

- `src/main/storage/core/**`
- `src/main/storage/migrations/**`
- `src/main/config/{Store,Schema,Normalizer}.ts`
- `src/main/storage/chat/{StateStore,PayloadStore,ActiveContextStore,ContextRetrievalIndexStore}.ts`
- `src/main/workspace/storage/**`
- `src/main/system/storage/**`
- `src/main/execution/devWorkbench/{RunStore,RuntimeWorkspace,TargetWorkspace}.ts`
- `packages/memory/src/**`

## 主流程示例

```text
MemoryDomainService
  -> packages/memory Runtime
  -> SQLite / LanceDB / EmbeddingService
```

```text
WorkspaceDomainService
  -> WorkspaceKernelRegistry
  -> @velaros/workspace kernel
  -> filesystem / plugins / transaction preview cache
```

```text
WorkspaceDomainService
  -> GitStore
  -> CommandRunner / GitParser / LineStats / FileActions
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
- workspace 文件读写/search/symbols 已由 `@velaros/workspace` kernel 承担；Desktop storage 只保留 Git、命令、路径和 preview/cache 等宿主能力。

## 扩展点

- 新增持久化表：schema、migration、repository、domain 顺序推进。
- 新增 workspace 基础能力：优先判断属于 `@velaros/workspace` kernel 还是 Desktop 宿主 storage；Desktop 侧 store/helper 先实现，domain 再暴露业务语义。
- 新增平台命令：system/workspace command runner 统一封装；workspace Git 命令执行优先扩展 `src/main/workspace/storage/git/**`。
- 新增 workspace Git line stats 或文件 stage/unstage/discard 行为：优先扩展 `LineStats.ts`、`FileActions.ts` 或 `Store.ts`，保持 `GitStore` façade 稳定。
- 新增 config 字段：先同步 `src/main/config/Schema.ts` 和 shared config 类型，再扩展 `ConfigStoreNormalizer`，保持 `ConfigStore` 只做持久化 façade。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 常见风险

- 在 repository 中做业务过滤，导致 domain 策略失效。
- migration 与 config schema 或 repository 字段不同步。
- helper 变成跨层万能工具。

## 文档同步触发点

修改 schema、migration、repository/store 语义、路径策略、命令执行或底层 helper 行为时，同步本文档和对应 domain 模块文档。
