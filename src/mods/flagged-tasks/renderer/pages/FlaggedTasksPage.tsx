import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  FileTextIcon,
  FlagPennantIcon,
  PlayIcon,
  ProhibitIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { ChatStreamSnapshot, StreamWorkerThreadPayload } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent, Log } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { BusinessSurface } from '@velaros-ai/ui/product/layout/BusinessSurface'
import { type CardPillTone, CardStatusPill } from '@velaros-ai/ui/product/layout/CardKit'
import {
  TaskDetail,
  TaskDetailActionGroup,
  TaskDetailActions,
  TaskDetailHeader,
  TaskDetailRow,
  TaskDetailSection,
  TaskDetailSections,
  TaskList,
  TaskListRow,
  TaskReplay,
  TaskReplayBody,
  TaskReplayHeader,
  TaskWorkspace,
  TaskWorkspacePane,
  TaskWorkspaceRail,
} from '@velaros-ai/ui/product/layout/TaskWorkspace'

import {
  type FlaggedTaskRecord,
  FlaggedTaskSessionPrefix,
  type FlaggedTaskStatus,
} from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { WorkspaceSpaceStatusIcon } from '@components/business/workspace'
import { WorkerThreadThreadBody } from '@components/chat/conversation/worker-threads/WorkerThreadThreadBody'
import type { ChatSession, ChatWorkerThread } from '@hooks/chat'
import { applyWorkerThreadEventToSession } from '@hooks/chat/state/stream/chatStreamWorkerThreadState'
import { unattendedTranscriptToWorkerThread } from '@/features/tasks/unattended/unattendedTranscriptReplay'
import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { useFlaggedTasksPageModel } from '../hooks/useFlaggedTasksPageModel'
import {
  flaggedTaskHasExecution,
  getFlaggedTaskReplayStatus,
  getFlaggedTaskWorkspaceLabel,
} from '../models/flaggedTaskPresentation'

import styles from '../styles/FlaggedTasksPage.module.css'

const cx = StyleUtils.bindCx(styles)
const log = Log.tag('FlaggedTasksPage')

const StatusTone: Record<FlaggedTaskStatus, CardPillTone> = {
  pending: 'info',
  queued: 'info',
  running: 'info',
  completed: 'success',
  failed: 'error',
  dismissed: 'neutral',
}

function getRecordSpace(record: FlaggedTaskRecord): WorkspaceSpaceKind {
  return (
    record.suggestion.space ??
    (record.suggestion.workspaceRoot ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System)
  )
}

