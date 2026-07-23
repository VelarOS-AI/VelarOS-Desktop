/**
 * WorkbenchIssuesPanel — workbench 左栏「问题」席位。
 *
 * agent 干活时顺手发现的界外问题（flag_task 登记进项目问题库）在这里集中管理：
 * 按 projectRoot 拉取 + 订阅主进程账本推送实时更新；用户可多选/全选并行修复
 * 或忽略，完成/失败的条目可展开只读回放修复过程。状态一律以 IPC 返回与推送为
 * 准，本组件不造状态机。卡片形态复用 CardKit 零件（ActionCard.stack + Kit）。
 */
import { type ReactElement,useEffect, useMemo, useState } from 'react'
import {
  CaretRightIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  FileTextIcon,
  FlagPennantIcon,
  WarningCircleIcon,
  WrenchIcon,
} from '@phosphor-icons/react'

import { isEmpty } from '@velaros/core'
import type {
  FlaggedTaskRecord,
  FlaggedTaskStatus,
  ScheduledTaskTranscriptBlock,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { ActionCard } from '@velaros/ui/product/layout/ActionCard'
import {
  CardDisclosure,
  CardFooter,
  CardMeta,
  type CardPillTone,
  CardResultBlock,
  CardStatusPill,
} from '@velaros/ui/product/layout/CardKit'
import { workbenchHost } from '@velaros/workbench/host'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'

import styles from './WorkbenchIssuesPanel.module.css'

interface WorkbenchIssuesPanelProps {
  projectRoot: string
}

type LoadState = 'loading' | 'ready' | 'error'

type TranscriptView =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; blocks: ScheduledTaskTranscriptBlock[] }

const ToneByStatus: Record<FlaggedTaskStatus, CardPillTone> = {
  pending: 'info',
  queued: 'info',
  running: 'info',
  completed: 'success',
  failed: 'error',
  dismissed: 'neutral',
}

/** 排序权重：待处理/排队/修复中在前，完成/失败/忽略靠后。 */
const StatusRank: Record<FlaggedTaskStatus, number> = {
  pending: 0,
  queued: 1,
  running: 2,
  failed: 3,
  completed: 4,
  dismissed: 5,
}

function statusIcon(status: FlaggedTaskStatus): ReactElement {
  switch (status) {
    case 'queued':
    case 'running':
      return <CircleNotchIcon size={16} weight="bold" className={styles.spin} />
    case 'completed':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'failed':
      return <WarningCircleIcon size={16} weight="fill" />
    default:
      return <FlagPennantIcon size={16} weight="fill" />
  }
}

function upsertRecord(
  list: readonly FlaggedTaskRecord[],
  record: FlaggedTaskRecord
): FlaggedTaskRecord[] {
  const index = list.findIndex((item) => item.suggestion.id === record.suggestion.id)
  if (index === -1) return [...list, record]
  const next = list.slice()
  next[index] = record
  return next
}

function formatRelative(rtf: Intl.RelativeTimeFormat, timestamp: number): string {
  const diffSec = Math.round((timestamp - Date.now()) / 1000)
  const absSec = Math.abs(diffSec)
  if (absSec < 60) return rtf.format(diffSec, 'second')
  const diffMin = Math.round(diffSec / 60)
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute')
  const diffHour = Math.round(diffMin / 60)
  if (Math.abs(diffHour) < 24) return rtf.format(diffHour, 'hour')
  return rtf.format(Math.round(diffHour / 24), 'day')
}

function summarizeToolArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args)
  if (isEmpty(entries)) return ''
  const serialized = JSON.stringify(args)
  return serialized.length > 160 ? `${serialized.slice(0, 157)}…` : serialized
}

