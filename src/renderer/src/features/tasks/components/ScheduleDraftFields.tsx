/**
 * ScheduleDraftFields — 可复用的调度编辑控件组。
 *
 * 三种模式：每天 / 间隔 / RRULE。RRULE 模式提供「用文字描述」输入框，调用
 * `rendererIpc.scheduler.generateScheduleRule` 把自然语言转成 RRULE 并展示人类可读描述，
 * `status:'unknown'` 时温和提示而不清空已有规则。全部用 @velaros/ui primitives + 既有 CSS Module，
 * 任务面板表单与对话内确认卡共用，避免重复实现。
 */
import { type ReactElement, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Spin } from '@velaros/ui/primitives/display/Spin'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { NumberInput } from '@velaros/ui/primitives/forms/NumberInput'
import { SegmentedControl } from '@velaros/ui/primitives/forms/SegmentedControl'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  type ScheduleFormDraft,
  type ScheduleFormKind,
} from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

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
            <label className={cx('formLabel')} htmlFor={`${idPrefix}-rrule`}>
              {t('tasksPage.rruleLabel')}
            </label>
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
        </div>
      )}
    </>
  )
}
