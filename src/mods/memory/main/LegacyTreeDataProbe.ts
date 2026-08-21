import { storagePathService } from '@main/storage/core/PathService'
import { Log } from '@velaros-ai/core'
import BetterSqlite3 from 'better-sqlite3'

const log = Log.tag('memory-legacy-probe')

/**
 * 树后端有没有真实数据的判据表。
 *
 * `memory_evidence` 是用户写下的原文（capture 的落点），`memory_claims` 是 Dream 投影的结论。
 * 两者任一非空就算「这台机器上有树记忆」——只看 claim 会把「写了但还没整理」的用户判成新装，
 * 那正是最容易丢东西的一档（待整理的证据全在库里躺着）。
 */
const LegacyMemoryTables = ['memory_evidence', 'memory_claims'] as const

let cached: Nullable<boolean> = null

/**
 * **环境事实**：这台机器上是否已经有树后端（`memory-tree`）的记忆数据。
 *
 * 唯一消费者是配置迁移 002——权威层默认从树翻成文件时，存量用户必须被显式钉回树，否则
 * 他们的记忆会在一次升级里整体隐身（§3.7「永不静默丢」）。因此**判据是数据，不是配置**：
 * 用户删过 settings.json、换过机器、跑过旧版本，配置都可能说谎，库里有没有行不会。
 *
 * 三条实现决定：
 *  1. **独立短连接**，不走 `databaseManager`：那条路会顺手跑完整套 storage 迁移，而本探针在
 *     配置读取期被调用——远早于存储层该被唤醒的时刻。开、查、关，不改一个字节。
 *  2. **不用 readonly 打开**：WAL 库在 `-shm` 缺席时的只读打开是一条出了名的会 `CANTOPEN`
 *     的路；一个「因为打不开所以判成新装」的探针会把存量用户的记忆藏起来。
 *  3. **读不动就从保守方向答**：库文件在但读不出来 → 当作有数据（钉树，维持现状）；库文件
 *     根本不存在 → 干净的新装，答 false。保守方向永远指向「不隐藏用户数据」。
 */
export function hasLegacyMemoryTreeData(): boolean {
  if (cached !== null) return cached
  cached = probe()
  return cached
}

function probe(): boolean {
  // 库文件都还没有 = 干净新装，一个字节都不用读。存在性检查走存储层（main 下的文件访问
  // 只在 storage/ 里发生），本模块只做「库里有没有树记忆」这一个判断。
  if (!storagePathService.hasDatabaseFile()) return false
  const databasePath = storagePathService.getDatabasePath()

  let database: Nullable<InstanceType<typeof BetterSqlite3>> = null
  try {
    database = new BetterSqlite3(databasePath, { fileMustExist: true })
    for (const table of LegacyMemoryTables) {
      const exists = database
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
        .get(table)
      if (!exists) continue
      // `LIMIT 1` 而不是 COUNT(*)：这里要回答的是「有没有」，不是「有多少」，
      // 一个装了几万条记忆的用户不该为一次布尔判断付一次全表扫描。
      if (database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) return true
    }
    return false
  } catch (error) {
    log.warn('legacy_memory_tree_probe_failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return true
  } finally {
    try {
      database?.close()
    } catch {
      // arch-guard:silent-catch-ok 探针连接关不掉不影响任何判定，进程退出时一并释放。
    }
  }
}
