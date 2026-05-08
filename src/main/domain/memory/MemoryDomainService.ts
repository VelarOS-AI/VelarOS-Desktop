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

/**
 * 记忆领域服务门面。
 *
 * 写入/归档/删除走 MutationService，查询/搜索走 QueryService，诊断/重建索引走 MaintenanceService。
 * 上层 MemoryService 不需要知道 SQLite、Embedding、向量库之间如何协作。
 */
class MemoryDomainService {
  constructor(
    private readonly memoryMutationService: MemoryMutationService,
    private readonly memoryQueryService: MemoryQueryService,
    private readonly memoryMaintenanceService: MemoryMaintenanceService
  ) {}

  /** 新建或更新一条记忆，并触发索引构建。 */
  async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    return this.memoryMutationService.upsertMemory(input)
  }

  /** 设置归档状态；归档会从向量库删除，取消归档会重新索引。 */
  async setMemoryArchived(memoryId: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryMutationService.setMemoryArchived(memoryId, archived)
  }

  /** 删除记忆及其 chunk/向量。 */
  async deleteMemory(memoryId: string): Promise<void> {
    return this.memoryMutationService.deleteMemory(memoryId)
  }

  /** 回退某个会话 checkpoint 后产生的记忆。 */
  async deleteMemoriesAfterCheckpoint(
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<MemoryDeleteAfterCheckpointResult> {
    return this.memoryMutationService.deleteMemoriesAfterCheckpoint(input)
  }

  /** 读取单条记忆，并更新访问时间。 */
  async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryQueryService.getMemory(id)
  }

  /** 列出记忆。 */
  async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryQueryService.listMemories(options)
  }

  /** 混合文本/向量搜索记忆。 */
  async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryQueryService.searchMemories(query, options)
  }

  /** 获取记忆系统诊断信息。 */
  async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryMaintenanceService.getDiagnostics()
  }

  /** 重建一批记忆索引。 */
  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryMaintenanceService.reindexMemories(options)
  }

  /** 手动优化向量库。 */
  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryMaintenanceService.optimizeVectorStore()
  }

  /** 启动时维护任务，例如自动归档过期会话记忆。 */
  async runStartupMaintenance(): Promise<MemoryStartupMaintenanceResult> {
    return this.memoryMaintenanceService.runStartupMaintenance()
  }
}
export { MemoryDomainService }
