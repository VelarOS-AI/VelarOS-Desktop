import type { PersistedConfigStoreInput } from '../Schema'

import { ModNamespaceConfigMigration } from './ConfigMigration001ModNamespace'
import type { ConfigMigration } from './MigrationTypes'

/**
 * settings.json 迁移登记表。数组顺序即执行顺序，必须与 `version` 升序一致。
 *
 * 新增一条 = 建 `ConfigMigrationNNN<Name>.ts` + 在此追加一行；编号唯一且连续从 001 起，
 * 由 `check:migrations` 机械把守（与 storage/migrations 同一把尺子）。
 */
export const ConfigMigrations: readonly ConfigMigration[] = [ModNamespaceConfigMigration]

/** 登记表里最高的版本号，即「跑完全部迁移」后 `configSchemaVersion` 应有的值。 */
export const LatestConfigSchemaVersion: number = ConfigMigrations.reduce(
  (highest, migration) => Math.max(highest, migration.version),
  0
)

export interface ConfigMigrationRunResult {
  store: PersistedConfigStoreInput
  /** 本次真正跑过的迁移名（空数组 = 无事发生，调用方据此决定要不要写盘）。 */
  applied: readonly string[]
}

/**
 * 按 `configSchemaVersion` 游标补跑迁移。
 *
 * 游标缺省（老配置 / 全新安装）按 0 算；已经跑过的一条都不重跑——这正是删除类与搬迁类
 * 迁移能安全存在的前提（重跑 = 复活已删数据）。全部跑完把游标推到登记表最高版本。
 */
export function runConfigMigrations(
  store: PersistedConfigStoreInput
): ConfigMigrationRunResult {
  const currentVersion = typeof store.configSchemaVersion === 'number' ? store.configSchemaVersion : 0
  const pending = ConfigMigrations.filter((migration) => migration.version > currentVersion)
  if (pending.length === 0) {
    // 游标落后于登记表但没有待跑项是不可能的；游标缺省时仍要补写，免得每次启动重算。
    return store.configSchemaVersion === LatestConfigSchemaVersion
      ? { store, applied: [] }
      : { store: { ...store, configSchemaVersion: LatestConfigSchemaVersion }, applied: [] }
  }

  let migrated = store
  const applied: string[] = []
  for (const migration of pending) {
    migrated = migration.migrate(migrated)
    applied.push(migration.name)
  }
  return { store: { ...migrated, configSchemaVersion: LatestConfigSchemaVersion }, applied }
}

export type { ConfigMigration }
