# Storage 与基础设施

当前从测试版 v1 存储基线开始：SQLite 开发期迁移已压缩成一个完整初始 schema，聊天会话使用稳定的 `manifest.json`。详见 [storage-schema.md](../storage-schema.md)。

## 模块范围

- 账号路由缓存、设备凭据与同机绑定：`platform/account/impl/CloudRoutingManifestStore.ts`、`CloudAccountTokenStore.ts`、`SharedCloudAccountStore.ts`。组合根显式注入文件位置、加密后端和设备读取，纯格式校验归账号工具。
- 新存储基础入口：`src/main/platform/storage/`；进程组装在 `src/main/platform/bootstrap/storage.ts`。
- 代码目录：`src/main/platform/storage/**`、`src/main/platform/storage/migrations/**`、各 feature 自有 storage 目录、以及拥有独立 runtime 的 packages。
- 上游：domain、services、runtime factory
- 下游：文件系统、SQLite、LanceDB、shell、平台命令

## 职责

- 提供底层数据读写。
- 管理路径、数据库、凭据、快照队列、项目容器目录与存储迁移，以及各领域的持久化。HTTP 适配独立在 `platform/network/`；登录环境使用当前 shell 包的 `createShellEnvironment`，应用组合根在 `platform/bootstrap/shell.ts` 持有实例。
- 负责基础转换和平台适配。
- 基础锁、原子持久化、迁移事务和按键串行使用 Core；项目临时 index 与补丁目录在 `src/mods/project/main/storage/temporaryDirectory.ts` 持有，文件系统操作归对应领域。

## 不负责

- repository/store 不承载业务策略。
- storage 不依赖 service 或 tool。
- storage 不直接构建 prompt 或 renderer 状态。
- storage 不隐藏全局业务入口。

## 入口文件

- `src/main/platform/storage/**`；目录创建 IPC 经 `platform/storage/ipc.ts` 独立装配。
- `src/main/platform/storage/migrations/**`
- `src/main/platform/config/`
- `src/main/platform/application/state/{ChatStateStore,ChatPayloadStore,ChatFolderRegistryStore}.ts`
- `src/mods/project/main/storage/**`
- `src/mods/system/main/storage/**`
- `src/mods/project/main/RuntimeWorkspaceStore.ts`（沙箱运行时工作区存储）
- `../VelarOS-Platform/packages/memory/src/**`（含 `knowledge/` 分区）

## 主流程示例

```text
MemoryDomainService
  -> @velaros-ai/memory / @velaros-ai/memory/knowledge Runtime
  -> SQLite / LanceDB / EmbeddingService
```

```text
WorkspaceDomainService
  -> ProjectKernelRegistry
  -> @velaros-ai/project kernel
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
  -> ConfigNormalizer
  -> Core 原子 JSON 写入 / persisted config schema
```

## 当前重点

- 数据根由独立 `run/velaros-lock.sqlite` 的排他事务互斥。该文件保持稳定，不删除或替换；连接关闭和进程退出自动释放操作系统锁。`velaros.lock` 只存本次 owner 元数据，未知持锁者也拒绝启动。锁元数据只用于诊断。共享锁生命周期由 Core `utils/ExclusiveSqliteLock` 管理，Desktop 注入零等待原生 SQLite 连接。
- 数据库连接由新存储模块延迟持有，初始化失败回收连接；关闭后拒绝新访问，关闭失败保留引用供重试。主窗口完成退出落盘后先关闭数据库、再释放目录锁。
- Core 迁移器把本次所有 SQL 与版本记录置于同一事务，失败回滚整批变更。Desktop 在事务前以 VACUUM INTO 创建包含 WAL 已提交内容的备份，原子发布后保留最近两份。备份失败中止迁移并保留已有备份。
- 本地凭据格式与提示键由 Desktop 持有；Core FileSecretBox 负责 AES-256-GCM 和密钥读取，FilePersistence.writeFileOnceSync 完整写入临时文件后以不覆盖目标的方式发布，竞争创建者读取同一份正式密钥。
- 格式标记先评估再开放写入，提交前重新检查，损坏或高代际结果在实例内持续阻止写入；原子提交失败会中止启动。
- Knowledge 同步只在扫描与读取完整成功后删除确认缺失文档；目录暂不可达、文件读取失败、删除失败不记录成功 TTL，同工作区并行同步合并。

