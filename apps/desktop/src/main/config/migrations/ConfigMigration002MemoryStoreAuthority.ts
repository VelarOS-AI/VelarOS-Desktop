import type { ConfigMigration } from './MigrationTypes'

/** 本批之前的出厂权威层。只有它（或干脆没写）才被本迁移接管。 */
const LegacyDefaultBackends = ['tree'] as const
const TreeBackendId = 'tree'
const FilesBackendId = 'files'

/**
 * 002 —— 权威层默认从记忆树翻成记忆文件，**存量用户当场钉回树**（蓝图 §九 9.6/9.7）。
 *
 * 出厂默认改成 `['files']` 这一个字的代价，全在存量用户身上：他们的记忆整个住在 SQLite
 * 记忆树里，而默认值一翻，权威层就换成了一份空的文件库——数据一个字节没少，用户却一条也
 * 召回不到。§3.7「永不静默丢」管的正是这种「没删，但没了」。
 *
 * 因此本迁移在**升级的那一次启动**把答案钉死在 settings.json 里：
 *  - 磁盘上有树记忆 → 显式写 `['tree']`：默认值以后再怎么变都伤不到他们，树数据零删除零隐藏；
 *  - 磁盘上没有树记忆（全新安装，或从没用过记忆）→ 显式写 `['files']`：没有任何东西可丢，
 *    直接落在新权威层上。
 *
 * **只接管出厂值**。当前值不是「没写」也不是老默认 `['tree']`（用户手动改过、mod 装了别的
 * 后端、未来版本写下的），一字不动——那是一个明确的选择，不是等着被搬迁的默认值。
 *
 * 权威层是**优先序单选**（`resolveMemoryStoreBackend` 取首个在册的非派生后端），所以这里
 * 写的是单元素数组：写成 `['tree','files']` 只是一条回落序，读起来却像「两个后端都在用」，
 * 而记忆的真相层从定义上只能有一个。
 */
export const MemoryStoreAuthorityConfigMigration: ConfigMigration = {
  version: 2,
  name: 'memory_store_authority',
  migrate: (store, environment) => {
    const current = store.system?.memory?.storeBackends
    if (!isFactoryDefaultBackends(current)) return store

    const backends = environment.hasLegacyMemoryTreeData()
      ? [TreeBackendId]
      : [FilesBackendId]

    return {
      ...store,
      system: {
        ...store.system,
        memory: { ...store.system?.memory, storeBackends: backends },
      },
    }
  },
}

/** 「没写」与「还是老默认」都算出厂值；别的一切都算用户/未来版本的选择。 */
function isFactoryDefaultBackends(value: unknown): boolean {
  if (value === undefined) return true
  if (!Array.isArray(value)) return false
  return (
    value.length === LegacyDefaultBackends.length
    && value.every((entry, index) => entry === LegacyDefaultBackends[index])
  )
}
