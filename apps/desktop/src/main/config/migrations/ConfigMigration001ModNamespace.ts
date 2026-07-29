import type { ConfigMigration } from './MigrationTypes'

/**
 * 001 —— 建立 `mods.<modId>.*` 命名空间分片（蓝图 §3.5 修订第 4 条）。
 *
 * 做两件事，都只增不毁：
 *  1. 老版本 settings.json 没有 `mods` 顶层键 → 建空容器，让分片读写有落点；
 *  2. 磁盘上**已经**有 `mods` 载荷（并行构建 / 未来版本写下的）→ **原样留下**，
 *     逐 mod 逐键一字不动。这是 orphaned-but-preserved 的第一道闸：旧版本回滚时
 *     归一化写回**绝不能**把不认识的 mod 值清空。
 *
 * 诚实说明：本仓当前**没有**需要搬迁的历史 mod 配置——第一个真正的搬迁负载会是
 * 把某个已内置的领域配置（如 `system.memory.*`，按 §九 记忆后端 mod 化）挪进
 * `mods.<modId>.*`。那次搬迁需要一条**已注册、已被探针把守**的车道，而不是临时现搭：
 * 本条就是那条车道的 001，同时把 `configSchemaVersion` 游标立起来。
 */
export const ModNamespaceConfigMigration: ConfigMigration = {
  version: 1,
  name: 'mods_namespace',
  migrate: (store) => {
    const existing = store.mods
    if (existing && typeof existing === 'object' && !Array.isArray(existing)) return store
    return { ...store, mods: {} }
  },
}
