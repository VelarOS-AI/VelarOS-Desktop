import { MemoryIndexStatuses, MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'

import {
  getMemoryTaskOrBranchKey,
  getMemoryWorkspaceRoot,
  shortWorkspaceFolderLabel,
} from '@utils/memory'
import type { useI18n } from '@/i18n'

export interface MemoryKindMetric {
  kind: MemoryRecord['kind']
  label: string
  count: number
  percent: number
}

export interface ProjectScopeMetric {
  id: string
  label: string
  count: number
}

export interface MemoryPageStats {
  activeCount: number
  archivedCount: number
  candidateCount: number
  issueCount: number
  readyCount: number
  healthPercent: number
  chunkCount: number
  kindMetrics: MemoryKindMetric[]
  projectScopes: ProjectScopeMetric[]
  taskScopeCount: number
}

export function isReviewCandidate(memory: MemoryRecord): boolean {
  return (
    memory.source === 'agent:coding-memory-candidate' &&
    memory.metadata.reviewState === 'needs_review'
  )
}

export function isProjectScopedMemory(memory: MemoryRecord): boolean {
  return (
    memory.kind === MemoryKinds.PROJECT ||
    memory.kind === MemoryKinds.TASK ||
    !!getMemoryWorkspaceRoot(memory)
  )
}

export function buildMemoryPageStats(
  memories: MemoryRecord[],
  locale: string,
  t: ReturnType<typeof useI18n>['t']
): MemoryPageStats {
  const active = memories.filter((memory) => !memory.archived)
  const archivedCount = memories.length - active.length
  const candidateCount = active.filter(isReviewCandidate).length
  const issueCount = active.filter(
    (memory) => memory.indexStatus !== MemoryIndexStatuses.READY || !!memory.indexError
  ).length
  const readyCount = active.filter(
    (memory) => memory.indexStatus === MemoryIndexStatuses.READY
  ).length
  const healthPercent = !active.isEmpty ? Math.round((readyCount / active.length) * 100) : 100
  const chunkCount = active.reduce((total, memory) => total + Math.max(0, memory.chunkCount), 0)
  const countsByKind: Record<MemoryRecord['kind'], number> = {
    [MemoryKinds.SESSION]: 0,
    [MemoryKinds.USER]: 0,
    [MemoryKinds.PROJECT]: 0,
    [MemoryKinds.TASK]: 0,
    [MemoryKinds.FEEDBACK]: 0,
    [MemoryKinds.REFERENCE]: 0,
  }
  const projectScopeCounts = new Map<string, number>()
  const taskScopes = new Set<string>()

  for (const memory of active) {
    countsByKind[memory.kind] += 1

    const workspaceRoot = getMemoryWorkspaceRoot(memory)
    if (workspaceRoot) {
      projectScopeCounts.set(workspaceRoot, (projectScopeCounts.get(workspaceRoot) ?? 0) + 1)
    }

    const taskKey = getMemoryTaskOrBranchKey(memory)
    if (taskKey) {
      taskScopes.add(taskKey)
    }
  }

  const kindLabels: Record<MemoryRecord['kind'], string> = {
    [MemoryKinds.SESSION]: t('memory.kindSession'),
    [MemoryKinds.USER]: t('memory.kindUser'),
    [MemoryKinds.PROJECT]: t('memory.kindProject'),
    [MemoryKinds.TASK]: t('memory.kindTask'),
    [MemoryKinds.FEEDBACK]: t('memory.kindFeedback'),
    [MemoryKinds.REFERENCE]: t('memory.kindReference'),
  }
  const kindMetrics = Object.values(MemoryKinds).map((kind) => ({
    kind,
    label: kindLabels[kind],
    count: countsByKind[kind],
    percent: !active.isEmpty ? Math.round((countsByKind[kind] / active.length) * 100) : 0,
  }))
  const collator = new Intl.Collator(locale, { sensitivity: 'base' })
  const projectScopes = Array.from(projectScopeCounts.entries())
    .map(([scope, count]) => ({
      id: scope,
      label: shortWorkspaceFolderLabel(scope),
      count,
    }))
    .sort((left, right) => right.count - left.count || collator.compare(left.label, right.label))
    .slice(0, 5)

  return {
    activeCount: active.length,
    archivedCount,
    candidateCount,
    issueCount,
    readyCount,
    healthPercent,
    chunkCount,
    kindMetrics,
    projectScopes,
    taskScopeCount: taskScopes.size,
  }
}
