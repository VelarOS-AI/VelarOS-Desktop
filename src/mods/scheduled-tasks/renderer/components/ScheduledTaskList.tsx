import { type ReactElement } from 'react'
import { PauseIcon, PencilSimpleIcon, PlayIcon, StopIcon, TrashIcon } from '@phosphor-icons/react'
import { isBlank, last } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import type { ScheduledTask } from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { WorkspaceSpaceStatusIcon } from '@components/business/workspace'
import {
  isSiteBoundSpace,
  isUnboundSpace,
  resolveWorkspaceSpaceKind,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { type MessageKey, type TranslateParams, useI18n } from '@/i18n'

import { minuteOfDayToTime, scheduleToFormDraft } from '../models/scheduleFormat'

import styles from '../styles/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface ScheduledTaskListProps {
  tasks: ScheduledTask[]
  selectedTaskId: Nullable<string>
  onSelect: (task: ScheduledTask) => void
  onRunNow?: (task: ScheduledTask) => void
  onEdit?: (task: ScheduledTask) => void
  onToggleEnabled?: (task: ScheduledTask, enabled: boolean) => void
  onDelete?: (task: ScheduledTask) => void
  onTerminateRun?: (task: ScheduledTask) => void
}

export function ScheduledTaskList({
  tasks,
  selectedTaskId,
  onSelect,
  onRunNow,
  onEdit,
  onToggleEnabled,
  onDelete,
  onTerminateRun,
}: ScheduledTaskListProps): ReactElement {
  const { t } = useI18n()

  return (
    <div className={cx('taskListScrollArea')}>
      <div className={cx('taskList')}>
        {tasks.map((task) => {
          const selected = selectedTaskId === task.id
          const workspaceLabel = getScheduledTaskWorkspaceLabel(task)
          const taskNeedsRelease = task.running === true || !task.enabled

          return (
            <div
              key={task.id}
              className={cx(
                'taskListRow',
                'taskUnifiedCard',
                selected && 'taskListRowActive',
                !task.enabled && 'taskListRowPaused'
              )}
              aria-current={selected ? 'page' : undefined}
            >
              <button
                type="button"
                className={cx('taskRowSelectButton')}
                onClick={() => onSelect(task)}
              >
                <WorkspaceSpaceStatusIcon
                  space={getScheduledTaskSpace(task)}
                  tone={task.running === true ? 'running' : !task.enabled ? 'paused' : 'default'}
                />
                <span className={cx('taskRowMain')}>
                  <span className={cx('taskTitleRow')}>
                    <span className={cx('taskName')}>{task.name}</span>
                    {!!workspaceLabel && (
                      <span className={cx('taskWorkspace')}>{workspaceLabel}</span>
                    )}
                  </span>
                </span>
                {!taskNeedsRelease && (
                  <span className={cx('taskSchedule')}>
                    {getScheduledTaskScheduleSummary(task, t)}
                  </span>
                )}
              </button>

              <div
                className={cx('taskRowActions', taskNeedsRelease && 'taskRowActionsFixed')}
                aria-label={t('tasksPage.taskActions')}
              >
                {task.running === true ? (
                  !!onTerminateRun && (
                    <IconButton
                      size="icon-sm"
                      shape="round"
                      className={cx('taskActionButton')}
                      label={t('tasksPage.terminateRun')}
                      title={t('tasksPage.terminateRun')}
                      onClick={() => onTerminateRun(task)}
                    >
                      <StopIcon />
                    </IconButton>
                  )
                ) : !task.enabled ? (
                  onToggleEnabled && (
                    <IconButton
                      size="icon-sm"
                      shape="round"
                      className={cx('taskActionButton', 'taskActionButtonPaused')}
                      label={t('tasksPage.enableTask')}
                      title={t('tasksPage.enableTask')}
                      onClick={() => onToggleEnabled(task, true)}
                    >
                      <PauseIcon />
                    </IconButton>
                  )
                ) : (
                  <>
                    {!!onRunNow && (
                      <IconButton
                        size="icon-sm"
                        shape="round"
                        className={cx('taskActionButton')}
                        label={t('tasksPage.runNow')}
                        title={t('tasksPage.runNow')}
                        onClick={() => onRunNow(task)}
                      >
                        <PlayIcon />
                      </IconButton>
                    )}
                    {!!onEdit && (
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
                    )}
                    {onToggleEnabled && (
                      <IconButton
                        size="icon-sm"
                        shape="round"
                        className={cx(
                          'taskActionButton',
                          !task.enabled && 'taskActionButtonPaused'
                        )}
                        label={
                          task.enabled ? t('tasksPage.disableTask') : t('tasksPage.enableTask')
                        }
                        title={
                          task.enabled ? t('tasksPage.disableTask') : t('tasksPage.enableTask')
                        }
                        onClick={() => onToggleEnabled(task, !task.enabled)}
                      >
                        <PauseIcon />
                      </IconButton>
                    )}
                    {!!onDelete && (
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
                    )}
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function getScheduledTaskScheduleSummary(
  task: ScheduledTask,
  t: (key: MessageKey, values?: TranslateParams) => string
): string {
  if (task.schedule.kind === 'interval') {
    const minutes = Math.max(1, Math.round(task.schedule.everyMs / 60_000))
    return t('tasksPage.summaryInterval', { minutes })
  }
  if (task.schedule.kind === 'rrule') {
    const description = task.schedule.description?.trim()
    if (description && !isBlank(description)) return description
    const draft = scheduleToFormDraft(task.schedule)
    const time = minuteOfDayToTime(draft.dailyHour * 60 + draft.dailyMinute)
    switch (draft.kind) {
      case 'once':
        return t('tasksPage.summaryOnce', { time })
      case 'daily':
        return t('tasksPage.summaryDaily', { time })
      case 'weekday':
        return t('tasksPage.summaryWeekday', { time })
      case 'weekly':
        return t('tasksPage.summaryWeekly', { time })
      case 'monthly':
        return t('tasksPage.summaryMonthly', { time })
      default:
        return t('tasksPage.summaryCustomSchedule')
    }
  }
  return t('tasksPage.summaryDaily', { time: minuteOfDayToTime(task.schedule.minuteOfDay) })
}

function getScheduledTaskWorkspaceLabel(task: ScheduledTask): string {
  if (task.browserUrl) return getBrowserHost(task.browserUrl)
  if (task.workspaceRoot) return getPathBasename(task.workspaceRoot)
  return ''
}

export function getScheduledTaskSpace(task: ScheduledTask): WorkspaceSpaceKind {
  // 空间归一化按绑定语义查表（宪章 §2）：space 可缺席，走注册表宽容解析；
  // 带站点 URL 的任务视为浏览器空间兜底，未识别空间回退项目空间（与历史一致）。
  const declared = resolveWorkspaceSpaceKind(task.space)
  if ((declared && isSiteBoundSpace(declared)) || task.browserUrl) return WorkspaceSpaceKind.Browser
  if (declared && isUnboundSpace(declared)) return WorkspaceSpaceKind.System
  return WorkspaceSpaceKind.Project
}

function getPathBasename(path: string): string {
  const normalized = path.trim().replace(/[/\\]+$/u, '')
  if (isBlank(normalized)) return ''
  return last(normalized.split(/[/\\]/u)) ?? normalized
}

function getBrowserHost(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    // arch-guard:silent-catch-ok URL 解析失败退回原文显示
    return url
  }
}
