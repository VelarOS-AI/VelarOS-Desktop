import BetterSqlite3 from 'better-sqlite3'
import { MemoryConfig } from '@shared/constants/storage'
import { storagePathService } from './PathService'
import { Singleton } from './Singleton'
import { MigrationManager, type MigrationStatus } from '../migrations/MigrationManager'
import { StorageMigrations } from '../migrations'

const log = Log.tag('Database')
type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

class DatabaseManager extends Singleton {
  private instance: SQLiteDatabase | null = null

  constructor() {
    super()
  }

  getInstance(): SQLiteDatabase {
    if (this.instance) return this.instance

    const databasePath = storagePathService.getDatabasePath()
    const database = new BetterSqlite3(databasePath, {
      timeout: MemoryConfig.SQLITE_BUSY_TIMEOUT_MS,
    })

    this.configureConnection(database)
    const migrationManager = new MigrationManager(database, StorageMigrations)
    migrationManager.migrate()
    this.instance = database
    log.info('local database ready', { path: databasePath })
    return database
  }

  close(): void {
    if (!this.instance) return
    this.instance.close()
    this.instance = null
    log.info('local database closed')
  }

  getMigrationStatus(): MigrationStatus | null {
    if (!this.instance) return null
    const migrationManager = new MigrationManager(this.instance, StorageMigrations)
    return migrationManager.getStatus()
  }

  private configureConnection(database: SQLiteDatabase): void {
    database.pragma('foreign_keys = ON')
    const journalMode = database.pragma('journal_mode = WAL', { simple: true })
    database.pragma('synchronous = NORMAL')
    database.pragma('temp_store = MEMORY')

    log.info('database connection configured', {
      journalMode: typeof journalMode === 'string' ? journalMode : 'unknown',
    })
  }
}

export const databaseManager = new DatabaseManager()
export type { DatabaseManager }
