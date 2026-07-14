# 存储基线与迁移

## 测试版基线

测试版发布前没有需要保留的生产数据，因此开发期的 SQLite v1–v9 链与聊天 v6 协议不进入正式发布。当前代码从一个新的 v1 基线开始：

- SQLite：`src/main/storage/migrations/Migration001Initial.ts` 一次创建当前完整 schema。
- 记忆树：`src/main/storage/schema/MemoryTreeSchema.ts` 是 v1 基线的领域 schema 片段，不是另一条迁移链。
- 聊天：`storage/chat/folders.json` 保存 folder 注册表，每个成员会话使用 `sessions/<id>/archive/manifest.json`，manifest schema 为 v1。
- 向量、FTS、执行日志和上下文回放都是本地派生或历史数据，本次基线重置不保留。

这次重置是发布前的一次性仓库整理，不在运行时保留“识别开发版并删数据”的长期分支。

## 正式迁移规则

从测试版开始：

1. v1 基线一旦发布就不再修改；新结构只能追加 v2、v3 等新迁移。
2. `StorageMigrations` 数组顺序就是执行顺序，版本号必须唯一、连续且单调递增。
3. 业务 repository 只面向当前 schema，不在读路径中增加历史字段或历史 manifest 的解析分支。
4. 破坏性迁移必须在发布前明确数据边界、回滚/备份策略和失败行为，不再预先建设一套未被真实版本使用的远程迁移协议。
5. 迁移 SQL 和 `schema_migrations` 记录必须在同一个 SQLite 事务内提交。

## 检查

- `bun run scripts:run check:migrations`
- 用空 SQLite 执行 v1 基线后运行 `PRAGMA foreign_key_check` 和 `PRAGMA integrity_check`。
- 发布后的新迁移还必须验证“从上一个正式版本升级”，不能只验证空库。
