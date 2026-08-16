import type { PersistedConfigStoreInput } from '../Schema'

import { ModNamespaceConfigMigration } from './ConfigMigration001ModNamespace'
import { MemoryStoreAuthorityConfigMigration } from './ConfigMigration002MemoryStoreAuthority'
import { SpaceConfigOwnershipMigration } from './ConfigMigration003SpaceConfigOwnership'
import { RemoteHostOwnershipConfigMigration } from './ConfigMigration004RemoteHostOwnership'
import { PetModOwnershipConfigMigration } from './ConfigMigration005PetModOwnership'
import type { ConfigMigration, ConfigMigrationEnvironment } from './MigrationTypes'

/**
 * settings.json 迁移登记表。数组顺序即执行顺序，必须与 `version` 升序一致。
 *
 * 新增一条 = 建 `ConfigMigrationNNN<Name>.ts` + 在此追加一行；编号唯一且连续从 001 起，
 * 由 `check:migrations` 机械把守（与 storage/migrations 同一把尺子）。
 */
export const ConfigMigrations: readonly ConfigMigration[] = [
  ModNamespaceConfigMigration,
  MemoryStoreAuthorityConfigMigration,
  SpaceConfigOwnershipMigration,
  RemoteHostOwnershipConfigMigration,
  PetModOwnershipConfigMigration,
]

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
 *
 * `environment` 无默认值是**故意**的：里面装的是「这台机器上有没有旧数据」这类决定搬迁
 * 方向的事实，给一个缺省值等于替调用方猜，而猜错的方向就是把用户数据藏起来。每个调用点
 * 必须自己回答。
 */
export function runConfigMigrations(
  store: PersistedConfigStoreInput,
  environment: ConfigMigrationEnvironment
): ConfigMigrationRunResult {
  const currentVersion =
    typeof store.configSchemaVersion === 'number' ? store.configSchemaVersion : 0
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
    migrated = migration.migrate(migrated, environment)
    applied.push(migration.name)
  }
  return { store: { ...migrated, configSchemaVersion: LatestConfigSchemaVersion }, applied }
}

export type { ConfigMigration, ConfigMigrationEnvironment }
