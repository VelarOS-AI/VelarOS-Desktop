import type {
  MemoryListOptions,
  MemoryDiagnostics,
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryReindexResult,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@shared/types'
import type { MemoryMaintenanceService } from './MemoryMaintenanceService'
import type { MemoryMutationService } from './MemoryMutationService'
import type { MemoryQueryService } from './MemoryQueryService'
import type { MemoryStartupMaintenanceResult } from './MemoryMaintenanceService'

class MemoryDomainService {
  constructor(
    private readonly memoryMutationService: MemoryMutationService,
    private readonly memoryQueryService: MemoryQueryService,
    private readonly memoryMaintenanceService: MemoryMaintenanceService
  ) {}

  async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    return this.memoryMutationService.upsertMemory(input)
  }

  async setMemoryArchived(memoryId: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryMutationService.setMemoryArchived(memoryId, archived)
  }

  async deleteMemory(memoryId: string): Promise<void> {
    return this.memoryMutationService.deleteMemory(memoryId)
  }

  async deleteMemoriesAfterCheckpoint(
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<MemoryDeleteAfterCheckpointResult> {
    return this.memoryMutationService.deleteMemoriesAfterCheckpoint(input)
  }

  async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryQueryService.getMemory(id)
  }

  async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryQueryService.listMemories(options)
  }

  async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryQueryService.searchMemories(query, options)
  }

  async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryMaintenanceService.getDiagnostics()
  }

  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryMaintenanceService.reindexMemories(options)
  }

  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryMaintenanceService.optimizeVectorStore()
  }

  async runStartupMaintenance(): Promise<MemoryStartupMaintenanceResult> {
    return this.memoryMaintenanceService.runStartupMaintenance()
  }
}
export { MemoryDomainService }