- 聊天 `ChatStateStore`、`ChatPayloadStore`、`ChatFolderRegistryStore` 使用快照写入队列，借助 Core 按键串行队列协调异步快照与退出时的同步保存：先异步暂存，同步提交段内发布文件并执行 GC；同步保存成功后，旧的在途和排队快照失效。该机制保证单进程写入顺序，多文件提交不具备断电事务语义。`SnapshotWriteBatchApi` 只暴露准备计划；发布与清理由队列持有，业务调用方无法直接提交。
- `StateStore.saveSession` / `saveSessionSync` 返回实际提交回执：`true` 为已提交或盘面内容一致，`false` 为输入拒绝或被更新的同步快照替代。恢复日志只能在成功保存对应投影后推进确认位置。
- Payload 读改写遇到同步保存会重新读取盘面、重算合并，保留在途工具结果；回调仅做数据转换。并行准备全部结束后才清理暂存文件，失败不能发布部分准备结果。
- 删除成员前先调用 State/Payload 的 `closeSessionWrites` 并等待恢复写入源一起排空，再移除成员目录。关闭同步封闭该 sessionId、取消在途和排队快照；工具读改写不能再重算，迟到的同步写被拒绝。关闭标记只在本进程保留，该会话 ID 不复用，其他会话照常保存。
- 定时任务和建议任务由任务 owner 在最终 transcript 与运行状态保存后确认本轮恢复回执，并在确认结束后释放运行互斥；写入失败保留日志。本轮回执只确认本轮终态，不能跨过旧轮未确认区间。删除定时任务先取消并排空运行，再关闭对应日志和删除任务；显式重新创建同 ID 任务后才重新开放写入。
- Knowledge 的 LanceDB profile/vector 存储由 `@velaros-ai/memory/knowledge` 独立拥有；Desktop 只注入路径、数据库、HTTP 和 embedding request factory。
- v1 发布后不再改写基线；新增 migration 从 v2 开始追加，并按当前 schema 和 repository 语义推进。
- workspace 文件读写/search/symbols 已由 `@velaros-ai/project` kernel 承担；Desktop storage 只保留 Git、命令、路径和 preview/cache 等宿主能力。

## 扩展点

- 新增持久化表：schema、migration、repository、domain 顺序推进。
- 新增 workspace 基础能力：优先判断属于 `@velaros-ai/project` kernel 还是 Desktop 宿主 storage；Desktop 侧 store/helper 先实现，domain 再暴露业务语义。
- 新增平台命令：system/workspace command runner 统一封装；workspace Git 命令执行优先扩展 `src/mods/project/main/storage/git/**`。
- 新增 workspace Git line stats 或文件 stage/unstage/discard 行为：优先扩展 `LineStats.ts`、`FileActions.ts` 或 `Store.ts`，保持 `GitStore` façade 稳定。
- 新增 config 字段：先同步 `src/main/platform/config/schema.ts` 和 shared config 类型，再扩展 `ConfigNormalizer`，由 `bootstrap/configuration.ts` 注入宿主环境与路径，`ConfigStore` 使用 Core 原子 JSON 写入。损坏文件先备份再恢复，IO 与目录解析错误保留原文件并向上报告。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 常见风险

- 在 repository 中做业务过滤，导致 domain 策略失效。
- migration 与 config schema 或 repository 字段不同步。
- helper 变成跨层万能工具。

## 文档同步触发点

修改 schema、migration、repository/store 语义、路径策略、命令执行或底层 helper 行为时，同步本文档和对应 domain 模块文档。
