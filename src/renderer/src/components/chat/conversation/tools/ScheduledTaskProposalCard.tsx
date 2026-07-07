/**
 * ScheduledTaskProposalCard — 对话内「创建定时任务」可编辑确认卡。
 *
 * 模型通过 propose_scheduled_task 工具预填一个 {@link ScheduledTaskProposal}，这里复用
 * 任务页的 ScheduledTaskComposerBody。ScheduledTaskComposerBody renders ComposerModelRunSelector，
 * 所以聊天页创建入口和任务页弹窗共享同一套模型/思考深度/工作区控件。
 */
import { memo, type ReactElement, useMemo, useState } from 'react'
import { CalendarCheckIcon, CheckCircleIcon } from '@phosphor-icons/react'

import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type {
  ChatPromptFeatureId,
  ChatProviderId,
  ContentBlock,
  ReasoningLevel,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'

import { InteractionSuggestionCard } from '@components/business/chat'
import {
  buildScheduledTaskAttachmentPayload,
  isScheduledTaskExecutionTargetSubmittable,
  ScheduledTaskComposerBody,
} from '@features/tasks/components/ScheduledTaskComposerDialog'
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

const DefaultReasoningLevel: ReasoningLevel = 'medium'

function ScheduledTaskProposalCardInner({
  block,
}: {
  block: Extract<ContentBlock, { type: 'scheduled-task-proposal' }>
}): ReactElement {
  const { t, locale } = useI18n()
  const { proposal } = block
  const seeded = useMemo(() => proposalToScheduleDraft(proposal), [proposal])

  const [name, setName] = useState(proposal.name)
  const [prompt, setPrompt] = useState(proposal.prompt)
  const [space, setSpace] = useState<WorkspaceSpaceKind>(inferProposalSpace(proposal))
  const [workspaceRoot, setWorkspaceRoot] = useState(proposal.workspaceRoot ?? '')
  const [browserUrl, setBrowserUrl] = useState(proposal.browserUrl ?? '')
  const [provider, setProvider] = useState<Nullable<ChatProviderId>>(proposal.provider ?? null)
  const [model, setModel] = useState(proposal.model ?? '')
  const [reasoningLevel, setReasoningLevel] = useState<ReasoningLevel>(
    proposal.reasoningLevel ?? DefaultReasoningLevel
  )
  const [promptFeatures, setPromptFeatures] = useState<ChatPromptFeatureId[]>(
    normalizePromptFeatures(proposal.promptFeatures ?? [])
  )
  const [goalMode, setGoalMode] = useState(proposal.goalMode === true)
  const [files, setFiles] = useState<File[]>([])
  const [draft, setDraft] = useState<ScheduleFormDraft>(seeded.draft)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const [created, setCreated] = useState(false)

  const updateDraft = (patch: Partial<ScheduleFormDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const canSubmit =
    !name.trim().isBlank &&
    !prompt.trim().isBlank &&
    isScheduleDraftSubmittable(draft) &&
    isScheduledTaskExecutionTargetSubmittable(space, workspaceRoot, browserUrl) &&
    !submitting

  const handleCreate = async (): Promise<void> => {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      const attachmentPayload = await buildScheduledTaskAttachmentPayload(prompt.trim(), files, locale)
      const result = await rendererIpc.scheduler.createScheduledTask({
        name: name.trim(),
        prompt: prompt.trim(),
        schedule: formDraftToSchedule(draft),
        space,
        workspaceRoot: workspaceRoot.trim() || null,
        browserUrl: space === WorkspaceSpaceKind.Browser ? browserUrl.trim() : null,
        provider,
        model: model.trim() || null,
        reasoningLevel,
        promptFeatures: normalizePromptFeatures(promptFeatures),
        goalMode,
        ...attachmentPayload,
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
        <ScheduledTaskComposerBody
          idPrefix={`proposal-${proposal.id}`}
          name={name}
          prompt={prompt}
          draft={draft}
          space={space}
          workspaceRoot={workspaceRoot}
          browserUrl={browserUrl}
          provider={provider}
          model={model}
          reasoningLevel={reasoningLevel}
          promptFeatures={promptFeatures}
          goalMode={goalMode}
          files={files}
          disabled={submitting}
          initialNlInput={seeded.initialNlInput}
          actions={
            <Button
              disabled={!canSubmit}
              onClick={() => void handleCreate()}
              className={cx('scheduledTaskCardCreateFromChat')}
            >
              {t('tasksPage.createTask')}
            </Button>
          }
          onNameChange={setName}
          onPromptChange={setPrompt}
          onDraftChange={updateDraft}
          onSpaceChange={setSpace}
          onWorkspaceRootChange={setWorkspaceRoot}
          onBrowserUrlChange={setBrowserUrl}
          onModelSelectionChange={(nextProvider, nextModel) => {
            setProvider(nextProvider)
            setModel(nextModel)
          }}
          onReasoningLevelChange={setReasoningLevel}
          onPromptFeaturesChange={setPromptFeatures}
          onGoalModeChange={setGoalMode}
          onFilesChange={setFiles}
        />

        {isPresent(error) && (
          <span className={cx('rruleHint', 'rruleHintWarning')}>{error}</span>
        )}
      </div>
    </InteractionSuggestionCard>
  )
}

function inferProposalSpace(proposal: {
  space?: Nullable<WorkspaceSpaceKind>
  browserUrl?: Nullable<string>
  workspaceRoot?: Nullable<string>
}): WorkspaceSpaceKind {
  return (
    proposal.space ??
    (proposal.browserUrl
      ? WorkspaceSpaceKind.Browser
      : proposal.workspaceRoot
        ? WorkspaceSpaceKind.Project
        : WorkspaceSpaceKind.Project)
  )
}

export const ScheduledTaskProposalCard = memo(ScheduledTaskProposalCardInner)
ScheduledTaskProposalCard.displayName = 'ScheduledTaskProposalCard'
