import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react'
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  GitBranchIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummary,
  WorkspaceGitFileAction,
  WorkspaceGitLogEntry,
} from '@shared/types'
import { Button, FileTypeIcon, Input, ScrollArea, Select, type SelectOption } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import {
  buildWorkbenchGitDiffLines,
  buildWorkbenchUntrackedPreviewDiff,
} from '@/features/workbench/models/git/workbenchGitDiffModel'
import { type WorkbenchGitChangeGroupId, type WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'

interface WorkbenchChangesPanelProps {
  sessionId: string
  projectRoot: string
  summary: SystemWorkspaceGitSummary | null
  changeItems: WorkbenchGitChangeItem[]
  hasUnsavedOpenTabs: boolean
  isLoading: boolean
  error: string | null
  selectedFilePath: string | null
  onRefresh: () => Promise<void> | void
  onRepositoryChanged: () => Promise<void> | void
  onOpenFile: (path: string) => void
}

interface WorkbenchGitDiffPreview {
  path: string
  scope: SystemWorkspaceGitDiffResult['scope'] | 'untracked'
  diff: string
  truncated: boolean
}

interface WorkbenchCommitDiffPreview {
  commitSha: string
  diff: string
  truncated: boolean
}

const ChangeGroups: WorkbenchGitChangeGroupId[] = ['staged', 'unstaged', 'untracked']

function groupLabel(group: WorkbenchGitChangeGroupId, t: ReturnType<typeof useI18n>['t']): string {
  if (group === 'staged') {
    return t('workbench.gitGroupStaged')
  }

  if (group === 'untracked') {
    return t('workbench.gitGroupUntracked')
  }

  return t('workbench.gitGroupUnstaged')
}

function statusTitle(item: WorkbenchGitChangeItem): string {
  return `${item.indexStatus}${item.workTreeStatus} ${item.path}`.trim()
}

export function WorkbenchChangesPanel({
  sessionId,
  projectRoot,
  summary,
  changeItems,
  hasUnsavedOpenTabs,
  isLoading,
  error,
  selectedFilePath,
  onRefresh,
  onRepositoryChanged,
  onOpenFile,
}: WorkbenchChangesPanelProps): ReactElement {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const [selectedChangePath, setSelectedChangePath] = useState<string | null>(null)
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null)
  const [diffPreview, setDiffPreview] = useState<WorkbenchGitDiffPreview | null>(null)
  const [isLoadingDiff, setIsLoadingDiff] = useState(false)
  const [diffError, setDiffError] = useState<string | null>(null)
  const [commitDiffPreview, setCommitDiffPreview] = useState<WorkbenchCommitDiffPreview | null>(
    null
  )
  const [isLoadingCommitDiff, setIsLoadingCommitDiff] = useState(false)
  const [commitDiffError, setCommitDiffError] = useState<string | null>(null)
  const [gitLog, setGitLog] = useState<SystemWorkspaceGitLogResult | null>(null)
  const [isLoadingLog, setIsLoadingLog] = useState(false)
  const [gitLogError, setGitLogError] = useState<string | null>(null)
  const [logSearch, setLogSearch] = useState('')
  const [selectedLogBranch, setSelectedLogBranch] = useState<string | null>(null)
  const [pendingFileAction, setPendingFileAction] = useState<string | null>(null)
  const [newBranchName, setNewBranchName] = useState('')
  const [pendingBranchAction, setPendingBranchAction] = useState<string | null>(null)
  const status = summary?.status ?? null
  const branch = status?.branch ?? t('common.unknown')
  const branches = summary?.branches ?? []
  const branchNamesKey = branches.map((entry) => entry.name).join('\n')
  const logBranch = selectedLogBranch ?? status?.branch ?? branches[0]?.name ?? ''
  const isBranchBusy = pendingBranchAction !== null
  const branchBlockedReason = hasUnsavedOpenTabs
    ? t('workbench.gitUnsavedBlockedDescription')
    : status?.changedFiles
      ? t('workbench.gitBranchDirtyBlockedDescription')
      : null
  const branchOptions = useMemo<SelectOption<string>[]>(
    () =>
      (summary?.branches ?? []).map((entry) => ({
        value: entry.name,
        label: entry.name,
        description: entry.current
          ? t('workbench.gitBranchCurrent')
          : entry.upstream
            ? t('workbench.gitBranchRemote', { upstream: entry.upstream })
            : t('workbench.gitBranchLocal'),
      })),
    [summary?.branches, t]
  )
  const selectedItem = useMemo(
    () =>
      changeItems.find((item) => item.path === selectedChangePath) ??
      changeItems.find((item) => item.path === selectedFilePath) ??
      changeItems[0] ??
      null,
    [changeItems, selectedChangePath, selectedFilePath]
  )
  const diffLines = useMemo(
    () => buildWorkbenchGitDiffLines(diffPreview?.diff ?? ''),
    [diffPreview?.diff]
  )
  const commitDiffLines = useMemo(
    () => buildWorkbenchGitDiffLines(commitDiffPreview?.diff ?? ''),
    [commitDiffPreview?.diff]
  )
  const filteredCommits = useMemo(() => {
    const commits = gitLog?.commits ?? []
    const query = logSearch.trim().toLowerCase()
    if (!query) {
      return commits
    }

    return commits.filter((commit) =>
      [
        commit.sha,
        commit.shortSha,
        commit.subject,
        commit.authorName,
        commit.authorEmail ?? '',
        commit.refs.join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    )
  }, [gitLog?.commits, logSearch])
  const selectedCommit = useMemo(
    () => filteredCommits.find((commit) => commit.sha === selectedCommitSha) ?? null,
    [filteredCommits, selectedCommitSha]
  )

  useEffect(() => {
    if (!branches.length) {
      setSelectedLogBranch(null)
      return
    }

    if (selectedLogBranch && branches.some((entry) => entry.name === selectedLogBranch)) {
      return
    }

    setSelectedLogBranch(status?.branch ?? branches[0]?.name ?? null)
  }, [branchNamesKey, branches, selectedLogBranch, status?.branch])

  useEffect(() => {
    if (!summary?.repository) {
      setGitLog(null)
      setGitLogError(null)
      setIsLoadingLog(false)
      return
    }

    let cancelled = false

    async function loadLog(): Promise<void> {
      setIsLoadingLog(true)
      setGitLogError(null)

      try {
        const result = Result.unwrap(
          await window.api.getWorkspaceGitLog(sessionId, {
            branch: logBranch || undefined,
            limit: 80,
          })
        )
        if (!cancelled) {
          setGitLog(result)
        }
      } catch (error) {
        if (!cancelled) {
          setGitLog(null)
          setGitLogError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (!cancelled) {
          setIsLoadingLog(false)
        }
      }
    }

    void loadLog()
    return () => {
      cancelled = true
    }
  }, [logBranch, sessionId, summary?.checkedAt, summary?.repository])

  useEffect(() => {
    if (!filteredCommits.length) {
      setSelectedCommitSha(null)
      return
    }

    if (!selectedCommitSha || !filteredCommits.some((commit) => commit.sha === selectedCommitSha)) {
      setSelectedCommitSha(filteredCommits[0]?.sha ?? null)
    }
  }, [filteredCommits, selectedCommitSha])

  useEffect(() => {
    if (!selectedItem) {
      setDiffPreview(null)
      setDiffError(null)
      setIsLoadingDiff(false)
      return
    }

    let cancelled = false

    async function loadDiff(): Promise<void> {
      setIsLoadingDiff(true)
      setDiffError(null)

      try {
        if (selectedItem.group === 'untracked') {
          const file = Result.unwrap(
            await window.api.readWorkbenchFile({
              projectRoot,
              path: selectedItem.path,
              maxChars: 40_000,
            })
          )

          if (!cancelled) {
            setDiffPreview({
              path: selectedItem.path,
              scope: 'untracked',
              diff: buildWorkbenchUntrackedPreviewDiff(file.content),
              truncated: file.truncated,
            })
          }
          return
        }

        const result = Result.unwrap(
          await window.api.getWorkspaceGitDiff(sessionId, {
            path: selectedItem.path,
            staged: selectedItem.group === 'staged',
            maxChars: 40_000,
          })
        )

        if (!cancelled) {
          setDiffPreview({
            path: selectedItem.path,
            scope: result.scope,
            diff: result.diff,
            truncated: result.truncated,
          })
        }
      } catch (error) {
        if (!cancelled) {
          setDiffPreview(null)
          setDiffError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (!cancelled) {
          setIsLoadingDiff(false)
        }
      }
    }

    void loadDiff()
    return () => {
      cancelled = true
    }
  }, [projectRoot, selectedItem, sessionId])

  useEffect(() => {
    if (!selectedCommit) {
      setCommitDiffPreview(null)
      setCommitDiffError(null)
      setIsLoadingCommitDiff(false)
      return
    }

    let cancelled = false
    const commit = selectedCommit

    async function loadCommitDiff(): Promise<void> {
      setIsLoadingCommitDiff(true)
      setCommitDiffError(null)

      try {
        const result = Result.unwrap(
          await window.api.getWorkspaceGitDiff(sessionId, {
            commitSha: commit.sha,
            maxChars: 60_000,
          })
        )

        if (!cancelled) {
          setCommitDiffPreview({
            commitSha: commit.sha,
            diff: result.diff,
            truncated: result.truncated,
          })
        }
      } catch (error) {
        if (!cancelled) {
          setCommitDiffPreview(null)
          setCommitDiffError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (!cancelled) {
          setIsLoadingCommitDiff(false)
        }
      }
    }

    void loadCommitDiff()
    return () => {
      cancelled = true
    }
  }, [selectedCommit, sessionId])

  function diffScopeLabel(scope: WorkbenchGitDiffPreview['scope']): string {
    if (scope === 'commit') {
      return t('workbench.gitDiffCommit')
    }

    if (scope === 'staged') {
      return t('workbench.gitDiffStaged')
    }

    if (scope === 'untracked') {
      return t('workbench.gitDiffUntracked')
    }

    return t('workbench.gitDiffWorking')
  }

  function openChange(item: WorkbenchGitChangeItem): void {
    setSelectedChangePath(item.path)
    onOpenFile(item.path)
  }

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

  function formatCommitDate(commit: WorkspaceGitLogEntry): string {
    if (!commit.authoredAt) {
      return '-'
    }

    return new Intl.DateTimeFormat(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(commit.authoredAt))
  }

  async function runFileAction(
    item: WorkbenchGitChangeItem,
    action: WorkspaceGitFileAction
  ): Promise<void> {
    const actionId = `${action}:${item.path}`
    if (pendingFileAction) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    if (
      action === 'discard' &&
      !window.confirm(t('workbench.gitDiscardConfirm', { path: item.path }))
    ) {
      return
    }

    try {
      setPendingFileAction(actionId)
      await Result.unwrap(
        await window.api.performWorkspaceGitFileAction(sessionId, item.path, action)
      )
      if (action === 'discard') {
        setSelectedChangePath(null)
      }
      await onRefresh()
      message.success({
        title: t(
          action === 'stage'
            ? 'workbench.gitStageSuccessTitle'
            : action === 'unstage'
              ? 'workbench.gitUnstageSuccessTitle'
              : 'workbench.gitDiscardSuccessTitle'
        ),
        description: item.path,
      })
    } catch (error) {
      const appError = AppError.from(error)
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

  function renderBranchBox(): ReactElement {
    return (
      <section className={styles.gitBranchBox}>
        <Select
          value={status?.branch ?? undefined}
          options={branchOptions}
          size="sm"
          disabled={!branchOptions.length || isBranchBusy || !!branchBlockedReason}
          placeholder={t('workbench.gitBranchSwitchPlaceholder')}
          onChange={(value) => void switchBranch(value)}
        />
        <form className={styles.gitBranchCreateRow} onSubmit={(event) => void createBranch(event)}>
          <Input
            size="sm"
            value={newBranchName}
            placeholder={t('workbench.gitBranchCreatePlaceholder')}
            disabled={isBranchBusy || hasUnsavedOpenTabs}
            onChange={(event) => setNewBranchName(event.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={isBranchBusy || hasUnsavedOpenTabs || !newBranchName.trim()}
          >
            {pendingBranchAction === 'create' ? (
              <SpinnerGapIcon size={14} className={styles.spinIcon} />
            ) : (
              <GitBranchIcon size={14} />
            )}
            {t('workbench.gitBranchCreate')}
          </Button>
        </form>
        {branchBlockedReason ? <p className={styles.gitBranchHint}>{branchBlockedReason}</p> : null}
      </section>
    )
  }

  function renderBranchList(): ReactElement {
    return (
      <section className={styles.gitBranchList}>
        <p className={styles.gitPaneSectionTitle}>{t('workbench.gitBranchLocal')}</p>
        {branches.map((entry) => (
          <button
            key={entry.name}
            type="button"
            className={styles.gitBranchRow}
            data-active={logBranch === entry.name ? 'true' : 'false'}
            onClick={() => setSelectedLogBranch(entry.name)}
          >
            <GitBranchIcon size={14} />
            <span className={styles.gitBranchName}>{entry.name}</span>
            {entry.current ? <span className={styles.gitBranchMark}>HEAD</span> : null}
            {entry.upstream ? <small>{entry.upstream}</small> : null}
          </button>
        ))}
      </section>
    )
  }

  async function switchBranch(targetBranch: string): Promise<void> {
    if (!targetBranch || targetBranch === status?.branch || isBranchBusy) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    if (status?.changedFiles) {
      message.warning({
        title: t('workbench.gitBranchDirtyBlockedTitle'),
        description: t('workbench.gitBranchDirtyBlockedDescription'),
      })
      return
    }

    try {
      setPendingBranchAction(`switch:${targetBranch}`)
      const result = Result.unwrap(
        await window.api.switchWorkspaceGitBranch(sessionId, targetBranch, locale)
      )
      await onRepositoryChanged()
      message.success({
        title: t('workbench.gitBranchSwitchSuccessTitle'),
        description: t('workbench.gitBranchSwitchSuccessDescription', {
          from: result.previousBranch ?? t('common.unknown'),
          to: result.branch,
        }),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('workbench.gitBranchActionFailedTitle'),
        description: appError.message.trim() || t('workbench.gitBranchActionFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefresh()
    } finally {
      setPendingBranchAction(null)
    }
  }

  async function createBranch(event: FormEvent): Promise<void> {
    event.preventDefault()

    const branchName = newBranchName.trim()
    if (!branchName || isBranchBusy) {
      return
    }

    if (warnUnsavedOpenTabs()) {
      return
    }

    try {
      setPendingBranchAction('create')
      const result = Result.unwrap(await window.api.createWorkspaceGitBranch(sessionId, branchName))
      setNewBranchName('')
      await onRefresh()
      message.success({
        title: t('workbench.gitBranchCreateSuccessTitle'),
        description: t('workbench.gitBranchCreateSuccessDescription', {
          branch: result.branch,
        }),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('workbench.gitBranchActionFailedTitle'),
        description: appError.message.trim() || t('workbench.gitBranchActionFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await onRefresh()
    } finally {
      setPendingBranchAction(null)
    }
  }

  function renderDiffPreview(): ReactElement {
    return (
      <section className={styles.gitDiffPreview}>
        <div className={styles.gitDiffHeader}>
          <p className={styles.gitDiffTitle}>{t('workbench.gitDiffPreview')}</p>
          {diffPreview ? (
            <span className={styles.gitDiffMeta}>{diffScopeLabel(diffPreview.scope)}</span>
          ) : null}
        </div>
        {isLoadingDiff ? (
          <p className={styles.gitDiffEmpty}>{t('workbench.gitDiffLoading')}</p>
        ) : diffError ? (
          <p className={styles.gitDiffEmpty}>{diffError}</p>
        ) : !selectedItem ? (
          <p className={styles.gitDiffEmpty}>{t('workbench.gitDiffSelectChange')}</p>
        ) : !diffPreview?.diff ? (
          <p className={styles.gitDiffEmpty}>{t('workbench.gitDiffEmpty')}</p>
        ) : (
          <div className={styles.gitDiffLines} aria-label={t('workbench.gitDiffPreview')}>
            {diffLines.map((line) => (
              <pre key={line.id} className={styles.gitDiffLine} data-kind={line.kind}>
                {line.text}
              </pre>
            ))}
            {diffPreview.truncated ? (
              <p className={styles.gitDiffTruncated}>{t('workbench.gitDiffTruncated')}</p>
            ) : null}
          </div>
        )}
      </section>
    )
  }

  function renderChangeGroups(): ReactElement {
    return (
      <>
        {ChangeGroups.map((group) => {
          const items = changeItems.filter((item) => item.group === group)
          if (!items.length) {
            return null
          }

          return (
            <section key={group} className={styles.gitChangeGroup}>
              <p className={styles.gitChangeGroupTitle}>
                {groupLabel(group, t)}
                <span>{items.length}</span>
              </p>
              <div className={styles.gitChangeList}>
                {items.map((item) => (
                  <div
                    key={`${item.group}:${item.path}:${item.statusCode}`}
                    className={styles.gitChangeItem}
                    data-active={selectedItem?.path === item.path ? 'true' : 'false'}
                    title={statusTitle(item)}
                  >
                    <button
                      type="button"
                      className={styles.gitChangeMain}
                      onClick={() => openChange(item)}
                    >
                      <FileTypeIcon fileName={item.path} size={15} />
                      <span className={styles.gitChangeCopy}>
                        <span className={styles.gitChangeName}>{item.fileName}</span>
                        <span className={styles.gitChangePath}>{item.path}</span>
                      </span>
                      <span className={styles.gitChangeStatus}>{item.statusCode}</span>
                    </button>
                    <span className={styles.gitChangeActions}>
                      {item.group === 'staged' ? (
                        <button
                          type="button"
                          title={t('workbench.gitUnstageFile')}
                          aria-label={t('workbench.gitUnstageFile')}
                          disabled={!!pendingFileAction}
                          onClick={(event) => {
                            event.stopPropagation()
                            void runFileAction(item, 'unstage')
                          }}
                        >
                          {pendingFileAction === `unstage:${item.path}` ? (
                            <SpinnerGapIcon size={12} className={styles.spinIcon} />
                          ) : (
                            <ArrowCounterClockwiseIcon size={12} />
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          title={t('workbench.gitStageFile')}
                          aria-label={t('workbench.gitStageFile')}
                          disabled={!!pendingFileAction}
                          onClick={(event) => {
                            event.stopPropagation()
                            void runFileAction(item, 'stage')
                          }}
                        >
                          {pendingFileAction === `stage:${item.path}` ? (
                            <SpinnerGapIcon size={12} className={styles.spinIcon} />
                          ) : (
                            <CheckIcon size={12} />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        title={t('workbench.gitDiscardFile')}
                        aria-label={t('workbench.gitDiscardFile')}
                        disabled={!!pendingFileAction}
                        onClick={(event) => {
                          event.stopPropagation()
                          void runFileAction(item, 'discard')
                        }}
                      >
                        {pendingFileAction === `discard:${item.path}` ? (
                          <SpinnerGapIcon size={12} className={styles.spinIcon} />
                        ) : (
                          <WarningCircleIcon size={12} />
                        )}
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )
        })}
      </>
    )
  }

  function renderWorkingTreeView(): ReactElement {
    return (
      <div className={styles.gitWorkingTreeView}>
        <ScrollArea className={styles.gitWorkingTreeList}>
          <div className={styles.gitSummaryPanel}>
            <div className={styles.gitBranchSummary}>
              <GitBranchIcon size={15} />
              <span>{branch}</span>
              {summary?.lineStats.changedFiles ? (
                <span className={styles.gitLineStats}>
                  <span>+{summary.lineStats.additions}</span>
                  <span>-{summary.lineStats.deletions}</span>
                </span>
              ) : null}
            </div>
            {status?.isClean ? (
              <p className={styles.gitCleanState}>{t('workbench.gitClean')}</p>
            ) : (
              renderChangeGroups()
            )}
          </div>
        </ScrollArea>
        {renderDiffPreview()}
      </div>
    )
  }

  function renderLogView(): ReactElement {
    return (
      <div className={styles.gitLogView}>
        <aside className={styles.gitLogBranchPane}>{renderBranchList()}</aside>
        <section className={styles.gitLogListPane}>
          <div className={styles.gitLogSearchBar}>
            <Input
              size="sm"
              variant="ghost"
              value={logSearch}
              placeholder={t('workbench.gitLogSearchPlaceholder')}
              onChange={(event) => setLogSearch(event.target.value)}
            />
          </div>
          <ScrollArea className={styles.gitLogScroll}>
            {isLoadingLog ? (
              <p className={styles.gitDiffEmpty}>{t('workbench.gitLogLoading')}</p>
            ) : gitLogError ? (
              <p className={styles.gitDiffEmpty}>{gitLogError}</p>
            ) : !filteredCommits.length ? (
              <p className={styles.gitDiffEmpty}>{t('workbench.gitLogEmpty')}</p>
            ) : (
              <div className={styles.gitCommitList}>
                {filteredCommits.map((commit) => (
                  <button
                    key={commit.sha}
                    type="button"
                    className={styles.gitCommitRow}
                    data-active={selectedCommit?.sha === commit.sha ? 'true' : 'false'}
                    onClick={() => setSelectedCommitSha(commit.sha)}
                  >
                    <span className={styles.gitCommitGraphDot} />
                    <span className={styles.gitCommitSubject}>{commit.subject}</span>
                    <span className={styles.gitCommitRefs}>
                      {commit.refs.slice(0, 2).join(', ')}
                    </span>
                    <span className={styles.gitCommitAuthor}>{commit.authorName}</span>
                    <span className={styles.gitCommitDate}>{formatCommitDate(commit)}</span>
                  </button>
                ))}
              </div>
            )}
          </ScrollArea>
        </section>
        <aside className={styles.gitCommitDetailPane}>
          {selectedCommit ? (
            <div className={styles.gitCommitDetail}>
              <p className={styles.gitCommitDetailTitle}>{selectedCommit.subject}</p>
              <dl>
                <div>
                  <dt>{t('workbench.gitCommitSha')}</dt>
                  <dd>{selectedCommit.shortSha}</dd>
                </div>
                <div>
                  <dt>{t('workbench.gitCommitAuthor')}</dt>
                  <dd>{selectedCommit.authorName}</dd>
                </div>
                <div>
                  <dt>{t('workbench.gitCommitDate')}</dt>
                  <dd>{formatCommitDate(selectedCommit)}</dd>
                </div>
                {selectedCommit.refs.length ? (
                  <div>
                    <dt>{t('workbench.gitCommitRefs')}</dt>
                    <dd>{selectedCommit.refs.join(', ')}</dd>
                  </div>
                ) : null}
              </dl>
              <section className={styles.gitCommitDiffPreview}>
                <p className={styles.gitPaneSectionTitle}>{t('workbench.gitDiffPreview')}</p>
                {isLoadingCommitDiff ? (
                  <p className={styles.gitDiffEmpty}>{t('workbench.gitDiffLoading')}</p>
                ) : commitDiffError ? (
                  <p className={styles.gitDiffEmpty}>{commitDiffError}</p>
                ) : !commitDiffPreview?.diff ? (
                  <p className={styles.gitDiffEmpty}>{t('workbench.gitDiffEmpty')}</p>
                ) : (
                  <div className={styles.gitDiffLines}>
                    {commitDiffLines.map((line) => (
                      <pre key={line.id} className={styles.gitDiffLine} data-kind={line.kind}>
                        {line.text}
                      </pre>
                    ))}
                    {commitDiffPreview.truncated ? (
                      <p className={styles.gitDiffTruncated}>{t('workbench.gitDiffTruncated')}</p>
                    ) : null}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <p className={styles.gitDiffEmpty}>{t('workbench.gitCommitSelect')}</p>
          )}
        </aside>
      </div>
    )
  }

  function renderBranchesView(): ReactElement {
    return (
      <div className={styles.gitBranchesView}>
        <section className={styles.gitBranchesMain}>
          <div className={styles.gitBranchSummary}>
            <GitBranchIcon size={15} />
            <span>{branch}</span>
            {status?.upstream ? <small>{status.upstream}</small> : null}
          </div>
          {renderBranchBox()}
          {renderBranchList()}
        </section>
      </div>
    )
  }

  return (
    <section className={styles.toolWindowPanel}>
      <div className={styles.gitIdeShell}>
        {!summary?.repository ? (
          <p className={styles.insightEmpty}>
            {isLoading ? t('workbench.gitLoading') : error || t('workbench.gitNoRepository')}
          </p>
        ) : (
          <div className={styles.gitIdeContent}>{renderLogView()}</div>
        )}
      </div>
    </section>
  )
}
