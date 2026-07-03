/**
 * ScheduledTaskProposalCard — 对话内「创建定时任务」可编辑确认卡。
 *
 * 模型通过 propose_scheduled_task 工具预填一个 {@link ScheduledTaskProposal}，这里用**我方稳定表单控件**
 * （非任意 HTML）渲染成可复核/修改的卡片：名称、提示词、调度（每天/间隔/RRULE + 自然语言生成）、工作区。
 * 只有用户点「创建」才通过既有 scheduler IPC 真正创建任务，创建成功后卡片切到成功态。
 */
import { memo, type ReactElement, useMemo, useState } from 'react'
import { CalendarCheckIcon, CheckCircleIcon, FolderOpenIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { ContentBlock } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'

import { InteractionSuggestionCard } from '@components/business/chat'
import { ScheduleDraftFields } from '@features/tasks/components/ScheduleDraftFields'
import {
  formDraftToSchedule,
  isScheduleDraftSubmittable,
  proposalToScheduleDraft,
  type ScheduleFormDraft,
} from '@features/tasks/models/scheduleFormat'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

function ScheduledTaskProposalCardInner({
  block,
}: {
  block: Extract<ContentBlock, { type: 'scheduled-task-proposal' }>
}): ReactElement {
  const { t } = useI18n()
  const { proposal } = block
  const seeded = useMemo(() => proposalToScheduleDraft(proposal), [proposal])

  const [name, setName] = useState(proposal.name)
  const [prompt, setPrompt] = useState(proposal.prompt)
  const [workspaceRoot, setWorkspaceRoot] = useState(proposal.workspaceRoot ?? '')
  const [draft, setDraft] = useState<ScheduleFormDraft>(seeded.draft)
  const [submitting, setSubmitting] = useState(false)
  const [pickingWorkspaceRoot, setPickingWorkspaceRoot] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const [created, setCreated] = useState(false)

  const updateDraft = (patch: Partial<ScheduleFormDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const canSubmit =
    !name.trim().isBlank &&
    !prompt.trim().isBlank &&
    isScheduleDraftSubmittable(draft) &&
    !submitting

  const handleCreate = async (): Promise<void> => {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await rendererIpc.scheduler.createScheduledTask({
        name: name.trim(),
        prompt: prompt.trim(),
        schedule: formDraftToSchedule(draft),
        workspaceRoot: workspaceRoot.trim() || null,
      })
      if (!result.ok) {
        setError(AppError.getMessage(result.error))
        return
      }
      setCreated(true)
    } catch (createError) {
      setError(AppError.getMessage(createError))
    } finally {
      setSubmitting(false)
    }
  }

  const handlePickWorkspaceRoot = async (): Promise<void> => {
    if (submitting || pickingWorkspaceRoot) return
    setPickingWorkspaceRoot(true)
    setError(null)
    try {
      const selectedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      const normalizedPath = selectedPath?.trim()
      if (!normalizedPath) return
      setWorkspaceRoot(normalizedPath)
    } catch (pickError) {
      setError(AppError.getMessage(pickError))
    } finally {
      setPickingWorkspaceRoot(false)
    }
  }

  if (created) return (
      <InteractionSuggestionCard
        tone="success"
        icon={<CheckCircleIcon size={17} weight="duotone" />}
        title={t('chat.scheduledTaskCardCreatedTitle')}
        description={t('chat.scheduledTaskCardCreatedDescription', { name: name.trim() })}
      />
    )

  return (
    <InteractionSuggestionCard
      tone="info"
      icon={<CalendarCheckIcon size={17} weight="duotone" />}
      title={t('chat.scheduledTaskCardTitle')}
      description={t('chat.scheduledTaskCardDescription')}
    >
      <div className={cx('proposalForm')}>
        <div className={cx('formField')}>
          <label className={cx('formLabel')} htmlFor={`proposal-${proposal.id}-name`}>
            {t('tasksPage.fieldName')}
          </label>
          <Input
            id={`proposal-${proposal.id}-name`}
            value={name}
            disabled={submitting}
            placeholder={t('tasksPage.fieldNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className={cx('formField')}>
          <label className={cx('formLabel')} htmlFor={`proposal-${proposal.id}-prompt`}>
            {t('tasksPage.fieldPrompt')}
          </label>
          <Textarea
            id={`proposal-${proposal.id}-prompt`}
            value={prompt}
            rows={3}
            disabled={submitting}
            placeholder={t('tasksPage.fieldPromptPlaceholder')}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </div>

        <div className={cx('formField')}>
          <span className={cx('formLabel')}>{t('tasksPage.fieldSchedule')}</span>
          <ScheduleDraftFields
            draft={draft}
            onChange={updateDraft}
            idPrefix={`proposal-${proposal.id}`}
            disabled={submitting}
            initialNlInput={seeded.initialNlInput}
          />
        </div>

        <div className={cx('formField')}>
          <label className={cx('formLabel')} htmlFor={`proposal-${proposal.id}-workspace`}>
            {t('tasksPage.fieldWorkspaceRoot')}
          </label>
          <div className={cx('workspaceDirectoryPicker')}>
            <Button
              id={`proposal-${proposal.id}-workspace`}
              variant="outline"
              size="sm"
              disabled={submitting || pickingWorkspaceRoot}
              className={cx(
                'workspaceDirectoryValue',
                workspaceRoot.trim().isBlank && 'workspaceDirectoryPlaceholder'
              )}
              onClick={() => void handlePickWorkspaceRoot()}
            >
              <FolderOpenIcon size={16} />
              <span>{workspaceRoot.trim() || t('tasksPage.fieldWorkspaceRootPlaceholder')}</span>
            </Button>
          </div>
        </div>

        {isPresent(error) && (
          <span className={cx('rruleHint', 'rruleHintWarning')}>{error}</span>
        )}

        <div className={cx('formActions')}>
          <Button disabled={!canSubmit} onClick={() => void handleCreate()}>
            {t('tasksPage.createTask')}
          </Button>
        </div>
      </div>
    </InteractionSuggestionCard>
  )
}

export const ScheduledTaskProposalCard = memo(ScheduledTaskProposalCardInner)
ScheduledTaskProposalCard.displayName = 'ScheduledTaskProposalCard'