export function WorkbenchIssuesPanel({ projectRoot }: WorkbenchIssuesPanelProps): ReactElement {
  const { locale, t } = useWorkbenchI18n()
  const [records, setRecords] = useState<readonly FlaggedTaskRecord[]>([])
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [openTranscripts, setOpenTranscripts] = useState<ReadonlySet<string>>(new Set())
  const [transcripts, setTranscripts] = useState<Record<string, TranscriptView>>({})

  const relativeTimeFormat = useMemo(
    () => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }),
    [locale]
  )

  // 按 projectRoot 拉取权威列表；切换项目时重置本地视图状态。
  useEffect(() => {
    let cancelled = false
    setLoadState('loading')
    setRecords([])
    setSelectedIds(new Set())
    setOpenTranscripts(new Set())
    setTranscripts({})
    void workbenchHost.kernel.sessions
      .listFlaggedTasksByRoot(projectRoot)
      .then((result) => {
        if (cancelled) return
        if (result.ok && result.data) {
          setRecords(result.data)
          setLoadState('ready')
          return
        }
        setLoadState('error')
      })
      .catch(() => {
        if (!cancelled) setLoadState('error')
      })
    return () => {
      cancelled = true
    }
  }, [projectRoot])

  // 订阅主进程账本推送，只消费属于当前项目根的事件。
  useEffect(() => {
    const unsubscribe = workbenchHost.kernel.sessions.onFlaggedTaskChanged((event) => {
      if (event.workspaceRoot !== projectRoot) return
      setRecords((previous) => upsertRecord(previous, event.record))
    })
    return unsubscribe
  }, [projectRoot])

  const sortedRecords = useMemo(
    () =>
      records
        .slice()
        .sort(
          (a, b) =>
            StatusRank[a.status] - StatusRank[b.status] || b.updatedAt - a.updatedAt
        ),
    [records]
  )

  const pendingRecords = useMemo(
    () => sortedRecords.filter((record) => record.status === 'pending'),
    [sortedRecords]
  )
  // 选中集与 pending 求交:条目被采纳/忽略后自动从计数中脱落。
  const selectedPendingIds = useMemo(
    () =>
      pendingRecords
        .filter((record) => selectedIds.has(record.suggestion.id))
        .map((record) => record.suggestion.id),
    [pendingRecords, selectedIds]
  )
  const allPendingSelected =
    pendingRecords.length > 0 && selectedPendingIds.length === pendingRecords.length

  function toggleSelect(taskId: string): void {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  function toggleSelectAll(): void {
    setSelectedIds(
      allPendingSelected
        ? new Set()
        : new Set(pendingRecords.map((record) => record.suggestion.id))
    )
  }

  function applyRecords(updated: readonly FlaggedTaskRecord[]): void {
    setRecords((previous) => {
      let next: readonly FlaggedTaskRecord[] = previous
      for (const record of updated) next = upsertRecord(next, record)
      return next
    })
  }

  async function fixSelected(): Promise<void> {
    if (isEmpty(selectedPendingIds) || bulkBusy) return
    setBulkBusy(true)
    try {
      const result = await workbenchHost.kernel.sessions.acceptFlaggedTasks(selectedPendingIds)
      if (result.ok && result.data) applyRecords(result.data)
      setSelectedIds(new Set())
    } finally {
      setBulkBusy(false)
    }
  }

  async function dismissSelected(): Promise<void> {
    if (isEmpty(selectedPendingIds) || bulkBusy) return
    setBulkBusy(true)
    try {
      const results = await Promise.all(
        selectedPendingIds.map((taskId) => workbenchHost.kernel.sessions.dismissFlaggedTask(taskId))
      )
      const updated: FlaggedTaskRecord[] = []
      for (const result of results) if (result.ok) updated.push(result.data)
      applyRecords(updated)
      setSelectedIds(new Set())
    } finally {
      setBulkBusy(false)
    }
  }

  function toggleTranscript(taskId: string): void {
    setOpenTranscripts((previous) => {
      const next = new Set(previous)
      if (next.has(taskId)) {
        next.delete(taskId)
        return next
      }
      next.add(taskId)
      return next
    })
    if (openTranscripts.has(taskId) || transcripts[taskId]) return
    setTranscripts((previous) => ({ ...previous, [taskId]: { status: 'loading' } }))
    void workbenchHost.kernel.sessions
      .getFlaggedTaskDetail(taskId)
      .then((result) => {
        setTranscripts((previous) => ({
          ...previous,
          [taskId]:
            result.ok && result.data
              ? { status: 'loaded', blocks: result.data.transcript }
              : { status: 'error' },
        }))
      })
      .catch(() => {
        setTranscripts((previous) => ({ ...previous, [taskId]: { status: 'error' } }))
      })
  }

  const statusLabel: Record<FlaggedTaskStatus, string> = {
    pending: t('workbench.issuesStatusPending'),
    queued: t('workbench.issuesStatusQueued'),
    running: t('workbench.issuesStatusRunning'),
    completed: t('workbench.issuesStatusCompleted'),
    failed: t('workbench.issuesStatusFailed'),
    dismissed: t('workbench.issuesStatusDismissed'),
  }

  return (
    <section className={styles.panel}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <FlagPennantIcon size={14} weight="duotone" className={styles.titleIcon} />
          <span className={styles.title}>{t('workbench.issuesToolWindow')}</span>
          {records.length > 0 && <span className={styles.countBadge}>{records.length}</span>}
        </div>
      </header>

      {pendingRecords.length > 0 && (
        <div className={styles.toolbar}>
          <div className={styles.selectAllControl}>
            <Checkbox
              size="sm"
              checked={allPendingSelected}
              indeterminate={!allPendingSelected && selectedPendingIds.length > 0}
              disabled={bulkBusy}
              onCheckedChange={toggleSelectAll}
            />
            <button
              type="button"
              className={styles.selectAllLabel}
              disabled={bulkBusy}
              onClick={toggleSelectAll}
            >
              {t('workbench.issuesSelectAll')}
            </button>
          </div>
          <div className={styles.toolbarActions}>
            <Button
              size="sm"
              variant="ghost"
              disabled={isEmpty(selectedPendingIds) || bulkBusy}
              onClick={() => void dismissSelected()}
            >
              {t('workbench.issuesDismissSelected')}
            </Button>
            <Button
              size="sm"
              disabled={isEmpty(selectedPendingIds) || bulkBusy}
              onClick={() => void fixSelected()}
            >
              {bulkBusy && <CircleNotchIcon size={12} weight="bold" className={styles.spin} />}
              {t('workbench.issuesFixSelected', { count: selectedPendingIds.length })}
            </Button>
          </div>
        </div>
      )}

      <ScrollArea className={styles.scroll}>
        <div className={styles.list}>
          {loadState === 'loading' ? (
            <p className={styles.notice}>{t('workbench.issuesLoading')}</p>
          ) : loadState === 'error' ? (
            <p className={styles.notice}>{t('workbench.issuesLoadFailed')}</p>
          ) : isEmpty(sortedRecords) ? (
            <div className={styles.empty}>
              <FlagPennantIcon size={22} weight="duotone" className={styles.emptyIcon} />
              <p className={styles.emptyText}>{t('workbench.issuesEmpty')}</p>
            </div>
          ) : (
            sortedRecords.map((record) => {
              const { suggestion } = record
              const tone = ToneByStatus[record.status]
              const fileCount = suggestion.files.length
              const isPending = record.status === 'pending'
              const isTerminal = record.status === 'completed' || record.status === 'failed'
              const transcriptOpen = openTranscripts.has(suggestion.id)
              const transcript = transcripts[suggestion.id]

              return (
                <div key={suggestion.id} className={styles.cardRow}>
                  {isPending && (
                    <Checkbox
                      size="sm"
                      className={styles.rowCheckbox}
                      checked={selectedIds.has(suggestion.id)}
                      disabled={bulkBusy}
                      onCheckedChange={() => toggleSelect(suggestion.id)}
                    />
                  )}
                  <ActionCard
                    layout="stack"
                    tone={tone}
                    className={styles.card}
                    muted={record.status === 'dismissed'}
                    icon={statusIcon(record.status)}
                    title={
                      <span className={styles.cardTitleRow}>
                        <span className={styles.cardTitleText}>{suggestion.title}</span>
                        <CardStatusPill tone={tone}>{statusLabel[record.status]}</CardStatusPill>
                        {record.duplicateCount > 0 && (
                          <CardStatusPill tone="warning" size="mini">
                            {t('workbench.issuesDuplicateCount', {
                              count: record.duplicateCount + 1,
                            })}
                          </CardStatusPill>
                        )}
                      </span>
                    }
                  >
                    <p className={styles.tldr}>{suggestion.tldr}</p>

                    {isTerminal && !!record.summary && (
                      <CardResultBlock tone={tone} role="status">
                        {record.summary}
                      </CardResultBlock>
                    )}

                    <CardDisclosure summary={t('workbench.issuesShowPrompt')}>
                      <pre className={styles.prompt}>{suggestion.prompt}</pre>
                      {fileCount > 0 && (
                        <ul className={styles.fileList}>
                          {suggestion.files.map((file) => (
                            <li key={file} className={styles.fileItem}>
                              <FileTextIcon
                                size={12}
                                weight="regular"
                                className={styles.fileIcon}
                              />
                              <span className={styles.filePath}>{file}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardDisclosure>

                    {isTerminal && (
                      <div className={styles.transcriptSection}>
                        <button
                          type="button"
                          className={styles.transcriptToggle}
                          data-open={transcriptOpen}
                          onClick={() => toggleTranscript(suggestion.id)}
                        >
                          <CaretRightIcon
                            size={11}
                            weight="bold"
                            className={styles.transcriptCaret}
                          />
                          <span>{t('workbench.issuesShowTranscript')}</span>
                        </button>
                        {transcriptOpen && (
                          <IssuesTranscript
                            view={transcript}
                            emptyLabel={t('workbench.issuesTranscriptEmpty')}
                            loadingLabel={t('workbench.issuesTranscriptLoading')}
                            errorLabel={t('workbench.issuesTranscriptError')}
                            thinkingLabel={t('workbench.issuesTranscriptThinking')}
                          />
                        )}
                      </div>
                    )}

                    <CardFooter align="between">
                      <CardMeta icon={<FileTextIcon size={12} weight="regular" />}>
                        {t('workbench.issuesFileCount', { count: fileCount })}
                      </CardMeta>
                      <CardMeta>{formatRelative(relativeTimeFormat, record.updatedAt)}</CardMeta>
                    </CardFooter>
                  </ActionCard>
                </div>
              )
            })
          )}
        </div>
      </ScrollArea>
    </section>
  )
}

function IssuesTranscript({
  view,
  emptyLabel,
  loadingLabel,
  errorLabel,
  thinkingLabel,
}: {
  view: TranscriptView | undefined
  emptyLabel: string
  loadingLabel: string
  errorLabel: string
  thinkingLabel: string
}): ReactElement {
  if (!view || view.status === 'loading')
    return <p className={styles.transcriptNotice}>{loadingLabel}</p>
  if (view.status === 'error')
    return <p className={styles.transcriptNotice}>{errorLabel}</p>
  if (isEmpty(view.blocks)) return <p className={styles.transcriptNotice}>{emptyLabel}</p>

  return (
    <div className={styles.transcript}>
      {view.blocks.map((block, index) => {
        if (block.kind === 'text')
          return (
            <p key={index} className={styles.transcriptText}>
              {block.text}
            </p>
          )
        if (block.kind === 'thinking')
          return (
            <details key={index} className={styles.transcriptThinking}>
              <summary className={styles.transcriptThinkingSummary}>{thinkingLabel}</summary>
              <p className={styles.transcriptThinkingText}>{block.text}</p>
            </details>
          )
        const argsSummary = summarizeToolArgs(block.args)
        return (
          <div key={block.toolCallId || index} className={styles.transcriptTool}>
            <span className={styles.transcriptToolName}>
              <WrenchIcon size={11} weight="regular" />
              {block.toolName}
            </span>
            {!!argsSummary && <code className={styles.transcriptToolArgs}>{argsSummary}</code>}
            {!!block.error && <span className={styles.transcriptToolError}>{block.error}</span>}
          </div>
        )
      })}
    </div>
  )
}
