import { type KeyboardEvent, useEffect, useMemo, useState } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useLatest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { WorkbenchGitPanelSessionProps } from '@/features/workbench/components/git/workbenchGitPanelProps'
import {
  buildCommitPanelGroups,
  type CommitPanelGroupId,
  type CommitPanelPrimaryAction,
  deriveCommitPanelGitPaths,
  deriveCommitPanelSelectedItem,
  deriveRollbackTargetItems,
  deriveSelectedCommitItems,
  deriveVisibleCommitPanelItems,
  isCommitPanelEditableKeyboardTarget,
  pruneCommitPanelSelectedPaths,
  resolveRelativeCommitPanelPath,
} from '@/features/workbench/models/git/commitPanel.model'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import { buildWorkbenchGitCommitDraft } from '@/features/workbench/models/git/workbenchGitModel'
import { rendererIpc } from '@/ipc'

export interface UseWorkbenchCommitPanelArgs {
  git: WorkbenchGitPanelSessionProps
  onOpenDiff: (item: WorkbenchGitChangeItem) => void
  onOpenFile: (path: string) => Promise<void> | void
}

export function useWorkbenchCommitPanel({
  git: {
    sessionId,
    gitSshKeyPath,
    summary,
    changeItems,
    hasUnsavedOpenTabs,
    isLoading,
    error,
    selectedFilePath,
    onRefresh,
  },
  onOpenDiff,
  onOpenFile,
}: UseWorkbenchCommitPanelArgs) {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const onRefreshLatest = useLatest(onRefresh)
  const [commitMessage, setCommitMessage] = useState('')
  const [commitAction, setCommitAction] = useState<Nullable<CommitPanelPrimaryAction>>(null)
  const [isGeneratingCommitMessage, setIsGeneratingCommitMessage] = useState(false)
  const [pendingFileAction, setPendingFileAction] = useState<Nullable<string>>(null)
  const [selectedChangePath, setSelectedChangePath] = useState<Nullable<string>>(null)
  const [selectedCommitPaths, setSelectedCommitPaths] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<CommitPanelGroupId>>(
    () => new Set()
  )

  const status = toNullable(summary?.status)
  const isCommitting = isPresent(commitAction)

  const groupItems = useMemo(() => buildCommitPanelGroups(changeItems), [changeItems])
  const commitGroups = useMemo(
    () =>
      groupItems.map((group) => ({
        ...group,
        label:
          group.id === 'changed'
            ? t('workbench.commitGroupChanged')
            : t('workbench.commitGroupUnversioned'),
      })),
    [groupItems, t]
  )

  const selectedItem = useMemo(
    () => deriveCommitPanelSelectedItem(changeItems, selectedChangePath, selectedFilePath),
    [changeItems, selectedChangePath, selectedFilePath]
  )

  const rollbackTargetItems = useMemo(
    () => deriveRollbackTargetItems(changeItems, selectedCommitPaths, selectedItem),
    [changeItems, selectedCommitPaths, selectedItem]
  )

  const selectedCommitItems = useMemo(
    () => deriveSelectedCommitItems(changeItems, selectedCommitPaths),
    [changeItems, selectedCommitPaths]
  )
  const selectedCommitGitPaths = useMemo(
    () => deriveCommitPanelGitPaths(selectedCommitItems),
    [selectedCommitItems]
  )

  const visibleChangeItems = useMemo(
    () => deriveVisibleCommitPanelItems(commitGroups, expandedGroups),
    [commitGroups, expandedGroups]
  )

  const commitDraft = useMemo(
    () =>
      buildWorkbenchGitCommitDraft(
        selectedCommitItems.length ? selectedCommitItems : changeItems,
        locale
      ),
    [changeItems, locale, selectedCommitItems]
  )

  useEffect(() => {
    setSelectedCommitPaths((current) => pruneCommitPanelSelectedPaths(current, changeItems))
  }, [changeItems])

  function warnUnsavedOpenTabs(): boolean {
    if (!hasUnsavedOpenTabs) {
      return false
    }

    messageLatest.current.warning({
      title: t('workbench.gitUnsavedBlockedTitle'),
      description: t('workbench.gitUnsavedBlockedDescription'),
    })
    return true
  }

  function selectChange(item: WorkbenchGitChangeItem): void {
    setSelectedChangePath(item.path)
  }

  function openChangeDiff(item: WorkbenchGitChangeItem): void {
    setSelectedChangePath(item.path)
    onOpenDiff(item)
  }

  function openChangeFile(item: WorkbenchGitChangeItem): void {
    setSelectedChangePath(item.path)
    void onOpenFile(item.path)
  }

  function toggleGroup(groupId: CommitPanelGroupId): void {
    setExpandedGroups((current) => {
      const next = new Set(current)
      if (next.has(groupId)) {
        next.delete(groupId)
        return next
      }

      next.add(groupId)
      return next
    })
  }

  function toggleGroupSelection(items: WorkbenchGitChangeItem[]): void {
    if (items.isEmpty) {
      return
    }

    const paths = items.map((item) => item.path)
    const shouldDeselect = paths.every((path) => selectedCommitPaths.has(path))
    setSelectedCommitPaths((current) => {
      const next = new Set(current)
      for (const path of paths) {
        if (shouldDeselect) {
          next.delete(path)
        } else {
          next.add(path)
        }
      }
      return next
    })

    if (shouldDeselect && selectedChangePath && paths.includes(selectedChangePath)) {
      setSelectedChangePath(null)
    } else if (!shouldDeselect && !selectedChangePath) {
      setSelectedChangePath(toNullable(paths[0]))
    }
  }

  function toggleFileSelection(item: WorkbenchGitChangeItem): void {
    setSelectedCommitPaths((current) => {
      const next = new Set(current)
      if (next.has(item.path)) {
        next.delete(item.path)
      } else {
        next.add(item.path)
      }
      return next
    })
    setSelectedChangePath(item.path)
  }

  function selectRelativeChange(offset: number): void {
    const nextPath = resolveRelativeCommitPanelPath(visibleChangeItems, selectedItem, offset)
    if (isPresent(nextPath)) {
      setSelectedChangePath(nextPath)
    }
  }

  function selectAllChanges(): void {
    setSelectedCommitPaths(new Set(changeItems.map((item) => item.path)))
    if (!selectedChangePath) {
      setSelectedChangePath(toNullable(changeItems[0]?.path))
    }
  }

  async function rollbackItems(items: WorkbenchGitChangeItem[]): Promise<void> {
    if (items.isEmpty || pendingFileAction) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    const confirmed =
      items.length === 1
        ? window.confirm(tLatest.current('workbench.gitDiscardConfirm', { path: items[0].path }))
        : window.confirm(
            tLatest.current('workbench.gitDiscardSelectedConfirm', { count: items.length })
          )

    if (!confirmed) {
      return
    }

    try {
      setPendingFileAction(items.length === 1 ? `discard:${items[0].path}` : 'discard:selected')
      for (const item of items) {
        await Result.unwrap(
          await rendererIpc.workspace.performWorkspaceGitFileAction(sessionId, item.path, 'discard')
        )
      }

      const discardedPaths = new Set(items.map((item) => item.path))
      setSelectedCommitPaths((current) => {
        const next = new Set(current)
        for (const path of discardedPaths) {
          next.delete(path)
        }
        return next
      })
      if (selectedChangePath && discardedPaths.has(selectedChangePath)) {
        setSelectedChangePath(null)
      }
      await onRefreshLatest.current()
      messageLatest.current.success({
        title: tLatest.current('workbench.gitDiscardSuccessTitle'),
        description:
          items.length === 1
            ? items[0].path
            : tLatest.current('workbench.commitGroupFileCount', { count: items.length }),
      })
    } catch (actionError) {
      const appError = AppError.from(actionError)
      messageLatest.current.open({
        title: tLatest.current('workbench.gitFileActionFailedTitle'),
        description:
          appError.message.trim() || tLatest.current('workbench.gitFileActionFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefreshLatest.current()
    } finally {
      setPendingFileAction(null)
    }
  }

  async function rollbackChanges(): Promise<void> {
    await rollbackItems(rollbackTargetItems)
  }

  async function rollbackSingleChange(item: WorkbenchGitChangeItem): Promise<void> {
    setSelectedChangePath(item.path)
    await rollbackItems([item])
  }

  async function commitChanges(): Promise<void> {
    if (!summary?.repository || status?.isClean || isCommitting) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    try {
      setCommitAction('commit')
      const result = Result.unwrap(
        await rendererIpc.workspace.commitWorkspaceGitChanges(
          sessionId,
          locale,
          commitMessage.trim() || undefined,
          optionalWhen(selectedCommitGitPaths.length, selectedCommitGitPaths)
        )
      )
      setCommitMessage('')
      await onRefreshLatest.current()
      messageLatest.current.success({
        title: tLatest.current('workbench.gitCommitSuccessTitle'),
        description: tLatest.current('workbench.gitCommitSuccessDescription', {
          sha: result.commit.commitSha.slice(0, 7),
          files: result.commit.changedFiles,
        }),
      })
    } catch (commitError) {
      const appError = AppError.from(commitError)
      messageLatest.current.open({
        title: tLatest.current('workbench.gitCommitFailedTitle'),
        description:
          appError.message.trim() || tLatest.current('workbench.gitCommitFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefreshLatest.current()
    } finally {
      setCommitAction(null)
    }
  }

  async function pushChanges(): Promise<void> {
    if (!summary?.repository || isCommitting) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    if (!window.confirm(tLatest.current('workbench.gitPushConfirm'))) {
      return
    }

    try {
      setCommitAction('push')
      const uploadResult = Result.unwrap(
        await rendererIpc.workspace.performWorkspaceGitAction(sessionId, 'upload', {
          sshKeyPath: gitSshKeyPath,
        })
      )
      await onRefreshLatest.current()
      messageLatest.current.success({
        title: tLatest.current('workbench.gitUploadSuccessTitle'),
        description: tLatest.current('workbench.gitRemoteActionSuccessDescription', {
          branch: uploadResult.action.branch,
        }),
      })
    } catch (pushError) {
      const appError = AppError.from(pushError)
      messageLatest.current.open({
        title: tLatest.current('workbench.gitUploadFailedTitle'),
        description:
          appError.message.trim() || tLatest.current('workbench.gitRemoteActionFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefreshLatest.current()
    } finally {
      setCommitAction(null)
    }
  }

  async function generateCommitMessage(): Promise<void> {
    if (!summary?.repository || status?.isClean || isGeneratingCommitMessage) {
      return
    }

    try {
      setIsGeneratingCommitMessage(true)
      const result = Result.unwrap(
        await rendererIpc.workspace.generateWorkspaceGitCommitMessage(
          sessionId,
          locale,
          optionalWhen(selectedCommitGitPaths.length, selectedCommitGitPaths)
        )
      )
      setCommitMessage(result.message?.trim() || commitDraft || '')
    } catch (generateError) {
      const appError = AppError.from(generateError)
      messageLatest.current.open({
        title: tLatest.current('workbench.gitGenerateCommitMessageFailedTitle'),
        description:
          appError.message.trim() ||
          tLatest.current('workbench.gitGenerateCommitMessageFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsGeneratingCommitMessage(false)
    }
  }

  function handleCommitPanelKeyDown(event: KeyboardEvent<HTMLElement>): void {
    const isPrimaryShortcut = event.metaKey || event.ctrlKey

    if (isPrimaryShortcut && event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      void commitChanges()
      return
    }

    if (
      event.target instanceof HTMLElement &&
      isCommitPanelEditableKeyboardTarget(event.target.tagName, event.target.isContentEditable)
    ) {
      return
    }

    if (isPrimaryShortcut && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      selectAllChanges()
      return
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        selectRelativeChange(1)
        break
      case 'ArrowUp':
        event.preventDefault()
        selectRelativeChange(-1)
        break
      case ' ':
        if (selectedItem) {
          event.preventDefault()
          toggleFileSelection(selectedItem)
        }
        break
      case 'Enter':
        if (selectedItem) {
          event.preventDefault()
          openChangeDiff(selectedItem)
        }
        break
      case 'Backspace':
      case 'Delete':
        event.preventDefault()
        void rollbackChanges()
        break
      default:
        break
    }
  }

  return {
    t,
    summary,
    changeItems,
    isLoading,
    error,
    hasUnsavedOpenTabs,
    status,
    isCommitting,
    commitMessage,
    setCommitMessage,
    commitDraft,
    commitGroups,
    expandedGroups,
    selectedItem,
    selectedCommitPaths,
    pendingFileAction,
    commitAction,
    isGeneratingCommitMessage,
    rollbackTargetItems,
    toggleGroup,
    toggleGroupSelection,
    toggleFileSelection,
    selectChange,
    openChangeDiff,
    openChangeFile,
    rollbackSingleChange,
    rollbackChanges,
    commitChanges,
    pushChanges,
    generateCommitMessage,
    handleCommitPanelKeyDown,
  }
}
