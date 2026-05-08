import { useEffect, useMemo, useState, type KeyboardEvent, type ReactElement } from 'react'
import {
  ArrowUpRightIcon,
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  CrosshairIcon,
  GearSixIcon,
  SparkleIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SystemWorkspaceGitSummary } from '@shared/types'
import { BubbleTooltip, FileTypeIcon, ScrollArea, Textarea } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import { getFilePresentationKind } from '@/utils/workspace/fileTypePresentation.utils'
import { buildWorkbenchGitCommitDraft, type WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'

interface WorkbenchCommitPanelProps {
  sessionId: string
  summary: SystemWorkspaceGitSummary | null
  changeItems: WorkbenchGitChangeItem[]
  hasUnsavedOpenTabs: boolean
  isLoading: boolean
  error: string | null
  selectedFilePath: string | null
  onRefresh: () => Promise<void> | void
  onOpenDiff: (item: WorkbenchGitChangeItem) => void
  onOpenFile: (path: string) => Promise<void> | void
}

type CommitGroupId = 'changed' | 'untracked'
type CommitAction = 'commit' | 'push'

function statusTitle(item: WorkbenchGitChangeItem): string {
  return `${item.indexStatus}${item.workTreeStatus} ${item.path}`.trim()
}

export function WorkbenchCommitPanel({
  sessionId,
  summary,
  changeItems,
  hasUnsavedOpenTabs,
  isLoading,
  error,
  selectedFilePath,
  onRefresh,
  onOpenDiff,
  onOpenFile,
}: WorkbenchCommitPanelProps): ReactElement {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const [commitMessage, setCommitMessage] = useState('')
  const [commitAction, setCommitAction] = useState<CommitAction | null>(null)
  const [isGeneratingCommitMessage, setIsGeneratingCommitMessage] = useState(false)
  const [pendingFileAction, setPendingFileAction] = useState<string | null>(null)
  const [selectedChangePath, setSelectedChangePath] = useState<string | null>(null)
  const [selectedCommitPaths, setSelectedCommitPaths] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<CommitGroupId>>(() => new Set())
  const status = summary?.status ?? null
  const isCommitting = commitAction !== null
  const trackedItems = useMemo(
    () => changeItems.filter((item) => item.group !== 'untracked'),
    [changeItems]
  )
  const untrackedItems = useMemo(
    () => changeItems.filter((item) => item.group === 'untracked'),
    [changeItems]
  )
  const commitGroups = useMemo(
    () =>
      [
        {
          id: 'changed' as const,
          label: t('workbench.commitGroupChanged'),
          items: trackedItems,
        },
        {
          id: 'untracked' as const,
          label: t('workbench.commitGroupUnversioned'),
          items: untrackedItems,
        },
      ].filter((group) => group.items.length > 0),
    [t, trackedItems, untrackedItems]
  )
  const selectedItem = useMemo(
    () =>
      changeItems.find((item) => item.path === selectedChangePath) ??
      changeItems.find((item) => item.path === selectedFilePath) ??
      changeItems[0] ??
      null,
    [changeItems, selectedChangePath, selectedFilePath]
  )
  const rollbackTargetItems = useMemo(() => {
    if (selectedCommitPaths.size) {
      return changeItems.filter((item) => selectedCommitPaths.has(item.path))
    }

    return selectedItem ? [selectedItem] : []
  }, [changeItems, selectedCommitPaths, selectedItem])
  const selectedCommitItems = useMemo(
    () => changeItems.filter((item) => selectedCommitPaths.has(item.path)),
    [changeItems, selectedCommitPaths]
  )
  const visibleChangeItems = useMemo(
    () => commitGroups.flatMap((group) => (expandedGroups.has(group.id) ? group.items : [])),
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
    setSelectedCommitPaths((current) => {
      if (!current.size) {
        return current
      }

      const existingPaths = new Set(changeItems.map((item) => item.path))
      const next = new Set([...current].filter((path) => existingPaths.has(path)))
      return next.size === current.size ? current : next
    })
  }, [changeItems])

  function warnUnsavedOpenTabs(): boolean {
    if (!hasUnsavedOpenTabs) {
      return false
    }

    message.warning({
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

  function toggleGroup(groupId: CommitGroupId): void {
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
    if (!items.length) {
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
      setSelectedChangePath(paths[0] ?? null)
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
    if (!visibleChangeItems.length) {
      return
    }

    const selectedIndex = selectedItem
      ? visibleChangeItems.findIndex((item) => item.path === selectedItem.path)
      : -1
    const nextIndex =
      selectedIndex < 0
        ? offset > 0
          ? 0
          : visibleChangeItems.length - 1
        : Math.min(Math.max(selectedIndex + offset, 0), visibleChangeItems.length - 1)

    setSelectedChangePath(visibleChangeItems[nextIndex]?.path ?? null)
  }

  function selectAllChanges(): void {
    setSelectedCommitPaths(new Set(changeItems.map((item) => item.path)))
    if (!selectedChangePath) {
      setSelectedChangePath(changeItems[0]?.path ?? null)
    }
  }

  function isEditableKeyboardTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false
    }

    return (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'BUTTON' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    )
  }

  async function rollbackItems(items: WorkbenchGitChangeItem[]): Promise<void> {
    if (!items.length || pendingFileAction) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    const confirmed =
      items.length === 1
        ? window.confirm(t('workbench.gitDiscardConfirm', { path: items[0].path }))
        : window.confirm(t('workbench.gitDiscardSelectedConfirm', { count: items.length }))

    if (!confirmed) {
      return
    }

    try {
      setPendingFileAction(items.length === 1 ? `discard:${items[0].path}` : 'discard:selected')
      for (const item of items) {
        await Result.unwrap(
          await window.api.performWorkspaceGitFileAction(sessionId, item.path, 'discard')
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
      await onRefresh()
      message.success({
        title: t('workbench.gitDiscardSuccessTitle'),
        description:
          items.length === 1
            ? items[0].path
            : t('workbench.commitGroupFileCount', { count: items.length }),
      })
    } catch (actionError) {
      const appError = AppError.from(actionError)
      message.open({
        title: t('workbench.gitFileActionFailedTitle'),
        description: appError.message.trim() || t('workbench.gitFileActionFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefresh()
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

  function handleCommitPanelKeyDown(event: KeyboardEvent<HTMLElement>): void {
    const isPrimaryShortcut = event.metaKey || event.ctrlKey

    if (isPrimaryShortcut && event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      void commitChanges()
      return
    }

    if (isEditableKeyboardTarget(event.target)) {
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
        await window.api.commitWorkspaceGitChanges(
          sessionId,
          locale,
          commitMessage.trim() || undefined,
          selectedCommitPaths.size ? [...selectedCommitPaths] : undefined
        )
      )
      setCommitMessage('')
      await onRefresh()
      message.success({
        title: t('workbench.gitCommitSuccessTitle'),
        description: t('workbench.gitCommitSuccessDescription', {
          sha: result.commit.commitSha.slice(0, 7),
          files: result.commit.changedFiles,
        }),
      })
    } catch (commitError) {
      const appError = AppError.from(commitError)
      message.open({
        title: t('workbench.gitCommitFailedTitle'),
        description: appError.message.trim() || t('workbench.gitCommitFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefresh()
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

    if (!window.confirm(t('workbench.gitPushConfirm'))) {
      return
    }

    try {
      setCommitAction('push')
      const uploadResult = Result.unwrap(
        await window.api.performWorkspaceGitAction(sessionId, 'upload')
      )
      await onRefresh()
      message.success({
        title: t('workbench.gitUploadSuccessTitle'),
        description: t('workbench.gitRemoteActionSuccessDescription', {
          branch: uploadResult.action.branch,
        }),
      })
    } catch (pushError) {
      const appError = AppError.from(pushError)
      message.open({
        title: t('workbench.gitUploadFailedTitle'),
        description: appError.message.trim() || t('workbench.gitRemoteActionFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefresh()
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
        await window.api.generateWorkspaceGitCommitMessage(
          sessionId,
          locale,
          selectedCommitPaths.size ? [...selectedCommitPaths] : undefined
        )
      )
      setCommitMessage(result.message?.trim() || commitDraft || '')
    } catch (generateError) {
      const appError = AppError.from(generateError)
      message.open({
        title: t('workbench.gitGenerateCommitMessageFailedTitle'),
        description:
          appError.message.trim() || t('workbench.gitGenerateCommitMessageFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsGeneratingCommitMessage(false)
    }
  }

  function renderFileRow(item: WorkbenchGitChangeItem): ReactElement {
    const fileKind = getFilePresentationKind({ fileName: item.fileName })
    const isSelectedForCommit = selectedCommitPaths.has(item.path)

    return (
      <div
        key={`${item.group}:${item.path}:${item.statusCode}`}
        className={styles.commitFileRow}
        data-active={selectedItem?.path === item.path ? 'true' : 'false'}
        data-selected={isSelectedForCommit ? 'true' : 'false'}
        title={statusTitle(item)}
      >
        <button
          type="button"
          className={styles.commitFileCheckbox}
          data-checked={isSelectedForCommit ? 'true' : 'false'}
          title={item.path}
          aria-label={item.path}
          onClick={() => toggleFileSelection(item)}
        >
          {isSelectedForCommit ? <CheckIcon size={9} weight="bold" /> : null}
        </button>
        <button
          type="button"
          className={styles.commitFileMain}
          onClick={() => selectChange(item)}
          onDoubleClick={() => openChangeDiff(item)}
        >
          <span className={styles.commitFileIcon} data-kind={fileKind}>
            <FileTypeIcon fileName={item.fileName} size={14} />
          </span>
          <span className={styles.commitFileName}>{item.fileName}</span>
          <span className={styles.commitFilePath}>{item.path}</span>
        </button>
        <span className={styles.commitFileStatus}>{item.statusCode}</span>
        <button
          type="button"
          className={styles.commitFileRollbackButton}
          title={t('workbench.gitRollback')}
          aria-label={t('workbench.gitRollback')}
          disabled={!!pendingFileAction || hasUnsavedOpenTabs}
          onClick={() => void rollbackSingleChange(item)}
        >
          {pendingFileAction === `discard:${item.path}` ? (
            <SpinnerGapIcon size={12} className={styles.spinIcon} />
          ) : (
            <ClockCounterClockwiseIcon size={12} />
          )}
        </button>
        <button
          type="button"
          className={styles.commitFileLocateButton}
          title={t('workbench.openChangedFile')}
          aria-label={t('workbench.openChangedFile')}
          onClick={() => openChangeFile(item)}
        >
          <CrosshairIcon size={12} />
        </button>
      </div>
    )
  }

  function renderChangeGroups(): ReactElement {
    return (
      <div className={styles.commitGroupList}>
        {commitGroups.map((group, index) => {
          const isExpanded = expandedGroups.has(group.id)
          const isSelected = group.items.some((item) => item.path === selectedItem?.path)
          const selectedGroupCount = group.items.filter((item) =>
            selectedCommitPaths.has(item.path)
          ).length
          const isGroupSelected = selectedGroupCount === group.items.length
          const isGroupPartial = selectedGroupCount > 0 && !isGroupSelected

          return (
            <section key={group.id} className={styles.commitGroup}>
              <div className={styles.commitGroupRow} data-active={isSelected ? 'true' : 'false'}>
                <button
                  type="button"
                  className={styles.commitDisclosureButton}
                  title={isExpanded ? t('workbench.treeCollapseAll') : t('workbench.treeExpandAll')}
                  aria-label={
                    isExpanded ? t('workbench.treeCollapseAll') : t('workbench.treeExpandAll')
                  }
                  onClick={() => toggleGroup(group.id)}
                >
                  {isExpanded ? <CaretDownIcon size={11} /> : <CaretRightIcon size={11} />}
                </button>
                <button
                  type="button"
                  className={styles.commitGroupCheckbox}
                  data-checked={isGroupSelected ? 'true' : 'false'}
                  data-partial={isGroupPartial ? 'true' : 'false'}
                  title={group.label}
                  aria-label={group.label}
                  onClick={() => toggleGroupSelection(group.items)}
                >
                  {isGroupSelected ? <CheckIcon size={9} weight="bold" /> : null}
                </button>
                <button
                  type="button"
                  className={styles.commitGroupMain}
                  onClick={() => toggleGroup(group.id)}
                >
                  <span className={styles.commitGroupTitle}>{group.label}</span>
                  <span className={styles.commitGroupCount}>
                    {t('workbench.commitGroupFileCount', { count: group.items.length })}
                  </span>
                </button>
              </div>
              {isExpanded ? (
                <div className={styles.commitFileList}>
                  {group.items.map((item) => renderFileRow(item))}
                </div>
              ) : null}
              {index < commitGroups.length - 1 ? (
                <span className={styles.commitGroupSpacer} aria-hidden="true" />
              ) : null}
            </section>
          )
        })}
      </div>
    )
  }

  function renderCommitButtons(): ReactElement {
    const rollbackLabel = t('workbench.gitRollback')
    const commitLabel = t('workbench.gitCommitAction')
    const pushLabel = t('workbench.gitUpload')

    return (
      <div className={styles.commitButtonRow}>
        <BubbleTooltip
          content={rollbackLabel}
          ariaLabel={rollbackLabel}
          delayDuration={80}
          sideOffset={6}
        >
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={rollbackLabel}
              disabled={!rollbackTargetItems.length || !!pendingFileAction || hasUnsavedOpenTabs}
              onClick={() => void rollbackChanges()}
            >
              {pendingFileAction === 'discard:selected' ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <ClockCounterClockwiseIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
        <BubbleTooltip
          content={commitLabel}
          ariaLabel={commitLabel}
          delayDuration={80}
          sideOffset={6}
        >
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={commitLabel}
              disabled={isCommitting || !status?.changedFiles || hasUnsavedOpenTabs}
              onClick={() => void commitChanges()}
            >
              {commitAction === 'commit' ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <CheckIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
        <BubbleTooltip content={pushLabel} ariaLabel={pushLabel} delayDuration={80} sideOffset={6}>
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={pushLabel}
              disabled={isCommitting || hasUnsavedOpenTabs || !summary?.repository}
              onClick={() => void pushChanges()}
            >
              {commitAction === 'push' ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <ArrowUpRightIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
      </div>
    )
  }

  function renderCommitFooterLeft(): ReactElement {
    const generateLabel = t('workbench.gitGenerateCommitMessage')

    return (
      <div className={styles.commitFooterLeft}>
        <span className={styles.commitSettingsGlyph} aria-hidden="true">
          <GearSixIcon size={16} />
        </span>
        <BubbleTooltip
          content={generateLabel}
          ariaLabel={generateLabel}
          delayDuration={80}
          sideOffset={6}
        >
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={generateLabel}
              disabled={isGeneratingCommitMessage || !status?.changedFiles}
              onClick={() => void generateCommitMessage()}
            >
              {isGeneratingCommitMessage ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <SparkleIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
      </div>
    )
  }

  return (
    <section className={styles.commitToolPanel} onKeyDown={handleCommitPanelKeyDown}>
      <div className={styles.panelHeader}>
        <div className={styles.panelTitleGroup}>
          <div className={styles.commitPanelTitleRow}>
            <span className={styles.panelTitle}>{t('workbench.commitToolWindow')}</span>
            {status?.changedFiles ? (
              <span
                className={styles.commitPanelCountBadge}
                title={t('workbench.gitCommitFileCount', { count: status.changedFiles })}
              >
                {status.changedFiles}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      {!summary?.repository ? (
        <p className={styles.panelEmpty}>
          {isLoading ? t('workbench.gitLoading') : error || t('workbench.gitNoRepository')}
        </p>
      ) : (
        <>
          <div className={styles.commitListPane} tabIndex={0}>
            <ScrollArea className={styles.commitChangeScroll}>
              <div className={styles.commitChangeContent}>
                {status?.isClean ? (
                  <p className={styles.gitCleanState}>{t('workbench.gitClean')}</p>
                ) : (
                  renderChangeGroups()
                )}
              </div>
            </ScrollArea>
          </div>
          <form className={styles.commitForm}>
            <Textarea
              className={styles.gitCommitInput}
              variant="ghost"
              size="sm"
              rows={6}
              value={commitMessage}
              placeholder={commitDraft || t('workbench.gitCommitPlaceholder')}
              disabled={isCommitting}
              onChange={(event) => setCommitMessage(event.target.value)}
            />
            {hasUnsavedOpenTabs ? (
              <p className={styles.gitCommitWarning}>
                {t('workbench.gitUnsavedBlockedDescription')}
              </p>
            ) : null}
            <div className={styles.gitCommitFooter}>
              {renderCommitFooterLeft()}
              {renderCommitButtons()}
            </div>
          </form>
        </>
      )}
    </section>
  )
}
