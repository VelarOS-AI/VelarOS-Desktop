import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import {
  ScheduledTaskComposerDialog,
  type ScheduledTaskComposerState,
} from '@mods/scheduled-tasks/renderer/components/ScheduledTaskComposerDialog'
import {
  getScheduledTaskScheduleSummary,
  getScheduledTaskSpace,
  ScheduledTaskList,
} from '@mods/scheduled-tasks/renderer/components/ScheduledTaskList'
import { ScheduledTaskRunHistory } from '@mods/scheduled-tasks/renderer/components/ScheduledTaskRunHistory'
import { resolveScheduledTaskSelection } from '@mods/scheduled-tasks/renderer/models/scheduledTaskSelection'
import { formatTimestamp } from '@mods/scheduled-tasks/renderer/models/scheduleFormat'
import { transcriptToReplayWorkerThread } from '@mods/scheduled-tasks/renderer/models/transcriptReplay'
import {
  ArrowClockwiseIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  StopIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import { isExecutionModeActive, resolveExecutionModes } from '@velaros-ai/agent/chat'
import { type ReasoningLevel, type SerializedMessage } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent } from '@velaros-ai/core'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import {
  type ScheduledTask,
  type ScheduledTaskCreateInput,
  type ScheduledTaskRun,
  ScheduledTaskSessionPrefix,
  type ScheduledTaskUpdateInput,
} from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceBinding } from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkerThreadThreadBody } from '@components/chat/conversation/worker-threads/WorkerThreadThreadBody'
import type { ChatSession, ChatWorkerThread } from '@hooks/chat'
import { applyWorkerThreadEventToSession } from '@hooks/chat/state/stream/chatStreamWorkerThreadState'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { BackgroundTaskList } from './components/BackgroundTaskList'
import type { TasksPageModel } from './hooks/useTasksPageModel'

import styles from '../../styles/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)
type FormState = ScheduledTaskComposerState

