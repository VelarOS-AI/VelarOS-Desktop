/**
 * ScheduleDraftFields — 可复用的调度编辑控件组。
 *
 * 三种模式：每天 / 间隔 / RRULE。RRULE 模式提供「用文字描述」输入框，调用
 * `rendererIpc.scheduler.generateScheduleRule` 把自然语言转成 RRULE 并展示人类可读描述，
 * `status:'unknown'` 时温和提示而不清空已有规则。全部用 @velaros/ui primitives + 既有 CSS Module，
 * 任务面板表单与对话内确认卡共用，避免重复实现。
 */
import { type ReactElement, useMemo, useState } from 'react'
import { CheckCircleIcon, XCircleIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Spin } from '@velaros/ui/primitives/display/Spin'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { NumberInput } from '@velaros/ui/primitives/forms/NumberInput'
import { SegmentedControl } from '@velaros/ui/primitives/forms/SegmentedControl'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  CommonTimezones,
  dateTimeLocalToTimestamp,
  isValidRRuleBody,
  resolveHostTimezone,
  type ScheduleFormDraft,
  type ScheduleFormKind,
  timestampToDateTimeLocal,
} from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const DayMs = 24 * 60 * 60 * 1000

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
    if (input.isBlank || generating) return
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
      (zone) => !zone.isBlank
    )
    return [...new Set(zones)].map((zone) => ({ value: zone, label: zone }))
  }, [draft.timezone])

  const rruleStatus: 'idle' | 'valid' | 'invalid' = draft.rrule.trim().isBlank
    ? 'idle'
    : isValidRRuleBody(draft.rrule)
      ? 'valid'
      : 'invalid'

  const endBeforeStart =
    isPresent(draft.rruleEndAt) && draft.rruleEndAt <= (draft.rruleStartAt ?? Date.now())

  return (
    <>
      <div className={cx('scheduleModeRow')}>
        <SegmentedControl<ScheduleFormKind>
          value={draft.kind}
          onChange={(value) => onChange({ kind: value })}
          options={[
            { value: 'daily', label: t('tasksPage.scheduleDaily') },
            { value: 'interval', label: t('tasksPage.scheduleInterval') },
            { value: 'rrule', label: t('tasksPage.scheduleRrule') },
          ]}
        />
      </div>

      {draft.kind === 'interval' && (
        <div className={cx('formRow')}>
          <div className={cx('inlineNumber')}>
            <NumberInput
              value={draft.intervalMinutes}
              min={1}
              max={10080}
              onChange={(value) => onChange({ intervalMinutes: value })}
            />
          </div>
          <span className={cx('sectionDescription')}>{t('tasksPage.intervalUnitMinutes')}</span>
        </div>
      )}

      {draft.kind === 'daily' && (
        <div className={cx('timeInputs')}>
          <div className={cx('timeField')}>
            <NumberInput
              value={draft.dailyHour}
              min={0}
              max={23}
              onChange={(value) => onChange({ dailyHour: value })}
            />
          </div>
          <span>:</span>
          <div className={cx('timeField')}>
            <NumberInput
              value={draft.dailyMinute}
              min={0}
              max={59}
              onChange={(value) => onChange({ dailyMinute: value })}
            />
          </div>
          <span className={cx('sectionDescription')}>{t('tasksPage.dailyTimeHint')}</span>
        </div>
      )}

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
                disabled={disabled || generating || nlInput.trim().isBlank}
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
            {!draft.rruleDescription.isBlank && (
              <span className={cx('rruleHint')}>{draft.rruleDescription}</span>
            )}
          </div>

          <div className={cx('formField')}>
            <label className={cx('formLabel')} htmlFor={`${idPrefix}-timezone`}>
              {t('tasksPage.fieldTimezone')}
            </label>
            <Select
              id={`${idPrefix}-timezone`}
              value={draft.timezone}
              options={timezoneOptions}
              disabled={disabled}
              onChange={(value) => onChange({ timezone: value })}
            />
          </div>

          <div className={cx('formField')}>
            <label className={cx('formLabel')} htmlFor={`${idPrefix}-start`}>
              {t('tasksPage.fieldStartAt')}
            </label>
            <Input
              id={`${idPrefix}-start`}
              type="datetime-local"
              value={timestampToDateTimeLocal(draft.rruleStartAt)}
              disabled={disabled}
              onChange={(event) =>
                onChange({ rruleStartAt: dateTimeLocalToTimestamp(event.target.value) })
              }
            />
            <span className={cx('rruleHint')}>{t('tasksPage.startAtHint')}</span>
          </div>

          <div className={cx('formField')}>
            <div className={cx('rruleLabelRow')}>
              <label className={cx('formLabel')} htmlFor={`${idPrefix}-end`}>
                {t('tasksPage.fieldEndAt')}
              </label>
              <div className={cx('endToggle')}>
                <span className={cx('endToggleLabel')}>{t('tasksPage.endToggle')}</span>
                <Switch
                  checked={isPresent(draft.rruleEndAt)}
                  disabled={disabled}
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
              <Input
                id={`${idPrefix}-end`}
                type="datetime-local"
                value={timestampToDateTimeLocal(draft.rruleEndAt)}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ rruleEndAt: dateTimeLocalToTimestamp(event.target.value) })
                }
              />
            )}
            {endBeforeStart && (
              <span className={cx('rruleHint', 'rruleHintWarning')}>
                {t('tasksPage.endBeforeStart')}
              </span>
            )}
          </div>
        </div>
      )}
    </>
  )
}
