import {
  MemoryConfig,
  MemoryIndexStatuses,
} from '@shared/constants/storage'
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

interface MemoryStartupMaintenanceResult {
  archivedSessionMemories: number
  failedArchives: number
}

class MemoryMaintenanceService {
  constructor(
    private readonly repository: MemoryRepository,
    private readonly memoryMutationService: MemoryMutationService,
    private readonly memoryVectorStore: MemoryVectorStore,
    private readonly embeddingService: EmbeddingService,
  ) {}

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

  async runStartupMaintenance(now: number = Date.now()): Promise<MemoryStartupMaintenanceResult> {
    return this.archiveStaleSessionMemories(now)
  }

  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    const requestedIds = options.ids ?? []
    const embeddingRuntime = this.embeddingService.getRuntimeSelection()
    const candidates = this.repository.listMemoriesForReindex({
      ...options,
      statuses: options.statuses ?? [
        MemoryIndexStatuses.PENDING,
        MemoryIndexStatuses.PARTIAL,
        MemoryIndexStatuses.FAILED,
      ],
      includeOutdated: options.includeOutdated ?? true,
      limit: options.limit ?? MemoryConfig.MAX_LIST_LIMIT,
      includeArchived: options.includeArchived ?? false,
    }, embeddingRuntime)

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

  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryVectorStore.optimize()
  }

  private async archiveStaleSessionMemories(
    now: number,
  ): Promise<MemoryStartupMaintenanceResult> {
    const cutoffTimestamp =
      now - (MemoryConfig.SESSION_AUTO_ARCHIVE_DAYS * 24 * 60 * 60 * 1000)
    const candidates = this.repository.listStaleSessionMemories(
      STALE_CODING_SESSION_SOURCE,
      cutoffTimestamp,
      MemoryConfig.SESSION_AUTO_ARCHIVE_BATCH_LIMIT,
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
