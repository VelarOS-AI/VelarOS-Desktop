/**
 * ScheduledTaskProposalCard — 对话内「创建定时任务」可编辑确认卡。
 *
 * 模型通过 schedule:propose 工具预填一个 {@link ScheduledTaskProposal}，这里复用
 * 任务页的 ScheduledTaskComposerBody。ScheduledTaskComposerBody renders ComposerModelRunSelector，
 * 所以聊天页创建入口和任务页弹窗共享同一套模型/思考深度/工作区控件。
 */
import { memo, type ReactElement, useMemo, useState } from 'react'
import {
  buildScheduledTaskExecutionModes,
  buildScheduledTaskAttachmentPayload,
  isScheduledTaskExecutionTargetSubmittable,
  ScheduledTaskComposerBody,
} from '@mods/scheduled-tasks/renderer/components/ScheduledTaskComposerDialog'
import {
  formDraftToSchedule,
  isScheduleDraftSubmittable,
  proposalToScheduleDraft,
  type ScheduleFormDraft,
} from '@mods/scheduled-tasks/renderer/models/scheduleFormat'
import { CalendarCheckIcon, CheckCircleIcon } from '@phosphor-icons/react'
import type { ChatPromptFeatureId, ReasoningLevel } from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures } from '@velaros-ai/agent/protocol'
import { isBlank, isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId } from '@velaros-ai/model/contracts'
import { InteractionSuggestionCard, StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type {
  ProductConversationScheduledTaskProposal,
  ProductConversationScheduledTaskProposalBlock,
} from '@shared/conversation/ProductConversation'
import { isSiteBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import {
  buildChatCardResolution,
  recordChatCardResolution,
} from '@utils/chat/chatCardResolutionStore'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '../../styles/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const DefaultReasoningLevel: ReasoningLevel = 'medium'

function ScheduledTaskProposalCardInner({
  block,
  sessionId,
}: {
  block: ProductConversationScheduledTaskProposalBlock
  sessionId: string
}): ReactElement {
  const { t, locale } = useI18n()
  const { proposal } = block
  const seeded = useMemo(() => proposalToScheduleDraft(proposal), [proposal])

  const [name, setName] = useState(proposal.name)
  const [prompt, setPrompt] = useState(proposal.prompt)
  const [space, setSpace] = useState<WorkspaceSpaceKind>(inferProposalSpace(proposal))
  const [workspaceRoot, setWorkspaceRoot] = useState(proposal.workspaceRoot ?? '')
  const [browserUrl, setBrowserUrl] = useState(proposal.browserUrl ?? '')
  const [provider, setProvider] = useState<Nullable<ChatProviderId>>(toNullable(proposal.provider))
  const [model, setModel] = useState(proposal.model ?? '')
  const [reasoningLevel, setReasoningLevel] = useState<ReasoningLevel>(
    proposal.reasoningLevel ?? DefaultReasoningLevel
  )
  const [promptFeatures, setPromptFeatures] = useState<ChatPromptFeatureId[]>([])
  const [planMode, setPlanMode] = useState(false)
  const [goalMode, setGoalMode] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [draft, setDraft] = useState<ScheduleFormDraft>(seeded.draft)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  // 「已创建」的唯一权威是 block 上的结算记录（随会话存档落盘）。
  const created = !!block.resolution

  const updateDraft = (patch: Partial<ScheduleFormDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const interactionDisabled = submitting || created
  const canSubmit =
    !isBlank(name.trim()) &&
    !isBlank(prompt.trim()) &&
    isScheduleDraftSubmittable(draft) &&
    isScheduledTaskExecutionTargetSubmittable(space, workspaceRoot, browserUrl) &&
    !interactionDisabled

  const handleCreate = async (): Promise<void> => {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      const attachmentPayload = await buildScheduledTaskAttachmentPayload(
        prompt.trim(),
        files,
        locale
      )
      const result = await rendererIpc.scheduler.createScheduledTask({
        // 幂等键 = 提案 id：同一张提案卡无论被点几次（重载复活、并发双击、跨窗口），
        // 调度器都只会有一条任务。没有它时"建了两个定时任务"的根因会被一路怀疑到调度器上。
        idempotencyKey: `scheduled-task-proposal:${proposal.id}`,
        name: name.trim(),
        prompt: prompt.trim(),
        schedule: formDraftToSchedule(draft),
        space,
        workspaceRoot: workspaceRoot.trim() || null,
        browserUrl: isSiteBoundSpace(space) ? browserUrl.trim() : null,
        provider,
        model: model.trim() || null,
        reasoningLevel,
        promptFeatures: normalizePromptFeatures(promptFeatures),
        executionModes: buildScheduledTaskExecutionModes(planMode, goalMode),
        ...attachmentPayload,
      })
      if (!result.ok) {
        setError(AppError.getMessage(result.error))
        return
      }
      recordChatCardResolution({
        sessionId,
        target: { kind: 'scheduled-task-proposal', proposalId: proposal.id },
        resolution: buildChatCardResolution({
          actionKind: 'submit_form',
          approved: true,
          message: name.trim(),
        }),
      })
    } catch (createError) {
      setError(AppError.getMessage(createError))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <InteractionSuggestionCard
      layout="stack"
      tone={created ? 'success' : 'info'}
      icon={
        created ? (
          <CheckCircleIcon size={17} weight="duotone" />
        ) : (
          <CalendarCheckIcon size={17} weight="duotone" />
        )
      }
      title={created ? t('chat.scheduledTaskCardCreatedTitle') : t('chat.scheduledTaskCardTitle')}
      description={
        created
          ? t('chat.scheduledTaskCardCreatedDescription', { name: name.trim() })
          : t('chat.scheduledTaskCardDescription')
      }
      aria-disabled={created}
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
          planMode={planMode}
          goalMode={goalMode}
          files={files}
          disabled={interactionDisabled}
          initialNlInput={seeded.initialNlInput}
          actions={
            <Button
              disabled={!canSubmit || created}
              onClick={() => void handleCreate()}
              className={cx('scheduledTaskCardCreateFromChat')}
            >
              {created ? t('chat.scheduledTaskCardCreatedTitle') : t('tasksPage.createTask')}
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
          onPlanModeChange={setPlanMode}
          onGoalModeChange={setGoalMode}
          onFilesChange={setFiles}
        />

        {isPresent(error) && <span className={cx('rruleHint', 'rruleHintWarning')}>{error}</span>}
      </div>
    </InteractionSuggestionCard>
  )
}

function inferProposalSpace(
  proposal: Pick<ProductConversationScheduledTaskProposal, 'browserUrl' | 'space' | 'workspaceRoot'>
): WorkspaceSpaceKind {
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
