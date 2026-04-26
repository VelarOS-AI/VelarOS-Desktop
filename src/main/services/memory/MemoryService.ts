import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import {
  type MemoryDiagnostics,
  type MemoryListOptions,
  type MemoryOptimizeResult,
  type MemoryRecord,
  type MemoryReindexOptions,
  type MemoryReindexResult,
  type MemorySearchOptions,
  type MemorySearchResult,
  type MemoryUpsertInput,
} from '@shared/types'
import { databaseManager } from '../../storage/core/Database'
import type { MemoryDomainService } from '../../domain/memory'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'

const log = Log.tag('MemoryService')

class MemoryService {
  private registered = false

  constructor(
    private readonly memoryDomainService: MemoryDomainService,
    private readonly memoryVectorStore: MemoryVectorStore
  ) {}

  async warmup(): Promise<void> {
    databaseManager.getInstance()
    await this.memoryVectorStore.warmup()

    try {
      const result = await this.memoryDomainService.runStartupMaintenance()
      if (result.archivedSessionMemories > 0 || result.failedArchives > 0) {
        log.info('memory startup maintenance completed', result)
      }
    } catch (error) {
      log.warn('memory startup maintenance failed', {
        error: AppError.getMessage(error),
      })
    }
  }

  close(): void {
    this.memoryVectorStore.close()
    databaseManager.close()
  }

  registerHandlers(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.Memory_Upsert, (_event, input: MemoryUpsertInput) =>
      Result.wrap(async () => this.upsertMemory(input))
    )
    ipcMain.handle(IpcChannel.Memory_Get, (_event, id: string) =>
      Result.wrap(async () => this.getMemory(id))
    )
    ipcMain.handle(IpcChannel.Memory_List, (_event, options?: MemoryListOptions) =>
      Result.wrap(async () => this.listMemories(options))
    )
    ipcMain.handle(
      IpcChannel.Memory_Search,
      (_event, query: string, options?: MemorySearchOptions) =>
        Result.wrap(async () => this.searchMemories(query, options))
    )
    ipcMain.handle(IpcChannel.Memory_SetArchived, (_event, id: string, archived: boolean) =>
      Result.wrap(async () => this.setMemoryArchived(id, archived))
    )
    ipcMain.handle(IpcChannel.Memory_Delete, (_event, id: string) =>
      Result.wrap(async () => this.deleteMemory(id))
    )
    ipcMain.handle(IpcChannel.Memory_GetDiagnostics, () =>
      Result.wrap(async () => this.getDiagnostics())
    )
    ipcMain.handle(IpcChannel.Memory_Reindex, (_event, options?: MemoryReindexOptions) =>
      Result.wrap(async () => this.reindexMemories(options))
    )
    ipcMain.handle(IpcChannel.Memory_Optimize, () =>
      Result.wrap(async () => this.optimizeVectorStore())
    )

    this.registered = true
  }

  async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    return this.memoryDomainService.upsertMemory(input)
  }

  async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryDomainService.getMemory(id)
  }

  async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryDomainService.listMemories(options)
  }

  async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryDomainService.searchMemories(query, options)
  }

  async setMemoryArchived(id: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryDomainService.setMemoryArchived(id, archived)
  }

  async deleteMemory(id: string): Promise<void> {
    return this.memoryDomainService.deleteMemory(id)
  }

  async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryDomainService.getDiagnostics()
  }

  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryDomainService.reindexMemories(options)
  }

  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryDomainService.optimizeVectorStore()
  }
}
export { MemoryService }
