/**
 * MemoryIpcAdapter — Memory 相关 IPC 注册适配器
 */
import * as electron from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  MemoryCreateFromChatQaInput,
  MemoryDeleteAfterCheckpointInput,
  MemoryListOptions,
  MemoryReindexOptions,
  MemorySearchOptions,
  MemoryUpsertInput,
} from '@shared/types'
import type { MemoryService } from '../services/memory/MemoryService'

export class MemoryIpcAdapter {
  private registered = false

  constructor(private readonly memoryService: MemoryService) {}

  register(): void {
    if (this.registered) return

    electron.ipcMain.handle(IpcChannel.Memory_Upsert, (_event, input: MemoryUpsertInput) =>
      Result.wrap(async () => this.memoryService.upsertMemory(input))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_CreateFromChatQa,
      (_event, input: MemoryCreateFromChatQaInput) =>
        Result.wrap(async () => this.memoryService.createMemoryFromChatQa(input))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_DeleteAfterCheckpoint,
      (_event, input: MemoryDeleteAfterCheckpointInput) =>
        Result.wrap(async () => this.memoryService.deleteMemoriesAfterCheckpoint(input))
    )
    electron.ipcMain.handle(IpcChannel.Memory_Get, (_event, id: string) =>
      Result.wrap(async () => this.memoryService.getMemory(id))
    )
    electron.ipcMain.handle(IpcChannel.Memory_List, (_event, options?: MemoryListOptions) =>
      Result.wrap(async () => this.memoryService.listMemories(options))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_Search,
      (_event, query: string, options?: MemorySearchOptions) =>
        Result.wrap(async () => this.memoryService.searchMemories(query, options))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_SetArchived,
      (_event, id: string, archived: boolean) =>
        Result.wrap(async () => this.memoryService.setMemoryArchived(id, archived))
    )
    electron.ipcMain.handle(IpcChannel.Memory_Delete, (_event, id: string) =>
      Result.wrap(async () => this.memoryService.deleteMemory(id))
    )
    electron.ipcMain.handle(IpcChannel.Memory_GetDiagnostics, () =>
      Result.wrap(async () => this.memoryService.getDiagnostics())
    )
    electron.ipcMain.handle(IpcChannel.Memory_Reindex, (_event, options?: MemoryReindexOptions) =>
      Result.wrap(async () => this.memoryService.reindexMemories(options))
    )
    electron.ipcMain.handle(IpcChannel.Memory_Optimize, () =>
      Result.wrap(async () => this.memoryService.optimizeVectorStore())
    )

    this.registered = true
  }
}
