import { MemoryConfig, MemoryIndexStatuses } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import type {
  MemoryDiagnostics,
  MemoryOptimizeResult,
  MemoryReindexFailure,
  MemoryReindexOptions,
  MemoryReindexResult,
} from '@shared/types'
import type { MemoryMutationService } from './MemoryMutationService'
import type { MemoryRepository } from '../../storage/memory/MemoryRepository'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import type { EmbeddingService } from '../../storage/memory/EmbeddingService'

const log = Log.tag('MemoryMaintenanceService')
const STALE_CODING_SESSION_SOURCE = 'agent:coding-session'

/** 启动维护任务结果。 */
interface MemoryStartupMaintenanceResult {
  archivedSessionMemories: number
  failedArchives: number
}

/**
 * 记忆维护服务。
 *
 * 提供诊断、重建索引、向量库优化，以及启动时自动归档过期会话记忆。
 */
class MemoryMaintenanceService {
  constructor(
    private readonly repository: MemoryRepository,
    private readonly memoryMutationService: MemoryMutationService,
    private readonly memoryVectorStore: MemoryVectorStore,
    private readonly embeddingService: EmbeddingService
  ) {}

  /** 汇总 SQLite 记忆统计和 LanceDB 向量库统计。 */
  async getDiagnostics(): Promise<MemoryDiagnostics> {
    const [baseDiagnostics, vectorStore] = await Promise.all([
      Promise.resolve(this.repository.getDiagnosticsBase()),
      this.memoryVectorStore.getStats(),
    ])

    return {
      ...baseDiagnostics,
      vectorStore,
    }
  }

  /** 启动时维护入口。 */
  async runStartupMaintenance(now: number = Date.now()): Promise<MemoryStartupMaintenanceResult> {
    return this.archiveStaleSessionMemories(now)
  }

  /**
   * 重建记忆索引。
   *
   * 默认选择 pending/partial/failed 或 embedding runtime 已过期的记忆；
   * 显式请求但没被筛选命中的 id 会记录为 failure。
   */
  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    const requestedIds = options.ids ?? []
    const embeddingRuntime = this.embeddingService.getRuntimeSelection()
    const candidates = this.repository.listMemoriesForReindex(
      {
        ...options,
        statuses: options.statuses ?? [
          MemoryIndexStatuses.PENDING,
          MemoryIndexStatuses.PARTIAL,
          MemoryIndexStatuses.FAILED,
        ],
        includeOutdated: options.includeOutdated ?? false,
        limit: options.limit ?? MemoryConfig.MAX_LIST_LIMIT,
        includeArchived: options.includeArchived ?? false,
      },
      embeddingRuntime
    )

    const failures: MemoryReindexFailure[] = []
    const foundIds = new Set(candidates.map((memory) => memory.id))

    for (const requestedId of requestedIds) {
      if (!foundIds.has(requestedId)) {
        failures.push({
          memoryId: requestedId,
          message: '未找到可重建的记忆，或该记忆已被过滤',
        })
      }
    }

    let succeeded = 0
    for (const candidate of candidates) {
      try {
        await this.memoryMutationService.reindexMemory(candidate.id)
        succeeded += 1
      } catch (error) {
        const message = AppError.getMessage(error)
        failures.push({
          memoryId: candidate.id,
          message,
        })
        log.warn('memory reindex failed', { memoryId: candidate.id, error: message })
      }
    }

    return {
      requested: requestedIds.isEmpty ? candidates.length : requestedIds.length,
      succeeded,
      failed: failures.length,
      failures,
    }
  }

  /** 手动触发 LanceDB 优化。 */
  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryVectorStore.optimize()
  }

  /** 自动归档超过配置天数的 coding session 记忆。 */
  private async archiveStaleSessionMemories(now: number): Promise<MemoryStartupMaintenanceResult> {
    const cutoffTimestamp = now - MemoryConfig.SESSION_AUTO_ARCHIVE_DAYS * 24 * 60 * 60 * 1000
    const candidates = this.repository.listStaleSessionMemories(
      STALE_CODING_SESSION_SOURCE,
      cutoffTimestamp,
      MemoryConfig.SESSION_AUTO_ARCHIVE_BATCH_LIMIT
    )

    if (candidates.isEmpty) {
      return {
        archivedSessionMemories: 0,
        failedArchives: 0,
      }
    }

    let archivedSessionMemories = 0
    let failedArchives = 0

    for (const candidate of candidates) {
      try {
        await this.memoryMutationService.setMemoryArchived(candidate.id, true)
        archivedSessionMemories += 1
      } catch (error) {
        failedArchives += 1
        log.warn('stale session memory auto-archive failed', {
          memoryId: candidate.id,
          error: AppError.getMessage(error),
        })
      }
    }

    if (archivedSessionMemories > 0) {
      log.info('stale session memories auto-archived', {
        archivedSessionMemories,
        failedArchives,
        cutoffDays: MemoryConfig.SESSION_AUTO_ARCHIVE_DAYS,
      })
    }

    return {
      archivedSessionMemories,
      failedArchives,
    }
  }
}

export { MemoryMaintenanceService }
export type { MemoryStartupMaintenanceResult }
