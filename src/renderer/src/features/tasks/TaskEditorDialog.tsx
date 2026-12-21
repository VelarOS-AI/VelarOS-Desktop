/** 新建和编辑共用受控草稿，预览始终按设备当地时间计算。 */
import { type ReactElement, useState } from 'react'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import type { ScheduledTask, ScheduledTaskDraft } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { CalendarDatePicker } from '@velaros-ai/ui/primitives/forms/Calendar'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { TimePicker } from '@velaros-ai/ui/primitives/forms/TimePicker'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import {
  nextScheduledOccurrence,
  scheduleDays,
  TaskNameLimit,
  TaskPromptLimit,
} from '@shared/ScheduledTaskSchedule'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/pages/TasksPage.module.css'

type Schedule = ScheduledTaskDraft['schedule']
interface EditorProps {
  task?: ScheduledTask
  pending: boolean
  error: string
  onClose(): void
  onSave(draft: ScheduledTaskDraft): void
}

const Week = [1, 2, 3, 4, 5, 6, 0]
const StartDelayMs = 30 * 60_000

function initialSchedule(): Schedule {
  const local = new Date(Date.now() + StartDelayMs)
  const wall = new Date(local.getTime() - local.getTimezoneOffset() * 60_000)
  return { frequency: 'once', start: wall.toISOString().slice(0, 16) }
}

export function TaskEditorDialog({
  task,
  pending,
  error,
  onClose,
  onSave,
}: EditorProps): ReactElement {
  const { t, locale } = useI18n()
  const [name, setName] = useState(task?.name ?? '')
  const [prompt, setPrompt] = useState(task?.prompt ?? '')
  const [schedule, setSchedule] = useState(() => task?.schedule ?? initialSchedule())
  const { frequency, start } = schedule
  const [date, time] = start.split('T')
  const next = date ? nextScheduledOccurrence(schedule, Date.now()) : null
  const days = scheduleDays(schedule)
  const isInvalid = !name.trim() || !prompt.trim() || next === null
  const toggleDay = (day: number): void => {
    const selected = new Set(days)
    if (selected.has(day)) selected.delete(day)
    else selected.add(day)
    setSchedule({ ...schedule, weekdays: Week.filter((value) => selected.has(value)) })
  }

  return (
    <SettingsPanelDialog
      open
      chroming="soft"
      size="lg"
      className={styles.editor}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t(task ? 'tasksPage.editTask' : 'tasksPage.newTask')}
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={pending} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            type="submit"
            form="scheduled-task-form"
            disabled={pending || isInvalid}
          >
            {pending ? t('common.saving') : t(task ? 'common.save' : 'tasksPage.createTask')}
          </Button>
        </>
      }
    >
      <form
        className={styles.form}
        id="scheduled-task-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!isInvalid && !pending)
            onSave({ name: name.trim(), prompt: prompt.trim(), schedule, locale })
        }}
      >
        <div className={styles.field}>
          <label htmlFor="scheduled-task-name">{t('tasksPage.fieldName')}</label>
          <Input
            id="scheduled-task-name"
            required
            maxLength={TaskNameLimit}
            disabled={pending}
            value={name}
            placeholder={t('tasksPage.fieldNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="scheduled-task-prompt">{t('tasksPage.fieldPrompt')}</label>
          <Textarea
            id="scheduled-task-prompt"
            required
            rows={5}
            maxLength={TaskPromptLimit}
            disabled={pending}
            value={prompt}
            placeholder={t('tasksPage.fieldPromptPlaceholder')}
            onChange={(event) => setPrompt(event.target.value)}
          />
          {task?.workflow && task.prompt !== prompt.trim() && (
            <p className={styles.warning}>{t('tasksPage.promptChanged')}</p>
          )}
        </div>
        <div className={styles.planner}>
          <div className={styles.planRow}>
            <span>{t('tasksPage.fieldSchedule')}</span>
            <SegmentedControl<Schedule['frequency']>
              ariaLabel={t('tasksPage.fieldSchedule')}
              value={frequency}
              className={styles.frequency}
              options={(['once', 'daily', 'weekly'] as const).map((value) => ({
                value,
                label: t(`tasksPage.frequency.${value}`),
                disabled: pending,
              }))}
              onChange={(value) => {
                if (value !== frequency) setSchedule({ start, frequency: value })
              }}
            />
          </div>
          {frequency === 'weekly' && (
            <div className={styles.days} role="group" aria-label={t('tasksPage.frequency.weekly')}>
              {Week.map((day) => {
                const active = days.includes(day)
                const weekday = new Date(2024, 0, 7 + day)
                return (
                  <Button
                    key={day}
                    size="sm"
                    aria-pressed={active}
                    variant={active ? 'default' : 'ghost'}
                    aria-label={weekday.toLocaleDateString(locale, { weekday: 'long' })}
                    disabled={pending || (active && days.length === 1)}
                    onClick={() => toggleDay(day)}
                  >
                    {weekday.toLocaleDateString(locale, { weekday: 'short' })}
                  </Button>
                )
              })}
            </div>
          )}
          <div className={styles.planRow}>
            <span>{t('tasksPage.fieldStartAt')}</span>
            <div className={styles.start}>
              <CalendarDatePicker
                value={date}
                localeCode={locale}
                disabled={pending}
                ariaLabel={t('common.chooseDate')}
                onChange={(value) => setSchedule({ ...schedule, start: `${value ?? ''}T${time}` })}
              />
              <TimePicker
                value={time}
                disabled={pending}
                aria-label={t('common.chooseTime')}
                onChange={(value) => setSchedule({ ...schedule, start: `${date}T${value}` })}
              />
            </div>
          </div>
          <div className={styles.preview} aria-live="polite">
            <ClockIcon size={15} />
            {next !== null ? (
              <>
                {t('tasksPage.nextRun')}{' '}
                <strong>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: 'full',
                    timeStyle: 'short',
                  }).format(next)}
                </strong>
              </>
            ) : (
              <span className={styles.error}>
                {t(date ? 'errors.scheduledTasks.futureStart' : 'common.chooseDate')}
              </span>
            )}
          </div>
        </div>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </form>
    </SettingsPanelDialog>
  )
}
