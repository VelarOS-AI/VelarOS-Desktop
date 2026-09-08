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
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  StopIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import { isExecutionModeActive, normalizeExecutionModes } from '@velaros-ai/agent/chat'
import { type ReasoningLevel, type SerializedMessage } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  TaskDetail,
  TaskDetailActionGroup,
  TaskDetailActions,
  TaskDetailHeader,
  TaskDetailRow,
  TaskDetailSection,
  TaskDetailSections,
  TaskReplay,
  TaskReplayBody,
  TaskReplayHeader,
  TaskWorkspace,
  TaskWorkspacePane,
  TaskWorkspaceRail,
} from '@velaros-ai/ui/product/layout/TaskWorkspace'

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

import type { ScheduledTasksPageModel } from './hooks/useTasksPageModel'

import styles from '../../styles/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)
type FormState = ScheduledTaskComposerState

export function ScheduledTasksPagePresentation(scheduled: ScheduledTasksPageModel): ReactElement {
  const { t } = useI18n()
  const globalMessage = useGlobalMessage()
  const [formState, setFormState] = useState<FormState>({ mode: 'closed' })
  const [submitting, setSubmitting] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Nullable<ScheduledTask>>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<Nullable<string>>(null)
  const [selectedRunId, setSelectedRunId] = useState<Nullable<string>>(null)
  const [selectedRunUnconfirmed, setSelectedRunUnconfirmed] = useState(false)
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

  const handleOpenRunReplay = useCallback(
    async (run: ScheduledTaskRun): Promise<void> => {
      setSelectedRunUnconfirmed(run.status === 'interrupted')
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
      <TaskWorkspace detailOpen={isPresent(selectedTask)}>
        <TaskWorkspaceRail>
          <div className={cx('scrollArea')}>
            <div className={cx('content')}>
              <div className={cx('pageHeader')}>
                <div className={cx('sectionHeading')}>
                  <Title level={2}>{t('tasksPage.scheduledTitle')}</Title>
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

              <section
                className={cx('section', 'taskListPane')}
                aria-label={t('tasksPage.scheduledTitle')}
                data-tour-id="scheduled-task-options"
              >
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
            </div>
          </div>
        </TaskWorkspaceRail>

        {!!selectedTask && (
          <TaskWorkspacePane ariaLabel={selectedTask.name}>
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
          </TaskWorkspacePane>
        )}

        {!!(selectedTask && selectedRunThread) && (
          <TaskWorkspacePane size="replay" ariaLabel={t('tasksPage.runReplayTitle')}>
            <ScheduledTaskRunReplayPanel
              task={selectedTask}
              thread={selectedRunThread}
              resultUnconfirmed={selectedRunUnconfirmed}
              sessionId={getScheduledTaskSourceSessionId(selectedTask.id)}
              onClose={() => setSelectedRunId(null)}
              onTerminateRun={(task) => {
                void scheduled.terminateRun(task.id)
              }}
              onSendGuidance={handleSendScheduledTaskGuidance}
            />
          </TaskWorkspacePane>
        )}
      </TaskWorkspace>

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
    <TaskDetail>
      <TaskDetailActions>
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
        <TaskDetailActionGroup>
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
        </TaskDetailActionGroup>
      </TaskDetailActions>

      <TaskDetailHeader>
        <Title level={1} className={cx('taskDetailTitle')}>
          {task.name}
        </Title>
        <p className={cx('taskDetailPrompt')}>{task.prompt}</p>
      </TaskDetailHeader>

      <TaskDetailSections>
        <TaskDetailSection>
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
        </TaskDetailSection>

        <TaskDetailSection>
          <span className={cx('taskDetailSectionTitle')}>{t('tasksPage.taskDetailDetails')}</span>
          <TaskDetailRow label={t('tasksPage.fieldSpace')} value={t(getSpaceLabelKey(space))} />
          <TaskDetailRow
            label={t('tasksPage.fieldSchedule')}
            value={getScheduledTaskScheduleSummary(task, t)}
          />
          <TaskDetailRow
            label={t('tasksPage.taskPlan')}
            value={getScheduledTaskModeStateSummary(
              isExecutionModeActive('plan', normalizeExecutionModes(task.executionModes)),
              t
            )}
          />
          <TaskDetailRow
            label={t('tasksPage.taskGoal')}
            value={getScheduledTaskModeStateSummary(
              isExecutionModeActive('goal', normalizeExecutionModes(task.executionModes)),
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
        </TaskDetailSection>

        <TaskDetailSection>
          <span className={cx('taskDetailSectionTitle')}>{t('tasksPage.runHistory')}</span>
          <ScheduledTaskRunHistory
            taskId={task.id}
            listRuns={listRuns}
            selectedRunId={selectedRunId}
            onOpenReplay={onOpenReplay}
          />
        </TaskDetailSection>
      </TaskDetailSections>
    </TaskDetail>
  )
}

interface ScheduledTaskRunReplayPanelProps {
  task: ScheduledTask
  thread: ChatWorkerThread
  resultUnconfirmed: boolean
  sessionId: string
  onClose: () => void
  onTerminateRun: (task: ScheduledTask) => void
  onSendGuidance: (message: string) => Promise<boolean>
}

function ScheduledTaskRunReplayPanel({
  task,
  thread,
  resultUnconfirmed,
  sessionId,
  onClose,
  onTerminateRun,
  onSendGuidance,
}: ScheduledTaskRunReplayPanelProps): ReactElement {
  const { t } = useI18n()
  const replayTitle = `${formatTimestamp(thread.startedAt)} ${t('tasksPage.runReplayTitle')}`

  return (
    <TaskReplay>
      <TaskReplayHeader>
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
      </TaskReplayHeader>

      <TaskReplayBody>
        {resultUnconfirmed && <p role="status">{t('tasksPage.runStatus.interrupted')}</p>}
        <WorkerThreadThreadBody
          sessionId={sessionId}
          thread={thread}
          shouldScrollThreadBody
          activeProjectRoot={task.workspaceRoot}
          showGuidanceInput={!resultUnconfirmed && task.running === true && thread.status === 'running'}
          fillHeight
          onSendGuidance={onSendGuidance}
          t={t}
        />
      </TaskReplayBody>
    </TaskReplay>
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
