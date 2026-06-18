import { type ReactElement, useState } from 'react'

import type {
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskUpdateInput,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import {
  defaultScheduleFormDraft,
  formDraftToSchedule,
  isScheduleDraftSubmittable,
  type ScheduleFormDraft,
  scheduleToFormDraft,
} from '../models/scheduleFormat'

import { ScheduleDraftFields } from './ScheduleDraftFields'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface ScheduledTaskFormProps {
  /** 传入则为编辑模式，否则为新建模式。 */
  task?: LooseOptional<ScheduledTask>
  submitting: boolean
  onSubmitCreate: (input: ScheduledTaskCreateInput) => void
  onSubmitUpdate: (input: ScheduledTaskUpdateInput) => void
  onCancel: () => void
}

export function ScheduledTaskForm({
  task,
  submitting,
  onSubmitCreate,
  onSubmitUpdate,
  onCancel,
}: ScheduledTaskFormProps): ReactElement {
  const { t } = useI18n()
  const isEdit = isPresent(task)
  const [name, setName] = useState(task?.name ?? '')
  const [prompt, setPrompt] = useState(task?.prompt ?? '')
  const [workspaceRoot, setWorkspaceRoot] = useState(task?.workspaceRoot ?? '')
  const [draft, setDraft] = useState<ScheduleFormDraft>(
    task ? scheduleToFormDraft(task.schedule) : defaultScheduleFormDraft()
  )

  const updateDraft = (patch: Partial<ScheduleFormDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const handleSubmit = (): void => {
    const trimmedName = name.trim()
    const trimmedPrompt = prompt.trim()
    if (trimmedName.isBlank || trimmedPrompt.isBlank) return
    if (!isScheduleDraftSubmittable(draft)) return
    const schedule = formDraftToSchedule(draft)
    const normalizedRoot = workspaceRoot.trim() || null

    if (isEdit && task) {
      onSubmitUpdate({
        id: task.id,
        name: trimmedName,
        prompt: trimmedPrompt,
        schedule,
        workspaceRoot: normalizedRoot,
      })
    } else {
      onSubmitCreate({
        name: trimmedName,
        prompt: trimmedPrompt,
        schedule,
        workspaceRoot: normalizedRoot,
      })
    }
  }

  const canSubmit =
    !name.trim().isBlank &&
    !prompt.trim().isBlank &&
    isScheduleDraftSubmittable(draft) &&
    !submitting

  return (
    <div className={cx('formCard')}>
      <div className={cx('formField')}>
        <label className={cx('formLabel')} htmlFor="scheduled-task-name">
          {t('tasksPage.fieldName')}
        </label>
        <Input
          id="scheduled-task-name"
          value={name}
          placeholder={t('tasksPage.fieldNamePlaceholder')}
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div className={cx('formField')}>
        <label className={cx('formLabel')} htmlFor="scheduled-task-prompt">
          {t('tasksPage.fieldPrompt')}
        </label>
        <Textarea
          id="scheduled-task-prompt"
          value={prompt}
          rows={3}
          placeholder={t('tasksPage.fieldPromptPlaceholder')}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </div>

      <div className={cx('formField')}>
        <span className={cx('formLabel')}>{t('tasksPage.fieldSchedule')}</span>
        <ScheduleDraftFields draft={draft} onChange={updateDraft} idPrefix="scheduled-task" />
      </div>

      <div className={cx('formField')}>
        <label className={cx('formLabel')} htmlFor="scheduled-task-workspace">
          {t('tasksPage.fieldWorkspaceRoot')}
        </label>
        <Input
          id="scheduled-task-workspace"
          value={workspaceRoot}
          placeholder={t('tasksPage.fieldWorkspaceRootPlaceholder')}
          onChange={(event) => setWorkspaceRoot(event.target.value)}
        />
      </div>

      <div className={cx('formActions')}>
        <Button variant="ghost" onClick={onCancel} disabled={submitting}>
          {t('common.cancel')}
        </Button>
        <Button onClick={handleSubmit} disabled={!canSubmit}>
          {isEdit ? t('common.save') : t('tasksPage.createTask')}
        </Button>
      </div>
    </div>
  )
}
