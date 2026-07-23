/** 单个 SQLite 存储迁移定义。 */
export interface StorageMigration {
  /** 单调递增版本号，写入 schema_migrations 后不再重复执行。 */
  version: number
  /** 便于日志和诊断阅读的迁移名称。 */
  name: string
  /** 本次迁移要执行的 SQL；由 MigrationManager 放进事务里执行。 */
  upSql: string
}
