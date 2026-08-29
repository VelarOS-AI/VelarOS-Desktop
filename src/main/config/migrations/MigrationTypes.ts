import type { PersistedConfigStoreInput } from '../Schema'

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
  migrate: (store: PersistedConfigStoreInput) => PersistedConfigStoreInput
}
