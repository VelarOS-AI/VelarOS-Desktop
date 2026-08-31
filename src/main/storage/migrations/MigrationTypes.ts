/** 程序化迁移可使用的最小 SQLite 接口。 */
export interface StorageMigrationDatabase {
  exec(source: string): unknown
  prepare(source: string): {
    all(...parameters: readonly unknown[]): readonly unknown[]
    run(...parameters: readonly unknown[]): unknown
  }
}

/** 单个 SQLite 存储迁移定义。 */
export interface StorageMigration {
  /** 单调递增版本号，写入 schema_migrations 后不再重复执行。 */
  version: number
  /** 便于日志和诊断阅读的迁移名称。 */
  name: string
  /** 固定 schema 可直接声明 SQL；与 up 二选一，由 MigrationManager 放进事务里执行。 */
  upSql?: string
  /** 需要按现存列做兼容判断时使用；与 upSql 二选一。 */
  up?: (database: StorageMigrationDatabase) => void
}
