/** 列表与详情使用同一套执行和编辑操作。 */
import type { ReactElement } from 'react'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import type { ScheduledTask, ScheduledTaskCommand } from '@velaros/ipc'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { canRunTask } from '@shared/ScheduledTaskSchedule'
import { useI18n } from '@/i18n/core/I18nContext'

interface RunProps {
  task: ScheduledTask
  running: boolean
  disabled: boolean
  submit(command: ScheduledTaskCommand): Promise<void>
}

export function TaskRunButton({ task, running, disabled, submit }: RunProps): ReactElement {
  const { t } = useI18n()
  const ready = canRunTask(task)
  const label = t(running ? 'tasksPage.stop' : ready ? 'tasksPage.runNow' : 'tasksPage.trialRun')
  return (
    <IconButton
      size="icon-sm"
      label={label}
      title={label}
      variant={running ? 'destructiveGhost' : 'ghost'}
      disabled={disabled}
      onClick={() =>
        void submit({ action: running ? 'cancel' : ready ? 'run' : 'trial', id: task.id })
      }
    >
      {running ? <StopIcon size={16} weight="fill" /> : <PlayIcon size={16} weight="fill" />}
    </IconButton>
  )
}

export function TaskEditButton({
  disabled,
  onClick,
}: {
  disabled: boolean
  onClick(): void
}): ReactElement {
  const { t } = useI18n()
  const label = t('tasksPage.editTask')
  return (
    <IconButton
      size="icon-sm"
      variant="ghost"
      disabled={disabled}
      label={label}
      title={label}
      onClick={onClick}
    >
      <PencilSimpleIcon size={16} />
    </IconButton>
  )
}
