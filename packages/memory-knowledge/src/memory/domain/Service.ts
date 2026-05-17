import type {
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryDiagnostics,
  MemoryListOptions,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryReindexResult,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@velaros/core/types'

import type { MemoryMaintenance } from './Maintenance'
import type { MemoryStartupMaintenanceResult } from './Maintenance'
import type { MemoryMutation } from './Mutation'
import type { MemoryQuery } from './Query'

/**
 * 记忆领域服务门面。
 *
 * 写入/归档/删除走 MutationService，查询/搜索走 QueryService，诊断/重建索引走 MaintenanceService。
 * 上层 MemoryService 不需要知道 SQLite、Embedding、向量库之间如何协作。
 */
class MemoryDomain {
  constructor(
    private readonly memoryMutationService: MemoryMutation,
    private readonly memoryQueryService: MemoryQuery,
    private readonly memoryMaintenanceService: MemoryMaintenance
  ) {}

  /** 新建或更新一条记忆，并触发索引构建。 */
  public async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    return this.memoryMutationService.upsertMemory(input)
  }

  /** 设置归档状态；归档会从向量库删除，取消归档会重新索引。 */
  public async setMemoryArchived(memoryId: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryMutationService.setMemoryArchived(memoryId, archived)
  }

  /** 删除记忆及其 chunk/向量。 */
  public async deleteMemory(memoryId: string): Promise<void> {
    return this.memoryMutationService.deleteMemory(memoryId)
  }

  /** 回退某个会话 checkpoint 后产生的记忆。 */
  public async deleteMemoriesAfterCheckpoint(
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<MemoryDeleteAfterCheckpointResult> {
    return this.memoryMutationService.deleteMemoriesAfterCheckpoint(input)
  }

  /** 读取单条记忆，并更新访问时间。 */
  public async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryQueryService.getMemory(id)
  }

  /** 列出记忆。 */
  public async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryQueryService.listMemories(options)
  }

  /** 混合文本/向量搜索记忆。 */
  public async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryQueryService.searchMemories(query, options)
  }

  /** 获取记忆系统诊断信息。 */
  public async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryMaintenanceService.getDiagnostics()
  }

  /** 重建一批记忆索引。 */
  public async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryMaintenanceService.reindexMemories(options)
  }

  /** 手动优化向量库。 */
  public async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryMaintenanceService.optimizeVectorStore()
  }

  /** 启动时维护任务，例如自动归档过期会话记忆。 */
  public async runStartupMaintenance(): Promise<MemoryStartupMaintenanceResult> {
    return this.memoryMaintenanceService.runStartupMaintenance()
  }
}
export { MemoryDomain }