function formatTaskTimestamp(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

function applyWorkerPayload(
  current: Record<string, ChatWorkerThread>,
  sourceSessionId: string,
  payload: StreamWorkerThreadPayload
): Record<string, ChatWorkerThread> {
  const session = {
    id: sourceSessionId,
    workerThreads: Object.values(current),
    updatedAt: 0,
  } as ChatSession
  const next = applyWorkerThreadEventToSession(session, payload)
  return Object.fromEntries(next.workerThreads.map((thread) => [thread.threadId, thread]))
}

export default function FlaggedTasksPage(): ReactElement {
  const { t } = useI18n()
  const model = useFlaggedTasksPageModel()
  const getTaskDetail = model.getDetail
  const [selectedTaskId, setSelectedTaskId] = useState<Nullable<string>>(null)
  const [executionTaskId, setExecutionTaskId] = useState<Nullable<string>>(null)
  const [submittingTaskId, setSubmittingTaskId] = useState<Nullable<string>>(null)
  const [loadingReplayTaskId, setLoadingReplayTaskId] = useState<Nullable<string>>(null)
  const [threadsByTaskId, setThreadsByTaskId] = useState<Record<string, ChatWorkerThread>>({})

  const selectedRecord = useMemo(
    () => model.records.find((record) => record.suggestion.id === selectedTaskId) ?? null,
    [model.records, selectedTaskId]
  )
  const executionRecord = useMemo(
    () => model.records.find((record) => record.suggestion.id === executionTaskId) ?? null,
    [executionTaskId, model.records]
  )
  const executionThread = executionTaskId ? (threadsByTaskId[executionTaskId] ?? null) : null

  useEffect(() => {
    if (!selectedTaskId) return
    if (model.records.some((record) => record.suggestion.id === selectedTaskId)) return
    setSelectedTaskId(null)
    setExecutionTaskId(null)
  }, [model.records, selectedTaskId])

  useEffect(() => {
    const off = rendererIpc.chat.onStreamEvent((envelope) => {
      if (!envelope.sourceSessionId.startsWith(FlaggedTaskSessionPrefix)) return
      if (envelope.event.type !== 'worker-thread') return
      const payload = envelope.event.payload

      setThreadsByTaskId((current) =>
        applyWorkerPayload(current, envelope.sourceSessionId, payload)
      )
    })
    return off
  }, [])

  const runningSessionIds = useMemo(
    () =>
      model.records
        .filter((record) => record.status === 'queued' || record.status === 'running')
        .map((record) => `${FlaggedTaskSessionPrefix}${record.suggestion.id}`),
    [model.records]
  )
  useEffect(() => {
    if (isEmpty(runningSessionIds)) return
    let active = true
    const recover = async (): Promise<void> => {
      try {
        const snapshots = await rendererIpc.chat.getChatStreamSnapshots({
          cursors: runningSessionIds.map((sessionId) => ({ sessionId, afterSequence: 0 })),
        })
        if (!active) return
        setThreadsByTaskId((current) => {
          let next = current
          for (const snapshot of snapshots) next = applyWorkerSnapshot(next, snapshot)
          return next
        })
      } catch (error) {
        log.debug('恢复建议任务执行流快照失败，等待后续流事件修正状态', {
          error: String(error),
        })
      }
    }
    void recover()
    return () => {
      active = false
    }
  }, [runningSessionIds])

  const loadReplay = useCallback(
    async (record: FlaggedTaskRecord): Promise<void> => {
      const taskId = record.suggestion.id
      setExecutionTaskId(taskId)
      if (threadsByTaskId[taskId]) return
      if (record.status === 'queued' || record.status === 'running') return

      setLoadingReplayTaskId(taskId)
      const detail = await getTaskDetail(taskId)
      setLoadingReplayTaskId(null)
      if (!detail) return
      setThreadsByTaskId((current) => ({
        ...current,
        [taskId]: unattendedTranscriptToWorkerThread({
          runId: taskId,
          taskId,
          taskName: detail.record.suggestion.title,
          prompt: detail.record.suggestion.prompt,
          startedAt: detail.record.suggestion.createdAt,
          finishedAt: detail.record.updatedAt,
          status: getFlaggedTaskReplayStatus(detail.record.status),
          detail: detail.record.summary,
          blocks: detail.transcript,
        }),
      }))
    },
    [getTaskDetail, threadsByTaskId]
  )

  useEffect(() => {
    if (!executionRecord || executionThread) return
    if (executionRecord.status === 'queued' || executionRecord.status === 'running') return
    if (loadingReplayTaskId === executionRecord.suggestion.id) return
    void loadReplay(executionRecord)
  }, [executionRecord, executionThread, loadReplay, loadingReplayTaskId])

  const startTask = useCallback(
    async (record: FlaggedTaskRecord): Promise<void> => {
      const taskId = record.suggestion.id
      if (submittingTaskId) return
      setSelectedTaskId(taskId)
      setExecutionTaskId(taskId)
      setSubmittingTaskId(taskId)
      const ok = await model.accept(taskId)
      setSubmittingTaskId(null)
      if (!ok) setExecutionTaskId(null)
    },
    [model, submittingTaskId]
  )

  const dismissTask = useCallback(
    async (record: FlaggedTaskRecord): Promise<void> => {
      const taskId = record.suggestion.id
      if (submittingTaskId) return
      setSubmittingTaskId(taskId)
      await model.dismiss(taskId)
      setSubmittingTaskId(null)
    },
    [model, submittingTaskId]
  )

  const restoreTask = useCallback(
    async (record: FlaggedTaskRecord): Promise<void> => {
      const taskId = record.suggestion.id
      if (submittingTaskId) return
      setSubmittingTaskId(taskId)
      await model.restore(taskId)
      setSubmittingTaskId(null)
    },
    [model, submittingTaskId]
  )

  return (
    <main className={cx('root')}>
      <TaskWorkspace detailOpen={isPresent(selectedRecord)}>
        <TaskWorkspaceRail>
          <div className={cx('scrollArea')}>
            <div className={cx('content')}>
              <div className={cx('pageHeader')}>
                <div className={cx('pageHeading')}>
                  <Title level={2}>{t('flaggedTasksPage.title')}</Title>
                  <span className={cx('pageDescription')}>{t('flaggedTasksPage.description')}</span>
                </div>
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  shape="round"
                  label={t('common.refresh')}
                  onClick={() => void model.refresh()}
                >
                  <ArrowClockwiseIcon size={17} />
                </IconButton>
              </div>

              <section aria-label={t('flaggedTasksPage.title')}>
                {model.loading ? (
                  <div className={cx('loadingRow')}>
                    <Spin spinning />
                  </div>
                ) : isEmpty(model.records) ? (
                  <div className={cx('emptyState')}>
                    <FlagPennantIcon size={22} weight="duotone" />
                    <span>{t('flaggedTasksPage.empty')}</span>
                  </div>
                ) : (
                  <TaskList>
                    {model.records.map((record) => (
                      <FlaggedTaskListRow
                        key={record.suggestion.id}
                        record={record}
                        selected={selectedTaskId === record.suggestion.id}
                        submitting={submittingTaskId === record.suggestion.id}
                        onSelect={() => {
                          setSelectedTaskId(record.suggestion.id)
                          setExecutionTaskId(null)
                        }}
                        onStart={() => void startTask(record)}
                        onRestore={() => void restoreTask(record)}
                      />
                    ))}
                  </TaskList>
                )}
              </section>
            </div>
          </div>
        </TaskWorkspaceRail>

        {!!selectedRecord && (
          <TaskWorkspacePane ariaLabel={selectedRecord.suggestion.title}>
            <FlaggedTaskDetailPanel
              record={selectedRecord}
              submitting={submittingTaskId === selectedRecord.suggestion.id}
              onStart={() => void startTask(selectedRecord)}
              onDismiss={() => void dismissTask(selectedRecord)}
              onRestore={() => void restoreTask(selectedRecord)}
              onOpenExecution={() => void loadReplay(selectedRecord)}
              onClose={() => {
                setSelectedTaskId(null)
                setExecutionTaskId(null)
              }}
            />
          </TaskWorkspacePane>
        )}

        {!!executionRecord && (
          <TaskWorkspacePane size="replay" ariaLabel={t('flaggedTasksPage.executionTitle')}>
            <TaskReplay>
              <TaskReplayHeader>
                <IconButton
                  size="icon-sm"
                  shape="round"
                  className={cx('taskActionButton')}
                  label={t('common.close')}
                  onClick={() => setExecutionTaskId(null)}
                >
                  <XIcon />
                </IconButton>
                <Title level={2} className={cx('replayTitle')}>
                  {t('flaggedTasksPage.executionTitle')}
                </Title>
              </TaskReplayHeader>
              <TaskReplayBody>
                {executionThread ? (
                  <WorkerThreadThreadBody
                    sessionId={`${FlaggedTaskSessionPrefix}${executionRecord.suggestion.id}`}
                    thread={executionThread}
                    shouldScrollThreadBody
                    activeProjectRoot={executionRecord.suggestion.workspaceRoot}
                    showGuidanceInput={false}
                    fillHeight
                    t={t}
                  />
                ) : (
                  <div className={cx('executionWaiting')}>
                    {(executionRecord.status === 'queued' ||
                      executionRecord.status === 'running' ||
                      loadingReplayTaskId === executionRecord.suggestion.id) && <Spin spinning />}
                    <span>{t('flaggedTasksPage.executionWaiting')}</span>
                  </div>
                )}
              </TaskReplayBody>
            </TaskReplay>
          </TaskWorkspacePane>
        )}
      </TaskWorkspace>
    </main>
  )
}

function applyWorkerSnapshot(
  current: Record<string, ChatWorkerThread>,
  snapshot: ChatStreamSnapshot
): Record<string, ChatWorkerThread> {
  let next = current
  for (const item of snapshot.items) {
    if (item.kind !== 'event' || item.event.type !== 'worker-thread') continue
    next = applyWorkerPayload(next, snapshot.sourceSessionId, item.event.payload)
  }
  return next
}

function FlaggedTaskListRow({
  record,
  selected,
  submitting,
  onSelect,
  onStart,
  onRestore,
}: {
  record: FlaggedTaskRecord
  selected: boolean
  submitting: boolean
  onSelect: () => void
  onStart: () => void
  onRestore: () => void
}): ReactElement {
  const { t } = useI18n()
  const workspaceLabel = getFlaggedTaskWorkspaceLabel(record)
  const active = record.status === 'queued' || record.status === 'running'

  return (
    <TaskListRow
      selected={selected}
      subdued={record.status === 'dismissed'}
      forceActionsVisible={active}
      leading={
        <WorkspaceSpaceStatusIcon
          space={getRecordSpace(record)}
          tone={active ? 'running' : record.status === 'dismissed' ? 'paused' : 'default'}
        />
      }
      title={record.suggestion.title}
      metadata={workspaceLabel || undefined}
      trailing={active ? undefined : t(`flaggedTasksPage.status.${record.status}` as MessageKey)}
      onSelect={onSelect}
      actions={
        record.status === 'pending' ? (
          <IconButton
            size="icon-sm"
            shape="round"
            className={cx('taskActionButton')}
            label={t('flaggedTasksPage.start')}
            disabled={submitting}
            onClick={onStart}
          >
            {submitting ? <CircleNotchIcon className={cx('spin')} /> : <PlayIcon />}
          </IconButton>
        ) : record.status === 'dismissed' ? (
          <IconButton
            size="icon-sm"
            shape="round"
            className={cx('taskActionButton')}
            label={t('flaggedTasksPage.restore')}
            disabled={submitting}
            onClick={onRestore}
          >
            {submitting ? (
              <CircleNotchIcon className={cx('spin')} />
            ) : (
              <ArrowCounterClockwiseIcon />
            )}
          </IconButton>
        ) : active ? (
          <CircleNotchIcon className={cx('spin', 'runningIcon')} />
        ) : undefined
      }
    />
  )
}

function FlaggedTaskDetailPanel({
  record,
  submitting,
  onStart,
  onDismiss,
  onRestore,
  onOpenExecution,
  onClose,
}: {
  record: FlaggedTaskRecord
  submitting: boolean
  onStart: () => void
  onDismiss: () => void
  onRestore: () => void
  onOpenExecution: () => void
  onClose: () => void
}): ReactElement {
  const { t } = useI18n()
  const statusIcon = getStatusIcon(record.status)

  return (
    <TaskDetail>
      <TaskDetailActions>
        <IconButton
          size="icon-sm"
          shape="round"
          className={cx('taskActionButton')}
          label={t('common.close')}
          onClick={onClose}
        >
          <XIcon />
        </IconButton>
        <TaskDetailActionGroup>
          {record.status === 'pending' ? (
            <>
              <IconButton
                size="icon-sm"
                shape="round"
                className={cx('taskActionButton')}
                label={t('flaggedTasksPage.dismiss')}
                disabled={submitting}
                onClick={onDismiss}
              >
                <ProhibitIcon />
              </IconButton>
              <Button
                size="sm"
                className={cx('primaryAction')}
                disabled={submitting}
                onClick={onStart}
              >
                {submitting ? <CircleNotchIcon className={cx('spin')} /> : <PlayIcon />}
                {t('flaggedTasksPage.start')}
              </Button>
            </>
          ) : record.status === 'dismissed' ? (
            <Button
              size="sm"
              className={cx('primaryAction')}
              disabled={submitting}
              onClick={onRestore}
            >
              {submitting ? (
                <CircleNotchIcon className={cx('spin')} />
              ) : (
                <ArrowCounterClockwiseIcon />
              )}
              {t('flaggedTasksPage.restore')}
            </Button>
          ) : (
            flaggedTaskHasExecution(record) && (
              <Button size="sm" className={cx('primaryAction')} onClick={onOpenExecution}>
                {record.status === 'queued' || record.status === 'running' ? (
                  <CircleNotchIcon className={cx('spin')} />
                ) : (
                  <PlayIcon />
                )}
                {t('flaggedTasksPage.viewExecution')}
              </Button>
            )
          )}
        </TaskDetailActionGroup>
      </TaskDetailActions>

      <TaskDetailHeader>
        <div className={cx('detailTitleRow')}>
          <Title level={1} className={cx('detailTitle')}>
            {record.suggestion.title}
          </Title>
          <CardStatusPill tone={StatusTone[record.status]}>
            {statusIcon}
            {t(`flaggedTasksPage.status.${record.status}` as MessageKey)}
          </CardStatusPill>
        </div>
        <p className={cx('detailTldr')}>{record.suggestion.tldr}</p>
      </TaskDetailHeader>

      {!!record.summary && (
        <BusinessSurface variant={record.status === 'failed' ? 'danger' : 'default'}>
          <p className={cx('summary')}>{record.summary}</p>
        </BusinessSurface>
      )}

      <TaskDetailSections>
        <TaskDetailSection>
          <span className={cx('sectionTitle')}>{t('flaggedTasksPage.details')}</span>
          <TaskDetailRow
            label={t('flaggedTasksPage.workspace')}
            value={getFlaggedTaskWorkspaceLabel(record) || t('flaggedTasksPage.systemWorkspace')}
          />
          <TaskDetailRow
            label={t('flaggedTasksPage.createdAt')}
            value={formatTaskTimestamp(record.suggestion.createdAt)}
          />
          <TaskDetailRow
            label={t('flaggedTasksPage.duplicateCount')}
            value={String(record.duplicateCount)}
          />
        </TaskDetailSection>

        <TaskDetailSection>
          <span className={cx('sectionTitle')}>{t('flaggedTasksPage.prompt')}</span>
          <pre className={cx('prompt')}>{record.suggestion.prompt}</pre>
        </TaskDetailSection>

        {!isEmpty(record.suggestion.files) && (
          <TaskDetailSection>
            <span className={cx('sectionTitle')}>
              {t('flaggedTasksPage.files', { count: record.suggestion.files.length })}
            </span>
            <ul className={cx('fileList')}>
              {record.suggestion.files.map((file) => (
                <li key={file} className={cx('fileItem')}>
                  <FileTextIcon size={13} />
                  <span>{file}</span>
                </li>
              ))}
            </ul>
          </TaskDetailSection>
        )}
      </TaskDetailSections>
    </TaskDetail>
  )
}

function getStatusIcon(status: FlaggedTaskStatus): ReactElement {
  switch (status) {
    case 'queued':
    case 'running':
      return <CircleNotchIcon size={13} className={cx('spin')} />
    case 'completed':
      return <CheckCircleIcon size={13} />
    case 'failed':
      return <WarningCircleIcon size={13} />
    case 'dismissed':
      return <ProhibitIcon size={13} />
    case 'pending':
    default:
      return <FlagPennantIcon size={13} />
  }
}
