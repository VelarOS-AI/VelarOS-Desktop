import type { PersistedConfigStoreInput } from '../Schema'

/**
 * 迁移可以读的**环境事实**。
 *
 * 有些搬迁的正确答案不在 settings.json 里：默认权威后端从树翻成文件时，「这台机器上有没有
 * 树记忆」决定了该不该把用户钉回树，而那件事只有磁盘知道。把它做成**注入的惰性读数**而不是
 * 让迁移自己去读盘，是为了保住铁律 1：迁移仍然是 `(store, facts) => store` 的纯函数，
 * IO 归宿主，测试给假事实即可枚举全部分支。
 *
 * 惰性（函数而非值）也是刻意的：游标已经推过的启动路径一次都不该去开数据库。
 */
export interface ConfigMigrationEnvironment {
  /** 磁盘上是否已有树后端（`memory-tree`）的记忆数据。 */
  hasLegacyMemoryTreeData: () => boolean
}

/**
 * settings.json 的一次性迁移。
 *
 * 与 `storage/migrations`（sqlite DDL）同惯例、不同介质：编号 001 起唯一且连续，
 * 由 `check:migrations` 机械把守；执行游标是 `configSchemaVersion` 而不是一张表。
 *
 * 三条铁律：
 *  1. **纯函数**：拿到解析后的持久化对象 + 宿主给的环境事实，返回新对象，自己不做 IO、
 *     不读 Electron。
 *  2. **幂等**：同一份输入跑两遍结果一致——游标写坏 / 崩在写盘前都不能造成二次伤害。
 *  3. **只增不毁**：迁移可以搬、可以补默认，**不许静默删用户数据**（呼应蓝图 §3.7 与全局安全规则）。
 *     确实要删的，走「导出后删除」的显式用户动作，不进这条自动化车道。
 */
export interface ConfigMigration {
  /** 版本号：001 起连续递增，与文件名前缀一致。 */
  version: number
  /** 机器可读短名，用于日志。 */
  name: string
  migrate: (
    store: PersistedConfigStoreInput,
    environment: ConfigMigrationEnvironment
  ) => PersistedConfigStoreInput
}
