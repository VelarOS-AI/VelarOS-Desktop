import type { KernelStateBackend } from '@velaros-ai/kernel/runtime'
import BetterSqlite3 from 'better-sqlite3'

import { MemoryConfig } from '@shared/constants/storage'

interface SQLiteRunResult {
  readonly changes: number | bigint
}

interface SQLiteStatement {
  get(...parameters: readonly unknown[]): unknown
  all(...parameters: readonly unknown[]): readonly unknown[]
  run(...parameters: readonly unknown[]): SQLiteRunResult
}

// check:dead-export-ok exported only as the injected host-adapter conformance-test seam.
export interface DesktopKernelStateDatabase {
  prepare(sql: string): SQLiteStatement
  pragma(source: string): unknown
  exec(sql: string): unknown
  close(): void
}

export type DesktopKernelStateDatabaseFactory = (
  databasePath: string,
  options: { readonly timeout: number }
) => DesktopKernelStateDatabase

const createBetterSqliteDatabase: DesktopKernelStateDatabaseFactory = (databasePath, options) =>
  new BetterSqlite3(databasePath, options)

const MaxNamespaceCharacters = 256
const MaxKeyCharacters = 512
const MaxValueBytes = 4 * 1024 * 1024
const MaxEntriesPerNamespace = 10_000

interface StoredStateRow {
  value_json: string
}

interface StoredStateKeyRow {
  key: string
}

interface StoredStateCountRow {
  count: number
}

/**
 * Desktop 为 Kernel 提供的持久化状态后端。
 *
 * Kernel 负责把 namespace 绑定为当前 module id；本后端再把每个 namespace 落进一份独立
 * SQLite 文件。Mod 只能使用 get/set/delete/list，不获得数据库路径、SQL 或其他 module 的 id。
 */
export class DesktopKernelStateBackend implements KernelStateBackend {
  private readonly databases = new Map<string, DesktopKernelStateDatabase>()

  public constructor(
    private readonly resolveDatabasePath: (namespace: string) => string,
    private readonly createDatabase: DesktopKernelStateDatabaseFactory = createBetterSqliteDatabase
  ) {}

  public async get(namespace: string, key: string): Promise<unknown> {
    const normalizedKey = this.normalizeKey(key)
    const database = this.getDatabase(namespace)
    const row = database
      .prepare('SELECT value_json FROM state_entries WHERE key = ?')
      .get(normalizedKey) as StoredStateRow | undefined
    return row ? JSON.parse(row.value_json) : undefined
  }

  public async set(namespace: string, key: string, value: unknown): Promise<void> {
    const normalizedKey = this.normalizeKey(key)
    const valueJson = this.serializeValue(value)
    const database = this.getDatabase(namespace)
    const existing = database
      .prepare('SELECT 1 FROM state_entries WHERE key = ?')
      .get(normalizedKey)
    if (!existing) {
      const row = database.prepare('SELECT COUNT(*) AS count FROM state_entries').get() as
        | StoredStateCountRow
        | undefined
      if ((row?.count ?? 0) >= MaxEntriesPerNamespace)
        throw new RangeError(`Kernel module state 超过 ${MaxEntriesPerNamespace} 条上限`)
    }
    database
      .prepare(
        `INSERT INTO state_entries (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(normalizedKey, valueJson, Date.now())
  }

  public async delete(namespace: string, key: string): Promise<boolean> {
    const normalizedKey = this.normalizeKey(key)
    const database = this.getDatabase(namespace)
    return Number(database.prepare('DELETE FROM state_entries WHERE key = ?').run(normalizedKey)
      .changes) > 0
  }

  public async list(namespace: string, prefix?: string): Promise<readonly string[]> {
    if (prefix !== undefined && prefix.length > MaxKeyCharacters)
      throw new RangeError(`Kernel module state prefix 不能超过 ${MaxKeyCharacters} 个字符`)
    const rows = this.getDatabase(namespace)
      .prepare('SELECT key FROM state_entries ORDER BY key ASC')
      .all() as StoredStateKeyRow[]
    if (prefix === undefined) return rows.map((row) => row.key)
    return rows.flatMap((row) => (row.key.startsWith(prefix) ? [row.key] : []))
  }

  /** 应用退出时关闭所有命名空间连接；数据文件保留，停用 Mod 不等于删除用户资产。 */
  public close(): void {
    for (const database of this.databases.values()) database.close()
    this.databases.clear()
  }

  private getDatabase(namespace: string): DesktopKernelStateDatabase {
    const normalizedNamespace = this.normalizeNamespace(namespace)
    const current = this.databases.get(normalizedNamespace)
    if (current) return current

    const database = this.createDatabase(this.resolveDatabasePath(normalizedNamespace), {
      timeout: MemoryConfig.SQLITE_BUSY_TIMEOUT_MS,
    })
    try {
      database.pragma('journal_mode = WAL')
      database.pragma('synchronous = NORMAL')
      database.pragma('temp_store = MEMORY')
      database.exec(`
        CREATE TABLE IF NOT EXISTS state_entries (
          key TEXT PRIMARY KEY NOT NULL,
          value_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        ) WITHOUT ROWID;
      `)
    } catch (error) {
      database.close()
      throw error
    }
    this.databases.set(normalizedNamespace, database)
    return database
  }

  private normalizeNamespace(namespace: string): string {
    const normalized = namespace.trim()
    if (!normalized) throw new TypeError('Kernel module state namespace 不能为空')
    if (normalized.length > MaxNamespaceCharacters)
      throw new RangeError(
        `Kernel module state namespace 不能超过 ${MaxNamespaceCharacters} 个字符`
      )
    return normalized
  }

  private normalizeKey(key: string): string {
    const normalized = key.trim()
    if (!normalized) throw new TypeError('Kernel module state key 不能为空')
    if (normalized.length > MaxKeyCharacters)
      throw new RangeError(`Kernel module state key 不能超过 ${MaxKeyCharacters} 个字符`)
    return normalized
  }

  private serializeValue(value: unknown): string {
    let serialized: string | undefined
    try {
      serialized = JSON.stringify(value)
    } catch (error) {
      throw new TypeError(`Kernel module state value 必须可序列化为 JSON：${String(error)}`)
    }
    if (serialized === undefined)
      throw new TypeError('Kernel module state value 必须是可表示的 JSON 值')
    if (Buffer.byteLength(serialized, 'utf8') > MaxValueBytes)
      throw new RangeError(`Kernel module state value 不能超过 ${MaxValueBytes} bytes`)
    return serialized
  }
}
