import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import type { MemoryRecord } from '@shared/types'

import { useMemorySettings } from '@hooks/settings/memory/useMemorySettings'
import {
  buildMemoryPageStats,
  isProjectScopedMemory,
  isReviewCandidate,
} from '@/features/memory/models/memoryPageStats'
import { useI18n } from '@/i18n'
import {
  getMemoryWorkspaceRoot,
  normalizeWorkspaceRootPath,
  readMemoryMetaString,
  shortWorkspaceFolderLabel,
} from '@utils/memory'

export function useMemoryPageModel() {
  const { locale, t } = useI18n()
  const [searchParams, setSearchParams] = useSearchParams()
  const [assistantOpen, setAssistantOpen] = useState(false)
  const selectedWorkspaceRoot = readMemoryMetaString(searchParams.get('workspaceRoot'))
  const selectedProjectName = readMemoryMetaString(searchParams.get('projectName'))
  const normalizedSelectedWorkspaceRoot = normalizeWorkspaceRootPath(selectedWorkspaceRoot)
  const selectedProjectLabel = selectedWorkspaceRoot
    ? (selectedProjectName ?? shortWorkspaceFolderLabel(selectedWorkspaceRoot))
    : null
  const setWorkspaceScope = useCallback(
    (workspaceRoot: Nullable<string>): void => {
      const nextSearchParams = new URLSearchParams(searchParams)
      nextSearchParams.delete('mode')

      if (workspaceRoot) {
        nextSearchParams.set('workspaceRoot', workspaceRoot)
        nextSearchParams.set('projectName', shortWorkspaceFolderLabel(workspaceRoot))
      } else {
        nextSearchParams.delete('workspaceRoot')
        nextSearchParams.delete('projectName')
      }

      nextSearchParams.delete('returnProjectId')

      setSearchParams(nextSearchParams)
    },
    [searchParams, setSearchParams]
  )
  const memoryWorkspaceFilter = useCallback(
    (memory: MemoryRecord): boolean => {
      if (!normalizedSelectedWorkspaceRoot) {
        return true
      }

      return (
        normalizeWorkspaceRootPath(getMemoryWorkspaceRoot(memory)) ===
        normalizedSelectedWorkspaceRoot
      )
    },
    [normalizedSelectedWorkspaceRoot]
  )
  const vm = useMemorySettings({
    inspectOnSelect: true,
    memoryFilter: memoryWorkspaceFilter,
    filterResetKey: normalizedSelectedWorkspaceRoot ?? '__all__',
    emptyLabel: normalizedSelectedWorkspaceRoot
      ? t('memoryPage.emptyWorkspaceMemories')
      : t('memory.empty'),
  })
  const { memories, allMemories, selectedId } = vm.records
  const stats = useMemo(() => buildMemoryPageStats(memories, locale, t), [locale, memories, t])
  const projectStats = useMemo(
    () => buildMemoryPageStats(allMemories.filter(isProjectScopedMemory), locale, t),
    [allMemories, locale, t]
  )
  const candidates = useMemo(
    () => memories.filter((memory) => !memory.archived && isReviewCandidate(memory)),
    [memories]
  )
  const busy = vm.overview.loading || vm.overview.submitting

  return {
    assistantOpen,
    setAssistantOpen,
    busy,
    candidates,
    normalizedSelectedWorkspaceRoot,
    projectStats,
    selectedId,
    selectedProjectLabel,
    selectedWorkspaceRoot,
    setWorkspaceScope,
    stats,
    t,
    vm,
  }
}

export type MemoryPageModel = ReturnType<typeof useMemoryPageModel>
