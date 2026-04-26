import { createHash } from 'crypto'
import { MemoryIndexStatuses } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import type { KnowledgeRepository } from '../../storage/knowledge/KnowledgeRepository'
import type {
  KnowledgeWorkspaceCodeCandidate,
  KnowledgeWorkspacePreparedDocument,
  KnowledgeWorkspaceStore,
} from '../../storage/knowledge/KnowledgeWorkspaceStore'
import type { KnowledgeFileIndexRecord } from '../../storage/knowledge/utils/KnowledgeRepositoryHelper'
import type { KnowledgeMutationService } from './KnowledgeMutationService'
import type {
  KnowledgeIndexRuntime,
  KnowledgeRecord,
  KnowledgeSearchOptions,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from './KnowledgeTypes'

const WORKSPACE_SYNC_TTL_MS = 30_000

interface KnowledgeCodeSyncResult {
  workspaceRoot: string
  candidateIds: string[]
  scanned: number
  upserted: number
  reindexed: number
  removed: number
  skipped: number
}

type KnowledgeSyncOutcome = 'upserted' | 'reindexed' | 'skipped'

class KnowledgeIngestionService {
  private readonly lastSyncByWorkspace = new Map<string, number>()

  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly workspaceStore: KnowledgeWorkspaceStore,
    private readonly mutationService: KnowledgeMutationService,
  ) {}

  async ensureWorkspaceSynced(
    workspaceRoot: string,
    options: KnowledgeWorkspaceSyncOptions = {},
  ): Promise<KnowledgeWorkspaceSyncResult> {
    const lastSyncAt = this.lastSyncByWorkspace.get(workspaceRoot) ?? 0
    if (!options.force && Date.now() - lastSyncAt < WORKSPACE_SYNC_TTL_MS) {
      return {
        workspaceRoot,
        scanned: 0,
        upserted: 0,
        reindexed: 0,
        removed: 0,
        skipped: 0,
        forced: false,
      }
    }

    return this.syncWorkspace(workspaceRoot, options)
  }

  async syncWorkspace(
    workspaceRoot: string,
    options: KnowledgeWorkspaceSyncOptions = {},
  ): Promise<KnowledgeWorkspaceSyncResult> {
    if (workspaceRoot.isBlank) {
      throw new AppError('VALIDATION', '同步知识文档时必须提供 workspaceRoot')
    }

    const currentRuntime = this.mutationService.getCurrentIndexRuntime()
    const scannedFiles = await this.workspaceStore.listDocumentFiles(workspaceRoot)
    const existingDocuments = this.repository.listKnowledgeByWorkspaceRoot(workspaceRoot, [
      'markdown',
      'text',
      'json',
      'config',
    ])
    const existingByPath = new Map(existingDocuments.map((document) => [document.path, document]))
    const snapshotsByPath = new Map(
      this.repository
        .listFileIndexByWorkspaceRoot(workspaceRoot, ['markdown', 'text', 'json', 'config'])
        .map((snapshot) => [snapshot.path, snapshot]),
    )
    const activePaths = new Set<string>()

    let upserted = 0
    let reindexed = 0
    let skipped = 0

    for (const file of scannedFiles) {
      const existing = existingByPath.get(file.path) ?? null
      const snapshot = snapshotsByPath.get(file.path) ?? null

      try {
        const outcome = await this.syncDocumentFile(file, existing, snapshot, currentRuntime)
        if (!outcome) {
          continue
        }

        activePaths.add(file.path)
        if (outcome === 'upserted') {
          upserted += 1
          continue
        }
        if (outcome === 'reindexed') {
          reindexed += 1
          continue
        }
        skipped += 1
      } catch (error) {
        skipped += 1
        Log.tag('KnowledgeIngestionService').warn('knowledge document sync failed', {
          path: file.path,
          error: AppError.getMessage(error),
        })
      }
    }

    let removed = 0
    for (const existing of existingDocuments) {
      if (activePaths.has(existing.path)) {
        continue
      }

      try {
        await this.mutationService.deleteKnowledge(existing.id)
        removed += 1
      } catch (error) {
        Log.tag('KnowledgeIngestionService').warn('knowledge document delete failed', {
          path: existing.path,
          error: AppError.getMessage(error),
        })
      }
    }

    this.lastSyncByWorkspace.set(workspaceRoot, Date.now())
    return {
      workspaceRoot,
      scanned: scannedFiles.length,
      upserted,
      reindexed,
      removed,
      skipped,
      forced: options.force ?? false,
    }
  }

  async syncCodeCandidates(
    workspaceRoot: string,
    options: Pick<KnowledgeSearchOptions, 'pathHints' | 'symbolHints' | 'documentIds'>,
  ): Promise<KnowledgeCodeSyncResult> {
    if (workspaceRoot.isBlank) {
      throw new AppError('VALIDATION', '同步代码知识时必须提供 workspaceRoot')
    }

    const currentRuntime = this.mutationService.getCurrentIndexRuntime()
    const candidateDocuments = await this.workspaceStore.listCodeCandidates({
      workspaceRoot,
      pathHints: options.pathHints ?? [],
      symbolHints: options.symbolHints ?? [],
    })
    const explicitIds = new Set(options.documentIds ?? [])
    const existingCodeDocuments = this.repository.listKnowledgeByWorkspaceRoot(workspaceRoot, ['code'])
    const existingByPath = new Map(existingCodeDocuments.map((document) => [document.path, document]))
    const snapshotsByPath = new Map(
      this.repository
        .listFileIndexByWorkspaceRoot(workspaceRoot, ['code'])
        .map((snapshot) => [snapshot.path, snapshot]),
    )
    const candidateIds: string[] = []
    const activePaths = new Set<string>()
    let upserted = 0
    let reindexed = 0
    let skipped = 0

    for (const candidate of candidateDocuments) {
      const existing = existingByPath.get(candidate.document.path) ?? null
      const snapshot = snapshotsByPath.get(candidate.document.path) ?? null

      try {
        const synced = await this.syncPreparedDocument(candidate, existing, snapshot, currentRuntime)
        activePaths.add(candidate.document.path)
        candidateIds.push(synced.knowledgeId)

        if (synced.outcome === 'upserted') {
          upserted += 1
          continue
        }
        if (synced.outcome === 'reindexed') {
          reindexed += 1
          continue
        }
        skipped += 1
      } catch (error) {
        skipped += 1
        Log.tag('KnowledgeIngestionService').warn('knowledge code candidate sync failed', {
          path: candidate.document.path,
          error: AppError.getMessage(error),
        })
      }
    }

    const removed = await this.cleanupStaleCodeKnowledge(
      workspaceRoot,
      existingCodeDocuments,
      activePaths,
    )

    return {
      workspaceRoot,
      candidateIds: explicitIds.size
        ? candidateIds.filter((id) => explicitIds.has(id))
        : candidateIds,
      scanned: candidateDocuments.length,
      upserted,
      reindexed,
      removed,
      skipped,
    }
  }

  private async syncDocumentFile(
    file: Parameters<KnowledgeWorkspaceStore['prepareDocument']>[0],
    existing: KnowledgeRecord | null,
    snapshot: KnowledgeFileIndexRecord | null,
    runtime: KnowledgeIndexRuntime,
  ): Promise<KnowledgeSyncOutcome | null> {
    if (existing && snapshot && this.matchesSnapshot(file, snapshot, existing.sourceKind)) {
      if (this.needsReindex(existing, snapshot, runtime)) {
        await this.mutationService.reindexKnowledge(existing.id)
        this.upsertSnapshot(existing.id, file, snapshot.contentHash, runtime, snapshot)
        return 'reindexed'
      }

      this.upsertSnapshot(existing.id, file, snapshot.contentHash, runtime, snapshot)
      return 'skipped'
    }

    const prepared = await this.workspaceStore.prepareDocument(file)
    if (!prepared) {
      return null
    }

    const synced = await this.syncPreparedDocument(prepared, existing, snapshot, runtime)
    return synced.outcome
  }

  private async syncPreparedDocument(
    prepared: KnowledgeWorkspacePreparedDocument | KnowledgeWorkspaceCodeCandidate,
    existing: KnowledgeRecord | null,
    snapshot: KnowledgeFileIndexRecord | null,
    runtime: KnowledgeIndexRuntime,
  ): Promise<{ knowledgeId: string; outcome: KnowledgeSyncOutcome }> {
    const normalizedContentHash = prepared.contentHash

    if (
      existing
      && existing.sourceKind === prepared.document.sourceKind
      && this.buildNormalizedContentHash(existing.content) === normalizedContentHash
    ) {
      if (this.needsReindex(existing, snapshot, runtime)) {
        const saved = await this.mutationService.reindexKnowledge(existing.id)
        this.upsertSnapshot(saved.id, prepared.file, normalizedContentHash, runtime, snapshot)
        return {
          knowledgeId: saved.id,
          outcome: 'reindexed',
        }
      }

      this.upsertSnapshot(existing.id, prepared.file, normalizedContentHash, runtime, snapshot)
      return {
        knowledgeId: existing.id,
        outcome: 'skipped',
      }
    }

    const saved = await this.mutationService.upsertKnowledge(prepared.document)
    this.upsertSnapshot(saved.id, prepared.file, normalizedContentHash, runtime, snapshot)
    return {
      knowledgeId: saved.id,
      outcome: 'upserted',
    }
  }

  private async cleanupStaleCodeKnowledge(
    workspaceRoot: string,
    existingDocuments: KnowledgeRecord[],
    activePaths: Set<string>,
  ): Promise<number> {
    let removed = 0

    for (const existing of existingDocuments) {
      if (activePaths.has(existing.path)) {
        continue
      }

      try {
        const inspection = await this.workspaceStore.inspectIndexedFile(
          workspaceRoot,
          existing.path,
          existing.sourceKind,
        )
        if (inspection.exists && inspection.indexable) {
          continue
        }

        await this.mutationService.deleteKnowledge(existing.id)
        removed += 1
      } catch (error) {
        Log.tag('KnowledgeIngestionService').warn('knowledge stale code cleanup failed', {
          path: existing.path,
          error: AppError.getMessage(error),
        })
      }
    }

    return removed
  }

  private matchesSnapshot(
    file: Parameters<KnowledgeWorkspaceStore['prepareDocument']>[0],
    snapshot: KnowledgeFileIndexRecord,
    sourceKind: KnowledgeRecord['sourceKind'],
  ): boolean {
    return (
      snapshot.sourceKind === sourceKind &&
      snapshot.sourceKind === file.sourceKind &&
      snapshot.fileSize === file.fileSize &&
      snapshot.modifiedAt === file.modifiedAt
    )
  }

  private needsReindex(
    existing: KnowledgeRecord,
    snapshot: KnowledgeFileIndexRecord | null,
    runtime: KnowledgeIndexRuntime,
  ): boolean {
    return (
      existing.indexStatus !== MemoryIndexStatuses.READY ||
      existing.chunkCount <= 0 ||
      existing.indexTextHash.isBlank ||
      existing.embeddingProvider !== runtime.provider ||
      existing.embeddingModel !== runtime.model ||
      (!!snapshot && snapshot.indexRuntimeKey !== runtime.indexRuntimeKey)
    )
  }

  private upsertSnapshot(
    knowledgeId: string,
    file: KnowledgeWorkspacePreparedDocument['file'],
    contentHash: string,
    runtime: KnowledgeIndexRuntime,
    snapshot: KnowledgeFileIndexRecord | null,
  ): void {
    const now = Date.now()
    this.repository.upsertFileIndex({
      knowledgeId,
      workspaceRoot: file.workspaceRoot,
      path: file.path,
      sourceKind: file.sourceKind,
      fileSize: file.fileSize,
      modifiedAt: file.modifiedAt,
      contentHash,
      indexRuntimeKey: runtime.indexRuntimeKey,
      createdAt: snapshot?.createdAt ?? now,
      updatedAt: now,
      lastSeenAt: now,
    })
  }

  private buildNormalizedContentHash(content: string): string {
    return createHash('sha1').update(content.trim()).digest('hex')
  }
}

export { KnowledgeIngestionService }
export type { KnowledgeCodeSyncResult }