export function TasksPagePresentation({ scheduled, background }: TasksPageModel): ReactElement {
  const { t } = useI18n()
  const globalMessage = useGlobalMessage()
  const [formState, setFormState] = useState<FormState>({ mode: 'closed' })
  const [submitting, setSubmitting] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Nullable<ScheduledTask>>(null)
  const [terminateTarget, setTerminateTarget] = useState<Nullable<SystemBackgroundTaskRecord>>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<Nullable<string>>(null)
  const [selectedRunId, setSelectedRunId] = useState<Nullable<string>>(null)
  const [scheduledRunThreadsById, setScheduledRunThreadsById] = useState<
    Record<string, ChatWorkerThread>
  >({})

  const selectedTask = useMemo(
    () =>
      isPresent(selectedTaskId)
        ? (scheduled.tasks.find((task) => task.id === selectedTaskId) ?? null)
        : null,
    [scheduled.tasks, selectedTaskId]
  )

  useEffect(() => {
    if (!isPresent(selectedTaskId)) return
    if (scheduled.tasks.some((task) => task.id === selectedTaskId)) return
    setSelectedTaskId(null)
    setSelectedRunId(null)
  }, [scheduled.tasks, selectedTaskId])

  useEffect(() => {
    setSelectedRunId(null)
  }, [selectedTaskId])

  useEffect(() => {
    const off = rendererIpc.chat.onStreamEvent((envelope) => {
      if (!envelope.sourceSessionId.startsWith(ScheduledTaskSessionPrefix)) return
      const workerThreadEvent = envelope.event
      if (workerThreadEvent.type !== 'worker-thread') return

      setScheduledRunThreadsById((current) => {
        const session = {
          id: envelope.sourceSessionId,
          workerThreads: Object.values(current),
          updatedAt: 0,
        } as ChatSession
        const nextSession = applyWorkerThreadEventToSession(session, workerThreadEvent.payload)
        return Object.fromEntries(
          nextSession.workerThreads.map((thread) => [thread.threadId, thread])
        )
      })
    })

    return off
  }, [])

  const selectedRunThread = isPresent(selectedRunId)
    ? (scheduledRunThreadsById[selectedRunId] ?? null)
    : null

  const closeForm = (): void => setFormState({ mode: 'closed' })

  const handleCreate = async (input: ScheduledTaskCreateInput): Promise<void> => {
    setSubmitting(true)
    const ok = await scheduled.createTask(input)
    setSubmitting(false)
    if (ok) closeForm()
  }

  const handleUpdate = async (input: ScheduledTaskUpdateInput): Promise<void> => {
    setSubmitting(true)
    const ok = await scheduled.updateTask(input)
    setSubmitting(false)
    if (ok) closeForm()
  }

  const handleToggleEnabled = (task: ScheduledTask, enabled: boolean): void => {
    void scheduled.updateTask({ id: task.id, enabled })
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return
    setSubmitting(true)
    const ok = await scheduled.deleteTask(deleteTarget.id)
    setSubmitting(false)
    if (ok) {
      if (selectedTaskId === deleteTarget.id) setSelectedTaskId(null)
      if (selectedTaskId === deleteTarget.id) setSelectedRunId(null)
      setDeleteTarget(null)
    }
  }

  const confirmTerminate = async (): Promise<void> => {
    if (!terminateTarget) return
    setSubmitting(true)
    const ok = await background.terminate(terminateTarget)
    setSubmitting(false)
    if (ok) setTerminateTarget(null)
  }

  const handleOpenRunReplay = useCallback(
    async (run: ScheduledTaskRun): Promise<void> => {
      const liveThread = scheduledRunThreadsById[run.id]
      if (liveThread) {
        setSelectedRunId(run.id)
        return
      }

      const result = await rendererIpc.scheduler.loadScheduledTaskRunTranscript(run.id)
      const transcript = result.ok ? result.data : null
      if (!transcript) {
        globalMessage.info({ title: t('tasksPage.runReplayEmpty') })
        return
      }

      setScheduledRunThreadsById((current) => ({
        ...current,
        [run.id]: transcriptToReplayWorkerThread(transcript),
      }))
      setSelectedRunId(run.id)
    },
    [globalMessage, scheduledRunThreadsById, t]
  )

  const handleSendScheduledTaskGuidance = useCallback(
    async (message: string): Promise<boolean> => {
      if (!selectedTask) return false
      const serialized: SerializedMessage = {
        role: 'user',
        textBlocks: [message],
        toolCalls: [],
      }
      await rendererIpc.chat.provideExecutionGuidance({
        sessionId: getScheduledTaskSourceSessionId(selectedTask.id),
        message: serialized,
      })
      return true
    },
    [selectedTask]
  )

  return (
    <main className={cx('root')}>
      <div className={cx('taskWorkspaceContent')} data-task-detail-open={isPresent(selectedTask)}>
        <div className={cx('taskRail')}>
          <div className={cx('scrollArea')}>
            <div className={cx('content')}>
              <div className={cx('pageHeader')}>
                <Title level={2}>{t('tasksPage.taskTitle')}</Title>
              </div>

              <section
                className={cx('section', 'taskListPane')}
                aria-label={t('tasksPage.scheduledTitle')}
                data-tour-id="scheduled-task-options"
              >
                <div className={cx('sectionHeader')}>
                  <div className={cx('sectionHeading')}>
                    <Title level={3}>{t('tasksPage.scheduledTitle')}</Title>
                    <span className={cx('sectionDescription')}>
                      {t('tasksPage.scheduledDescription')}
                    </span>
                  </div>
                  <div className={cx('sectionActions')}>
                    <IconButton
                      data-tour-id="scheduled-task-create"
                      size="icon-sm"
                      shape="round"
                      className={cx('scheduledCreateButton')}
                      label={t('tasksPage.newTask')}
                      title={t('tasksPage.newTask')}
                      onClick={() => setFormState({ mode: 'create' })}
                      disabled={formState.mode !== 'closed'}
                    >
                      <PlusIcon />
                    </IconButton>
                  </div>
                </div>

                <div data-tour-id="scheduled-task-list">
                  {scheduled.loading ? (
                    <div className={cx('loadingRow')}>
                      <Spin spinning />
                    </div>
                  ) : isEmpty(scheduled.tasks) ? (
                    <div className={cx('emptyState')}>{t('tasksPage.scheduledEmpty')}</div>
                  ) : (
                    <ScheduledTaskList
                      tasks={scheduled.tasks}
                      selectedTaskId={selectedTaskId}
                      onSelect={(task) =>
                        setSelectedTaskId((current) =>
                          resolveScheduledTaskSelection(current, task.id)
                        )
                      }
                      onRunNow={(task) => {
                        void scheduled.runNow(task.id)
                      }}
                      onEdit={(task) => setFormState({ mode: 'edit', task })}
                      onToggleEnabled={handleToggleEnabled}
                      onDelete={(task) => setDeleteTarget(task)}
                      onTerminateRun={(task) => {
                        void scheduled.terminateRun(task.id)
                      }}
                    />
                  )}
                </div>
              </section>

              <section
                className={cx('section', 'backgroundTaskSection')}
                data-tour-id="background-task-list"
              >
                <div className={cx('sectionHeader')}>
                  <div className={cx('sectionHeading')}>
                    <Title level={3}>{t('tasksPage.backgroundTitle')}</Title>
                    <span className={cx('sectionDescription')}>
                      {t('tasksPage.backgroundDescription')}
                    </span>
                  </div>
                  <div className={cx('sectionActions')}>
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      shape="round"
                      label={t('common.refresh')}
                      onClick={() => {
                        void background.refresh()
                      }}
                    >
                      <ArrowClockwiseIcon size={17} />
                    </IconButton>
                  </div>
                </div>

                {background.loading ? (
                  <div className={cx('loadingRow')}>
                    <Spin spinning />
                  </div>
                ) : isEmpty(background.tasks) ? (
                  <div className={cx('emptyState')}>{t('tasksPage.backgroundEmpty')}</div>
                ) : (
                  <BackgroundTaskList
                    tasks={background.tasks}
                    onTerminate={(task) => setTerminateTarget(task)}
                  />
                )}
              </section>
            </div>
          </div>
        </div>

        {!!selectedTask && (
          <aside
            className={cx('taskStagePane', 'taskDetailSidebar')}
            data-tasks-detail-side-panel="true"
            aria-label={selectedTask.name}
          >
            <ScheduledTaskDetailPanel
              task={selectedTask}
              listRuns={scheduled.listRuns}
              onRunNow={(task) => {
                void scheduled.runNow(task.id)
              }}
              onEdit={(task) => setFormState({ mode: 'edit', task })}
              onToggleEnabled={handleToggleEnabled}
              onDelete={(task) => setDeleteTarget(task)}
              onTerminateRun={(task) => {
                void scheduled.terminateRun(task.id)
              }}
              selectedRunId={selectedRunId}
              onOpenReplay={(run) => {
                void handleOpenRunReplay(run)
              }}
              onClose={() => {
                setSelectedTaskId(null)
                setSelectedRunId(null)
              }}
            />
          </aside>
        )}

        {!!(selectedTask && selectedRunThread) && (
          <aside
            className={cx('taskStagePane', 'taskReplaySidebar')}
            data-tasks-replay-side-panel="true"
            aria-label={t('tasksPage.runReplayTitle')}
          >
            <ScheduledTaskRunReplayPanel
              task={selectedTask}
              thread={selectedRunThread}
              sessionId={getScheduledTaskSourceSessionId(selectedTask.id)}
              onClose={() => setSelectedRunId(null)}
              onTerminateRun={(task) => {
                void scheduled.terminateRun(task.id)
              }}
              onSendGuidance={handleSendScheduledTaskGuidance}
            />
          </aside>
        )}
      </div>

      {formState.mode !== 'closed' && (
        <ScheduledTaskComposerDialog
          state={formState}
          submitting={submitting}
          onCreate={(input) => {
            void handleCreate(input)
          }}
          onUpdate={(input) => {
            void handleUpdate(input)
          }}
          onClose={closeForm}
        />
      )}

      <SettingsPanelDialog
        open={isPresent(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t('tasksPage.deleteDialogTitle', { name: deleteTarget?.name ?? '' })}
        description={t('tasksPage.deleteDialogDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setDeleteTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={submitting}
              onClick={() => {
                void confirmDelete()
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>

      <SettingsPanelDialog
        open={isPresent(terminateTarget)}
        onOpenChange={(open) => {
          if (!open) setTerminateTarget(null)
        }}
        title={t('tasksPage.terminateDialogTitle')}
        description={t('tasksPage.terminateDialogDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setTerminateTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={submitting}
              onClick={() => {
                void confirmTerminate()
              }}
            >
              {t('tasksPage.terminate')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>
    </main>
  )
}

interface ScheduledTaskDetailPanelProps {
  task: ScheduledTask
  listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
  selectedRunId: Nullable<string>
  onRunNow: (task: ScheduledTask) => void
  onEdit: (task: ScheduledTask) => void
  onToggleEnabled: (task: ScheduledTask, enabled: boolean) => void
  onDelete: (task: ScheduledTask) => void
  onTerminateRun: (task: ScheduledTask) => void
  onOpenReplay: (run: ScheduledTaskRun) => void
  onClose: () => void
}

function ScheduledTaskDetailPanel({
  task,
  listRuns,
  selectedRunId,
  onRunNow,
  onEdit,
  onToggleEnabled,
  onDelete,
  onTerminateRun,
  onOpenReplay,
  onClose,
}: ScheduledTaskDetailPanelProps): ReactElement {
  const { t } = useI18n()
  const space = getScheduledTaskSpace(task)

  return (
    <div className={cx('taskDetail')}>
      <div className={cx('taskDetailActions')}>
        <IconButton
          size="icon-sm"
          shape="round"
          className={cx('taskActionButton')}
          label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <XIcon />
        </IconButton>
        <div className={cx('taskDetailActionGroup')}>
          {task.running === true ? (
            <Button
              size="sm"
              className={cx('taskRunNowButton')}
              onClick={() => onTerminateRun(task)}
            >
              <StopIcon />
              {t('tasksPage.terminateRun')}
            </Button>
          ) : (
            <>
              <IconButton
                size="icon-sm"
                shape="round"
                className={cx('taskActionButton')}
                label={t('common.edit')}
                title={t('common.edit')}
                onClick={() => onEdit(task)}
              >
                <PencilSimpleIcon />
              </IconButton>
              <IconButton
                size="icon-sm"
                shape="round"
                className={cx('taskActionButton', !task.enabled && 'taskActionButtonPaused')}
                label={task.enabled ? t('tasksPage.disableTask') : t('tasksPage.enableTask')}
                title={task.enabled ? t('tasksPage.disableTask') : t('tasksPage.enableTask')}
                onClick={() => onToggleEnabled(task, !task.enabled)}
              >
                <PauseIcon />
              </IconButton>
              <IconButton
                size="icon-sm"
                shape="round"
                className={cx('taskActionButton', 'taskActionButtonDanger')}
                label={t('common.delete')}
                title={t('common.delete')}
                onClick={() => onDelete(task)}
              >
                <TrashIcon />
              </IconButton>
              <Button size="sm" className={cx('taskRunNowButton')} onClick={() => onRunNow(task)}>
                <PlayIcon />
                {t('tasksPage.runNow')}
              </Button>
            </>
          )}
        </div>
      </div>

      <header className={cx('taskDetailHeader')}>
        <Title level={1} className={cx('taskDetailTitle')}>
          {task.name}
        </Title>
        <p className={cx('taskDetailPrompt')}>{task.prompt}</p>
      </header>

      <div className={cx('taskDetailSections')}>
        <div className={cx('taskDetailSection')}>
          <TaskDetailRow
            label={t('tasksPage.taskStatus')}
            value={
              <span className={cx('taskStatusPill', task.enabled && 'taskStatusPillActive')}>
                <span className={cx('taskStatusDot')} aria-hidden="true" />
                {task.enabled ? t('tasksPage.taskStatusActive') : t('tasksPage.taskStatusPaused')}
              </span>
            }
          />
          <TaskDetailRow label={t('tasksPage.nextRun')} value={formatTimestamp(task.nextRunAt)} />
          <TaskDetailRow label={t('tasksPage.lastRun')} value={formatTimestamp(task.lastRunAt)} />
        </div>

        <div className={cx('taskDetailSection')}>
          <span className={cx('taskDetailSectionTitle')}>{t('tasksPage.taskDetailDetails')}</span>
          <TaskDetailRow label={t('tasksPage.fieldSpace')} value={t(getSpaceLabelKey(space))} />
          <TaskDetailRow
            label={t('tasksPage.fieldSchedule')}
            value={getScheduledTaskScheduleSummary(task, t)}
          />
          <TaskDetailRow
            label={t('tasksPage.taskPlan')}
            value={getScheduledTaskModeStateSummary(
              isExecutionModeActive('plan', resolveExecutionModes(task)),
              t
            )}
          />
          <TaskDetailRow
            label={t('tasksPage.taskGoal')}
            value={getScheduledTaskModeStateSummary(
              isExecutionModeActive('goal', resolveExecutionModes(task)),
              t
            )}
          />
          <TaskDetailRow
            label={t('tasksPage.taskModel')}
            value={getScheduledTaskModelSummary(task, t)}
          />
          <TaskDetailRow
            label={t('tasksPage.taskReasoning')}
            value={t(getReasoningLabelKey(task.reasoningLevel))}
          />
        </div>

        <div className={cx('taskDetailSection')}>
          <span className={cx('taskDetailSectionTitle')}>{t('tasksPage.runHistory')}</span>
          <ScheduledTaskRunHistory
            taskId={task.id}
            listRuns={listRuns}
            selectedRunId={selectedRunId}
            onOpenReplay={onOpenReplay}
          />
        </div>
      </div>
    </div>
  )
}

interface ScheduledTaskRunReplayPanelProps {
  task: ScheduledTask
  thread: ChatWorkerThread
  sessionId: string
  onClose: () => void
  onTerminateRun: (task: ScheduledTask) => void
  onSendGuidance: (message: string) => Promise<boolean>
}

function ScheduledTaskRunReplayPanel({
  task,
  thread,
  sessionId,
  onClose,
  onTerminateRun,
  onSendGuidance,
}: ScheduledTaskRunReplayPanelProps): ReactElement {
  const { t } = useI18n()
  const replayTitle = `${formatTimestamp(thread.startedAt)} ${t('tasksPage.runReplayTitle')}`

  return (
    <div className={cx('taskReplayPanel')}>
      <div className={cx('taskReplayHeader')}>
        <IconButton
          size="icon-sm"
          shape="round"
          className={cx('taskActionButton')}
          label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <XIcon />
        </IconButton>
        <div className={cx('taskReplayHeaderRight')}>
          <Title level={2} className={cx('taskReplayTitle')} title={replayTitle}>
            {replayTitle}
          </Title>
          {task.running === true && (
            <Button
              size="sm"
              className={cx('taskRunNowButton')}
              onClick={() => onTerminateRun(task)}
            >
              <StopIcon />
              {t('tasksPage.terminateRun')}
            </Button>
          )}
        </div>
      </div>

      <div className={cx('taskReplayBody')}>
        <WorkerThreadThreadBody
          sessionId={sessionId}
          thread={thread}
          shouldScrollThreadBody
          activeProjectRoot={task.workspaceRoot}
          showGuidanceInput
          fillHeight
          onSendGuidance={onSendGuidance}
          t={t}
        />
      </div>
    </div>
  )
}

interface TaskDetailRowProps {
  label: string
  value: ReactElement | string
}

function TaskDetailRow({ label, value }: TaskDetailRowProps): ReactElement {
  return (
    <div className={cx('taskDetailRow')}>
      <span className={cx('taskDetailLabel')}>{label}</span>
      <span className={cx('taskDetailValue')}>{value}</span>
    </div>
  )
}

// 任务页的空间措辞变体按绑定语义查表（宪章 §2），不再按枚举硬分派。
function getSpaceLabelKey(space: WorkspaceSpaceKind): MessageKey {
  switch (getWorkspaceSpaceBinding(space)) {
    case 'site':
      return 'tasksPage.spaceBrowser'
    case 'none':
      return 'tasksPage.spaceSystem'
    case 'root':
    default:
      return 'tasksPage.spaceProject'
  }
}

function getReasoningLabelKey(level: LooseOptional<ReasoningLevel>): MessageKey {
  switch (level) {
    case 'off':
      return 'chat.composerThinkingDepth_off'
    case 'low':
      return 'chat.composerThinkingDepth_low'
    case 'high':
      return 'chat.composerThinkingDepth_high'
    case 'ultra':
      return 'chat.composerThinkingDepth_ultra'
    case 'medium':
    default:
      return 'chat.composerThinkingDepth_medium'
  }
}

function getScheduledTaskModeStateSummary(
  enabled: boolean,
  t: (key: MessageKey) => string
): string {
  return enabled ? t('tasksPage.taskModeEnabled') : t('tasksPage.taskModeDisabled')
}

function getScheduledTaskModelSummary(task: ScheduledTask, t: (key: MessageKey) => string): string {
  const providerLabel = task.provider?.trim()
  const modelLabel = task.model?.trim()

  if (providerLabel && modelLabel) return `${providerLabel} / ${modelLabel}`
  if (providerLabel) return `${providerLabel} / ${t('tasksPage.auto')}`
  if (modelLabel) return `${t('tasksPage.auto')} / ${modelLabel}`
  return t('tasksPage.auto')
}

function getScheduledTaskSourceSessionId(taskId: string): string {
  return `${ScheduledTaskSessionPrefix}${taskId}`
}
