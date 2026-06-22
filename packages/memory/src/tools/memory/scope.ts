import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryKind, MemoryRecord, SessionLineageContext } from '@velaros/core/types'
import {
  normalizeSessionLineageId,
  normalizeSessionLineageIdList,
} from '@velaros/core/utils/sessionLineage'
import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import type { MemoryScope, MemoryToolContext, SaveMemoryInput, SearchMemoriesInput } from './schema'

function buildSessionMemoryMetadata(
  metadata: Record<string, unknown> | undefined,
  sessionId: string,
  lineage?: LooseOptional<SessionLineageContext>,
  workspaceContextId?: LooseOptional<string>
): Record<string, unknown> {
  const normalizedSessionId = sessionId.trim()
  if (normalizedSessionId.isBlank) return metadata ?? {}
  const normalizedLineage = buildSessionLineageMetadata(lineage, normalizedSessionId)
  const normalizedContextId = workspaceContextId?.trim()

  return {
    ...metadata,
    sessionId: readStringScalar(metadata?.sessionId) ?? normalizedSessionId,
    sourceSessionId: readStringScalar(metadata?.sourceSessionId) ?? normalizedSessionId,
    workspaceContextId: readStringScalar(metadata?.workspaceContextId) ??
      (normalizedContextId || undefined),
    sessionLineage: metadata?.sessionLineage ?? normalizedLineage,
  }
}

function buildSessionLineageMetadata(
  lineage: LooseOptional<SessionLineageContext>,
  fallbackSessionId: string
): Record<string, unknown> {
  const sessionId = lineage?.sessionId?.trim() || fallbackSessionId
  const branchId = normalizeSessionLineageId(lineage?.activeBranchId)
  const visibleBranchIds = normalizeSessionLineageIdList(lineage?.visibleBranchIds)
  const activeCheckpointId = normalizeSessionLineageId(lineage?.activeCheckpointId)
  const cutoffTimestamp = numberOrNull(lineage?.cutoffTimestamp)

  return {
    schemaVersion: 1,
    sessionId,
    branchId: branchId || undefined,
    visibleBranchIds,
    activeCheckpointId: activeCheckpointId || undefined,
    cutoffTimestamp: toOptional(cutoffTimestamp),
  }
}

function readStringMetadata(metadata: Record<string, unknown> | undefined, key: string): string {
  const value = metadata?.[key]
  return trimmedStringOrEmpty(value)
}

async function getActiveWorkspaceRoot(ctx: MemoryToolContext): Promise<string> {
  const overview = await ctx.system.getOverview()
  return overview.activeWorkspaceRoot?.trim() ?? ''
}

function shouldDefaultWorkspaceScopeForKind(kind: MemoryKind): boolean {
  return kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
}

async function resolveSaveMemoryScope(
  input: SaveMemoryInput,
  ctx: MemoryToolContext
): Promise<MemoryScope> {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const metadataWorkspaceRoot = readStringMetadata(input.metadata, 'workspaceRoot')
  const defaultWorkspaceRoot = shouldDefaultWorkspaceScopeForKind(input.kind)
    ? await getActiveWorkspaceRoot(ctx)
    : ''
  const workspaceRoot = explicitWorkspaceRoot || metadataWorkspaceRoot || defaultWorkspaceRoot
  const taskKey = input.taskKey?.trim() || readStringMetadata(input.metadata, 'taskKey')

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

function shouldDefaultWorkspaceScopeForSearch(kinds: MemoryKind[] | undefined): boolean {
  return (
    !!kinds?.length &&
    kinds.every(
      (kind) =>
        kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
    )
  )
}

async function resolveSearchMemoryScope(
  input: Pick<SearchMemoriesInput, 'kinds' | 'workspaceRoot' | 'taskKey'>,
  ctx: MemoryToolContext
): Promise<MemoryScope> {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const defaultWorkspaceRoot = shouldDefaultWorkspaceScopeForSearch(input.kinds)
    ? await getActiveWorkspaceRoot(ctx)
    : ''
  const workspaceRoot = explicitWorkspaceRoot || defaultWorkspaceRoot
  const taskKey = input.taskKey?.trim()

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

function applyMemoryScopeMetadata(
  metadata: Record<string, unknown>,
  scope: MemoryScope
): Record<string, unknown> {
  return {
    ...metadata,
    workspaceRoot: toOptional(scope.workspaceRoot),
    taskKey: toOptional(scope.taskKey),
  }
}

function ensureMemoryScopeCompatible(existing: MemoryRecord, scope: MemoryScope): void {
  if (!scope.workspaceRoot) return

  const existingWorkspaceRoot = readStringMetadata(existing.metadata, 'workspaceRoot')
  if (!existingWorkspaceRoot || existingWorkspaceRoot === scope.workspaceRoot) return

  throw new Error('mergeWithMemoryId 指向了其他工作区的记忆，已阻止跨项目合并。')
}

export {
  applyMemoryScopeMetadata,
  buildSessionMemoryMetadata,
  ensureMemoryScopeCompatible,
  getActiveWorkspaceRoot,
  readStringMetadata,
  resolveSaveMemoryScope,
  resolveSearchMemoryScope,
  shouldDefaultWorkspaceScopeForKind,
  shouldDefaultWorkspaceScopeForSearch,
}
