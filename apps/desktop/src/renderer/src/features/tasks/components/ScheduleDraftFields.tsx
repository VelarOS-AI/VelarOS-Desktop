/**
 * ScheduleDraftFields — 可复用的调度编辑控件组。
 *
 * 多种频率预设 + 间隔 + RRULE 高级模式。RRULE 模式提供「用文字描述」输入框，调用
 * `rendererIpc.scheduler.generateScheduleRule` 把自然语言转成 RRULE 并展示人类可读描述，
 * `status:'unknown'` 时温和提示而不清空已有规则。全部用 @velaros-ai/ui primitives + 既有 CSS Module，
 * 任务面板表单与对话内确认卡共用，避免重复实现。
 */
import { type ReactElement, useMemo, useState } from 'react'
import { CheckCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import { isBlank, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { CalendarDatePicker } from '@velaros-ai/ui/primitives/forms/Calendar'
import {
  calendarDateTimeToTimestamp,
  timestampToCalendarDateValue,
  timestampToCalendarTimeValue,
} from '@velaros-ai/ui/primitives/forms/calendarDate'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { NumberInput } from '@velaros-ai/ui/primitives/forms/NumberInput'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { TimePicker } from '@velaros-ai/ui/primitives/forms/TimePicker'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  CommonTimezones,
  createDefaultScheduleStartAt,
  isValidRRuleBody,
  resolveHostTimezone,
  type ScheduleFormDraft,
  type ScheduleFormKind,
} from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const DayMs = 24 * 60 * 60 * 1000
const DefaultAnchorTimeValue = '09:00'
const ScheduleKindsWithStart = new Set<ScheduleFormKind>([
  'once',
  'daily',
  'weekday',
  'weekly',
  'monthly',
  'interval',
  'rrule',
])
const ScheduleKindsWithTimezone = new Set<ScheduleFormKind>([
  'daily',
  'weekday',
  'weekly',
  'monthly',
  'rrule',
])

interface ScheduleDraftFieldsProps {
  draft: ScheduleFormDraft
  onChange: (patch: Partial<ScheduleFormDraft>) => void
  /** 控件 id 前缀，避免同页多实例 label/htmlFor 冲突。 */
  idPrefix?: string
  disabled?: boolean
  /** RRULE 模式「用文字描述」输入框的初始值（模型预填的自然语言时间）。 */
  initialNlInput?: string
}

export function ScheduleDraftFields({
  draft,
  onChange,
  idPrefix = 'schedule',
  disabled = false,
  initialNlInput = '',
}: ScheduleDraftFieldsProps): ReactElement {
  const { t } = useI18n()
  const [nlInput, setNlInput] = useState(initialNlInput)
  const [generating, setGenerating] = useState(false)
  const [generateError, setGenerateError] = useState<Nullable<string>>(null)

  const handleGenerate = async (): Promise<void> => {
    const input = nlInput.trim()
    if (isBlank(input) || generating) return
    setGenerating(true)
    setGenerateError(null)
    try {
      const result = await rendererIpc.scheduler.generateScheduleRule({
        input,
        timezone: draft.timezone,
      })
      if (!result.ok) {
        setGenerateError(AppError.getMessage(result.error))
        return
      }
      const generated = result.data
      if (generated.status !== 'ok' || !generated.rrule) {
        // 非时间类输入或无法识别：保留既有规则，仅温和提示。
        setGenerateError(generated.description || t('tasksPage.rruleGenerateUnknown'))
        return
      }
      onChange({
        rrule: generated.rrule,
        rruleDescription: generated.description,
      })
    } catch (error) {
      setGenerateError(AppError.getMessage(error))
    } finally {
      setGenerating(false)
    }
  }

  const timezoneOptions = useMemo(() => {
    const zones = [draft.timezone, resolveHostTimezone(), ...CommonTimezones].filter(
      (zone) => !isBlank(zone)
    )
    return [...new Set(zones)].map((zone) => ({ value: zone, label: zone }))
  }, [draft.timezone])

  const rruleStatus: 'idle' | 'valid' | 'invalid' = isBlank(draft.rrule.trim())
    ? 'idle'
    : isValidRRuleBody(draft.rrule)
      ? 'valid'
      : 'invalid'

  const showStartAtField = ScheduleKindsWithStart.has(draft.kind)
  const showTimezoneField = ScheduleKindsWithTimezone.has(draft.kind)
  const showIntervalFields = draft.kind === 'interval'
  const showEndAtField = draft.kind === 'rrule'
  const endBeforeStart =
    showEndAtField &&
    isPresent(draft.rruleEndAt) &&
    draft.rruleEndAt <= (draft.rruleStartAt ?? Date.now())

  const updateDateTimeField = (
    key: 'rruleStartAt' | 'rruleEndAt',
    nextDateValue: Nullable<string>,
    nextTimeValue: string
  ): void => {
    const nextTimestamp = calendarDateTimeToTimestamp(nextDateValue, nextTimeValue)

    if (key === 'rruleStartAt') {
      onChange({ rruleStartAt: nextTimestamp })
      return
    }

    onChange({ rruleEndAt: nextTimestamp })
  }

  const updateDateTimeDate = (
    key: 'rruleStartAt' | 'rruleEndAt',
    currentTimestamp: Nullable<number>,
    nextDateValue: Nullable<string>
  ): void => {
    updateDateTimeField(
      key,
      nextDateValue,
      timestampToCalendarTimeValue(currentTimestamp) || DefaultAnchorTimeValue
    )
  }

  const updateDateTimeTime = (
    key: 'rruleStartAt' | 'rruleEndAt',
    currentTimestamp: Nullable<number>,
    nextTimeValue: string
  ): void => {
    const currentDateValue = timestampToCalendarDateValue(currentTimestamp)
    if (isBlank(currentDateValue)) return

    updateDateTimeField(key, currentDateValue, nextTimeValue)
  }

  const handleKindChange = (kind: ScheduleFormKind): void => {
    onChange({
      kind,
      rruleStartAt:
        ScheduleKindsWithStart.has(kind) && !isPresent(draft.rruleStartAt)
          ? createDefaultScheduleStartAt()
          : draft.rruleStartAt,
      rruleEndAt: kind === 'rrule' ? draft.rruleEndAt : null,
    })
  }

  const startDateValue = timestampToCalendarDateValue(draft.rruleStartAt)
  const startTimeValue = timestampToCalendarTimeValue(draft.rruleStartAt) || DefaultAnchorTimeValue
  const endDateValue = timestampToCalendarDateValue(draft.rruleEndAt)
  const endTimeValue = timestampToCalendarTimeValue(draft.rruleEndAt) || DefaultAnchorTimeValue

  return (
    <>
      <div
        className={cx('scheduleFrequencyGroup')}
        role="group"
        aria-label={t('tasksPage.fieldSchedule')}
      >
        {[
          { value: 'once', label: t('tasksPage.scheduleOnce') },
          { value: 'daily', label: t('tasksPage.scheduleDaily') },
          { value: 'weekday', label: t('tasksPage.scheduleWeekday') },
          { value: 'weekly', label: t('tasksPage.scheduleWeekly') },
          { value: 'monthly', label: t('tasksPage.scheduleMonthly') },
          { value: 'interval', label: t('tasksPage.scheduleInterval') },
          { value: 'rrule', label: t('tasksPage.scheduleRrule') },
        ].map((option) => {
          const active = draft.kind === option.value

          return (
            <Button
              key={option.value}
              variant="ghost"
              size="sm"
              active={active}
              className={cx('scheduleFrequencyButton', active && 'scheduleFrequencyButtonActive')}
              disabled={disabled}
              onClick={() => handleKindChange(option.value as ScheduleFormKind)}
            >
              {option.label}
            </Button>
          )
        })}
      </div>

      {draft.kind === 'rrule' && (
        <div className={cx('rruleFields')}>
          <div className={cx('formField')}>
            <label className={cx('formLabel')} htmlFor={`${idPrefix}-nl`}>
              {t('tasksPage.rruleNlLabel')}
            </label>
            <div className={cx('formRow')}>
              <Input
                id={`${idPrefix}-nl`}
                value={nlInput}
                placeholder={t('tasksPage.rruleNlPlaceholder')}
                disabled={disabled || generating}
                onChange={(event) => setNlInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void handleGenerate()
                  }
                }}
              />
              <Button
                variant="secondary"
                disabled={disabled || generating || isBlank(nlInput.trim())}
                onClick={() => void handleGenerate()}
              >
                {generating ? <Spin spinning /> : t('tasksPage.rruleGenerate')}
              </Button>
            </div>
            {isPresent(generateError) && (
              <span className={cx('rruleHint', 'rruleHintWarning')}>{generateError}</span>
            )}
          </div>

          <div className={cx('formField')}>
            <div className={cx('rruleLabelRow')}>
              <label className={cx('formLabel')} htmlFor={`${idPrefix}-rrule`}>
                {t('tasksPage.rruleLabel')}
              </label>
              {rruleStatus === 'valid' && (
                <span className={cx('rruleStatus', 'rruleStatusValid')}>
                  <CheckCircleIcon weight="fill" />
                  {t('tasksPage.rruleValid')}
                </span>
              )}
              {rruleStatus === 'invalid' && (
                <span className={cx('rruleStatus', 'rruleStatusInvalid')}>
                  <XCircleIcon weight="fill" />
                  {t('tasksPage.rruleInvalid')}
                </span>
              )}
            </div>
            <Textarea
              id={`${idPrefix}-rrule`}
              value={draft.rrule}
              rows={2}
              placeholder={t('tasksPage.rrulePlaceholder')}
              disabled={disabled}
              onChange={(event) => onChange({ rrule: event.target.value })}
            />
            {!isBlank(draft.rruleDescription) && (
              <span className={cx('rruleHint')}>{draft.rruleDescription}</span>
            )}
          </div>
        </div>
      )}

      {showStartAtField && (
        <div className={cx('scheduleDateFields')}>
          <div
            className={cx(
              'scheduleDateTopGrid',
              !showTimezoneField && !showIntervalFields && 'scheduleDateTopGridSingle',
              showIntervalFields && 'scheduleDateTopGridInterval'
            )}
          >
            <div className={cx('formField')}>
              <label className={cx('formLabel')} htmlFor={`${idPrefix}-start`}>
                {t('tasksPage.fieldStartAt')}
              </label>
              <div className={cx('scheduleDateTimePair')}>
                <CalendarDatePicker
                  id={`${idPrefix}-start`}
                  value={startDateValue}
                  disabled={disabled}
                  ariaLabel={t('tasksPage.fieldStartAt')}
                  placeholder={t('tasksPage.startAtPlaceholder')}
                  onChange={(nextDateValue) =>
                    updateDateTimeDate('rruleStartAt', draft.rruleStartAt, nextDateValue)
                  }
                />
                <TimePicker
                  id={`${idPrefix}-start-time`}
                  value={startTimeValue}
                  disabled={disabled || isBlank(startDateValue)}
                  aria-label={`${t('tasksPage.fieldStartAt')} ${t('tasksPage.timeLabel')}`}
                  onChange={(nextTimeValue) =>
                    updateDateTimeTime('rruleStartAt', draft.rruleStartAt, nextTimeValue)
                  }
                />
              </div>
            </div>
            {showIntervalFields && (
              <div className={cx('formField')}>
                <label className={cx('formLabel')} htmlFor={`${idPrefix}-interval-minutes`}>
                  {t('tasksPage.fieldIntervalMinutes')}
                </label>
                <div className={cx('scheduleIntervalControl')}>
                  <NumberInput
                    id={`${idPrefix}-interval-minutes`}
                    value={draft.intervalMinutes}
                    min={1}
                    max={10080}
                    variant="plain"
                    className={cx('intervalPlainNumberInput')}
                    disabled={disabled}
                    onChange={(value) => onChange({ intervalMinutes: value })}
                  />
                  <span className={cx('sectionDescription')}>
                    {t('tasksPage.intervalUnitMinutes')}
                  </span>
                </div>
              </div>
            )}
            {showTimezoneField && (
              <div className={cx('formField')}>
                <label className={cx('formLabel')} htmlFor={`${idPrefix}-timezone`}>
                  {t('tasksPage.fieldTimezone')}
                </label>
                <Select
                  id={`${idPrefix}-timezone`}
                  value={draft.timezone}
                  options={timezoneOptions}
                  disabled={disabled}
                  size="sm"
                  className={cx('timezoneSelectTrigger')}
                  onChange={(value) => onChange({ timezone: value })}
                />
              </div>
            )}
          </div>

          {showEndAtField && (
            <div className={cx('formField')}>
              <div className={cx('rruleLabelRow')}>
                <label className={cx('formLabel')} htmlFor={`${idPrefix}-end`}>
                  {t('tasksPage.fieldEndAt')}
                </label>
                <div className={cx('endToggle')}>
                  <Switch
                    checked={isPresent(draft.rruleEndAt)}
                    disabled={disabled}
                    size="xs"
                    aria-label={t('tasksPage.endToggle')}
                    onCheckedChange={(checked) =>
                      onChange({
                        rruleEndAt: checked
                          ? (draft.rruleEndAt ?? (draft.rruleStartAt ?? Date.now()) + DayMs)
                          : null,
                      })
                    }
                  />
                </div>
              </div>
              {isPresent(draft.rruleEndAt) && (
                <div className={cx('scheduleDateTimePair')}>
                  <CalendarDatePicker
                    id={`${idPrefix}-end`}
                    value={endDateValue}
                    disabled={disabled}
                    ariaLabel={t('tasksPage.fieldEndAt')}
                    placeholder={t('tasksPage.endAtPlaceholder')}
                    onChange={(nextDateValue) =>
                      updateDateTimeDate('rruleEndAt', draft.rruleEndAt, nextDateValue)
                    }
                  />
                  <TimePicker
                    id={`${idPrefix}-end-time`}
                    value={endTimeValue}
                    disabled={disabled || isBlank(endDateValue)}
                    aria-label={`${t('tasksPage.fieldEndAt')} ${t('tasksPage.timeLabel')}`}
                    onChange={(nextTimeValue) =>
                      updateDateTimeTime('rruleEndAt', draft.rruleEndAt, nextTimeValue)
                    }
                  />
                </div>
              )}
              {endBeforeStart && (
                <span className={cx('rruleHint', 'rruleHintWarning')}>
                  {t('tasksPage.endBeforeStart')}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}
