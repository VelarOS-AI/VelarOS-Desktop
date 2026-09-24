/**
 * ScheduledTaskComposerDialog — 新建/编辑定时任务的弹窗（composer）。
 *
 * 弹窗主体与聊天内确认卡共用 {@link ScheduledTaskComposerBody}，保证调度、工作区、
 * 浏览器 URL、模型和思考深度选择在两个入口里行为一致。
 */
import {
  type ChangeEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  CalendarCheckIcon,
  CaretDownIcon,
  FolderOpenIcon,
  PuzzlePieceIcon,
} from '@phosphor-icons/react'
import { normalizeExecutionModes } from '@velaros-ai/agent/chat'
import type { ChatPromptFeatureId, ExecutionModeId } from '@velaros-ai/agent/protocol'
import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures } from '@velaros-ai/agent/protocol'
import { ReasoningLevelValues } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isPresent, last, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { ChatProviderId } from '@velaros-ai/model/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import type { ChatComposerModelSelectorControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputThinkingDepthControl } from '@velaros-ai/ui/conversation/composer'
import {
  ComposerAddMenu,
  type ComposerAddMenuFeaturesProps,
} from '@velaros-ai/ui/conversation/composer'
import { ComposerFilePreview } from '@velaros-ai/ui/conversation/composer'
import { ComposerModelRunSelector } from '@velaros-ai/ui/conversation/composer'
import { useChatInputFileAttachments } from '@velaros-ai/ui/conversation/composer'
import { useComposerAddMenuState } from '@velaros-ai/ui/conversation/composer'
import type { ChatPromptFeatureId as ConversationPromptFeatureId } from '@velaros-ai/ui/conversation/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { ImagePreviewDialog } from '@velaros-ai/ui/primitives/overlays/ImagePreviewDialog'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import type {
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskUpdateInput,
} from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@components/brand'
import {
  getWorkspaceSpaceBinding,
  isRootBoundSpace,
  isSiteBoundSpace,
  isUnboundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useInstalledSkills } from '@hooks/chat/useInstalledSkills'
import { useImagePreviewDialogMessages } from '@hooks/ui/useImagePreviewDialogMessages'
import { useObjectUrls } from '@hooks/ui/useObjectUrl'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import { formatChatComposerLimitViolation } from '@utils/chat/chatComposerLimits'
import {
  buildAvailableProviderModelOptions,
  getCloudManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseCloudManagedModelOptionValue,
  resolveEffectiveProviderModelSelection,
} from '@utils/model/modelOptions.utils'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { rendererIpc, resolveDroppedFilePath } from '@/ipc'
import { useCloudAccount, useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import { DesktopConversationComposerPortProvider } from '@/runtime/conversation/DesktopConversationComposerPortProvider'
import { projectPromptFeaturesForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import {
  defaultScheduleFormDraft,
  formDraftToSchedule,
  isScheduleDraftSubmittable,
  type ScheduleFormDraft,
  scheduleToFormDraft,
} from '../models/scheduleFormat'

import { ScheduleDraftFields } from './ScheduleDraftFields'

import styles from '../styles/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const DefaultReasoningLevel: ReasoningLevel = 'medium'
const EmptyScheduledTaskSkillItems: ComposerAddMenuFeaturesProps['availableSkills'] = []
const EmptyScheduledTaskQuickPrompts: ComposerAddMenuFeaturesProps['quickPrompts'] = []
const EmptyScheduledTaskPluginOptions: ComposerAddMenuFeaturesProps['pluginOptions'] = []
const EmptyScheduledTaskSelectedSkillIds = new Set<string>()
const EmptyScheduledTaskFiles: File[] = []
const noopScheduledTaskComposerMenuAction = (): void => undefined

export function buildScheduledTaskExecutionModes(
  planMode: boolean,
  goalMode: boolean
): ExecutionModeId[] {
  return normalizeExecutionModes([...(planMode ? ['plan'] : []), ...(goalMode ? ['goal'] : [])])
}

interface ScheduledTaskAttachmentPayload {
  attachments: NonNullable<ScheduledTaskCreateInput['attachments']>
  serializedImageAttachments: NonNullable<ScheduledTaskCreateInput['serializedImageAttachments']>
}

export async function buildScheduledTaskAttachmentPayload(
  prompt: string,
  files: readonly File[],
  locale: ReturnType<typeof useI18n>['locale']
): Promise<ScheduledTaskAttachmentPayload> {
  if (isEmpty(files)) return { attachments: [], serializedImageAttachments: [] }

  const message = await buildComposerMessage(prompt, [...files], locale, [], {
    resolveFilePath: resolveDroppedFilePath,
  })
  return {
    attachments: message.attachments,
    serializedImageAttachments: message.serialized.imageAttachments ?? [],
  }
}

export type ScheduledTaskComposerState =
  { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; task: ScheduledTask }

interface ScheduledTaskComposerDialogProps {
  state: ScheduledTaskComposerState
  submitting: boolean
  onCreate: (input: ScheduledTaskCreateInput) => void
  onUpdate: (input: ScheduledTaskUpdateInput) => void
  onClose: () => void
}

interface ScheduledTaskComposerBodyProps {
  idPrefix: string
  name: string
  prompt: string
  draft: ScheduleFormDraft
  space: WorkspaceSpaceKind
  workspaceRoot: string
  browserUrl: string
  provider: Nullable<ChatProviderId>
  model: string
  reasoningLevel: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  planMode: boolean
  goalMode: boolean
  files?: File[]
  disabled?: boolean
  autoFocusName?: boolean
  initialNlInput?: string
  actions?: ReactNode
  hideTitleInput?: boolean
  onNameChange: (value: string) => void
  onPromptChange: (value: string) => void
  onDraftChange: (patch: Partial<ScheduleFormDraft>) => void
  onSpaceChange: (value: WorkspaceSpaceKind) => void
  onWorkspaceRootChange: (value: string) => void
  onBrowserUrlChange: (value: string) => void
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  onReasoningLevelChange: (value: ReasoningLevel) => void
  onPromptFeaturesChange: (value: ChatPromptFeatureId[]) => void
  onPlanModeChange: (value: boolean) => void
  onGoalModeChange: (value: boolean) => void
  onFilesChange?: (value: File[]) => void
}

export function ScheduledTaskComposerDialog({
  state,
  submitting,
  onCreate,
  onUpdate,
  onClose,
}: ScheduledTaskComposerDialogProps): ReactElement {
  const { t, locale } = useI18n()
  const isOpen = state.mode !== 'closed'
  const isEdit = state.mode === 'edit'
  const task = state.mode === 'edit' ? state.task : undefined

  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [space, setSpace] = useState<WorkspaceSpaceKind>(WorkspaceSpaceKind.Project)
  const [workspaceRoot, setWorkspaceRoot] = useState('')
  const [browserUrl, setBrowserUrl] = useState('')
  const [provider, setProvider] = useState<Nullable<ChatProviderId>>(null)
  const [model, setModel] = useState('')
  const [reasoningLevel, setReasoningLevel] = useState<ReasoningLevel>(DefaultReasoningLevel)
  const [promptFeatures, setPromptFeatures] = useState<ChatPromptFeatureId[]>([])
  const [planMode, setPlanMode] = useState(false)
  const [goalMode, setGoalMode] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [draft, setDraft] = useState<ScheduleFormDraft>(defaultScheduleFormDraft())

  // 每次打开（或切换编辑目标）时用任务数据/默认值重置表单，避免残留上一次的输入。
  useEffect(() => {
    if (!isOpen) return
    setName(task?.name ?? '')
    setPrompt(task?.prompt ?? '')
    setSpace(inferTaskSpace(task))
    setWorkspaceRoot(task?.workspaceRoot ?? '')
    setBrowserUrl(task?.browserUrl ?? '')
    setProvider(task?.provider ?? null)
    setModel(task?.model ?? '')
    setReasoningLevel(task?.reasoningLevel ?? DefaultReasoningLevel)
    setPromptFeatures(normalizePromptFeatures(task?.promptFeatures ?? []))
    const executionModes = normalizeExecutionModes(task?.executionModes)
    setPlanMode(executionModes.includes('plan'))
    setGoalMode(executionModes.includes('goal'))
    setFiles([])
    setDraft(task ? scheduleToFormDraft(task.schedule) : defaultScheduleFormDraft())
  }, [isOpen, task])

  const updateDraft = (patch: Partial<ScheduleFormDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const canSubmit =
    !isBlank(name.trim()) &&
    !isBlank(prompt.trim()) &&
    isScheduleDraftSubmittable(draft) &&
    isScheduledTaskExecutionTargetSubmittable(space, workspaceRoot, browserUrl) &&
    !submitting

  const handleSubmit = async (): Promise<void> => {
    const trimmedName = name.trim()
    const trimmedPrompt = prompt.trim()
    if (isBlank(trimmedName) || isBlank(trimmedPrompt)) return
    if (!isScheduleDraftSubmittable(draft)) return
    if (!isScheduledTaskExecutionTargetSubmittable(space, workspaceRoot, browserUrl)) return
    const schedule = formDraftToSchedule(draft)
    const normalizedRoot = workspaceRoot.trim() || null
    const normalizedBrowserUrl = isSiteBoundSpace(space) ? browserUrl.trim() : null
    const normalizedModel = model.trim() || null
    const attachmentPayload = files.length
      ? await buildScheduledTaskAttachmentPayload(trimmedPrompt, files, locale)
      : {
          attachments: task?.attachments ?? [],
          serializedImageAttachments: task?.serializedImageAttachments ?? [],
        }

    if (isEdit && task) {
      onUpdate({
        id: task.id,
        name: trimmedName,
        prompt: trimmedPrompt,
        schedule,
        space,
        workspaceRoot: normalizedRoot,
        browserUrl: normalizedBrowserUrl,
        provider,
        model: normalizedModel,
        reasoningLevel,
        promptFeatures: normalizePromptFeatures(promptFeatures),
        executionModes: buildScheduledTaskExecutionModes(planMode, goalMode),
        ...attachmentPayload,
      })
    } else {
      onCreate({
        name: trimmedName,
        prompt: trimmedPrompt,
        schedule,
        space,
        workspaceRoot: normalizedRoot,
        browserUrl: normalizedBrowserUrl,
        provider,
        model: normalizedModel,
        reasoningLevel,
        promptFeatures: normalizePromptFeatures(promptFeatures),
        executionModes: buildScheduledTaskExecutionModes(planMode, goalMode),
        ...attachmentPayload,
      })
    }
  }

  return (
    <SettingsPanelDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose()
      }}
      title={
        <Input
          id="scheduled-task-name"
          aria-label={t('tasksPage.fieldName')}
          autoFocus
          value={name}
          placeholder={t('tasksPage.fieldNamePlaceholder')}
          disabled={submitting}
          className={cx('scheduledTaskTitleInput', 'scheduledTaskHeaderTitleInput')}
          onChange={(event) => setName(event.target.value)}
        />
      }
      chroming="soft"
      size="lg"
      className={cx('scheduledTaskComposerDialog')}
      bodyClassName={cx('scheduledTaskComposerDialogBody')}
    >
      <ScheduledTaskComposerBody
        idPrefix="scheduled-task"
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
        disabled={submitting}
        hideTitleInput
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" onClick={() => void handleSubmit()} disabled={!canSubmit}>
              {isEdit ? t('common.save') : t('tasksPage.createTask')}
            </Button>
          </>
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
    </SettingsPanelDialog>
  )
}

export function ScheduledTaskComposerBody({
  idPrefix,
  name,
  prompt,
  draft,
  space,
  workspaceRoot,
  browserUrl,
  provider,
  model,
  reasoningLevel,
  promptFeatures,
  planMode,
  goalMode,
  files = EmptyScheduledTaskFiles,
  disabled = false,
  autoFocusName = false,
  initialNlInput,
  actions,
  hideTitleInput = false,
  onNameChange,
  onPromptChange,
  onDraftChange,
  onSpaceChange,
  onWorkspaceRootChange,
  onBrowserUrlChange,
  onModelSelectionChange,
  onReasoningLevelChange,
  onPromptFeaturesChange,
  onPlanModeChange,
  onGoalModeChange,
  onFilesChange,
}: ScheduledTaskComposerBodyProps): ReactElement {
  const { t } = useI18n()
  const globalMessage = useGlobalMessage()
  const installedSkills = useInstalledSkills()
  const {
    composerMenuOpen,
    composerSubmenuId,
    setComposerMenuOpenState,
    closeComposerSubmenus,
    handleComposerActiveSubmenuChange,
  } = useComposerAddMenuState()
  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false)
  const [scheduleMenuOpen, setScheduleMenuOpen] = useState(false)
  const [skillMenuOpen, setSkillMenuOpen] = useState(false)
  const [pickingWorkspaceRoot, setPickingWorkspaceRoot] = useState(false)
  const [workspaceRootError, setWorkspaceRootError] = useState<Nullable<string>>(null)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<Nullable<number>>(null)
  const filesRef = useRef<File[]>(files)
  const browserUrlInputId =
    idPrefix === 'scheduled-task' ? 'scheduled-task-browser-url' : `${idPrefix}-browser-url`
  const modelControls = useScheduledTaskModelControls({
    space,
    provider,
    model,
    reasoningLevel,
    disabled,
    onModelSelectionChange,
    onReasoningLevelChange,
  })
  const selectedPromptFeatures = useMemo(
    () =>
      new Set<ConversationPromptFeatureId>(projectPromptFeaturesForConversationUi(promptFeatures)),
    [promptFeatures]
  )
  const handleAttachmentLimitViolation = useCallback(
    (violation: Parameters<typeof formatChatComposerLimitViolation>[0]): void => {
      globalMessage.warning({
        title: t('chat.composerLimitTitle'),
        description: formatChatComposerLimitViolation(violation, t),
      })
    },
    [globalMessage, t]
  )
  const { fileInputRef, canAcceptFiles, handleFileSelect, handleRemoveFile, handleSelectFiles } =
    useChatInputFileAttachments({
      files,
      onFilesChange,
      filesRef,
      disabled,
      closeComposerMenu: () => setComposerMenuOpenState(false),
      onAttachmentLimitViolation: handleAttachmentLimitViolation,
    })
  const handleHiddenFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      handleFileSelect(event.target.files)
      event.target.value = ''
    },
    [handleFileSelect]
  )
  const imageSourceFiles = useMemo(() => {
    const nextImageSourceFiles: File[] = []
    for (const file of files) {
      if (file.type.startsWith('image/')) nextImageSourceFiles.push(file)
    }
    return nextImageSourceFiles
  }, [files])
  const imagePreviewUrls = useObjectUrls(imageSourceFiles)
  const imagePreviewMessages = useImagePreviewDialogMessages()
  const previewItems = useMemo(() => {
    const items: Array<{
      id: string
      src: string
      alt: string
      title: string
      description: string
    }> = []

    imageSourceFiles.forEach((file, index) => {
      const src = imagePreviewUrls[index]
      if (!src) return
      items.push({
        id: `${file.name}-${file.size}-${file.lastModified}`,
        src,
        alt: file.name,
        title: file.name,
        description: file.type || t('composer.fileLabel', { meta: file.name }),
      })
    })

    return items
  }, [imagePreviewUrls, imageSourceFiles, t])

  useEffect(() => {
    if (!isPresent(previewOpenIndex)) return

    if (previewOpenIndex >= imageSourceFiles.length) {
      setPreviewOpenIndex(imageSourceFiles.length ? imageSourceFiles.length - 1 : null)
    }
  }, [imageSourceFiles.length, previewOpenIndex])

  const handleImportSkillPrompt = async (skillId: string): Promise<void> => {
    const result = await rendererIpc.settings.readSkill({ id: skillId })
    if (result.ok) {
      onPromptChange(result.data)
      setSkillMenuOpen(false)
    }
  }

  const handlePickWorkspaceRoot = async (): Promise<void> => {
    if (disabled || pickingWorkspaceRoot) return
    setPickingWorkspaceRoot(true)
    setWorkspaceRootError(null)
    try {
      const selectedPath = Result.unwrap(await rendererIpc.system.pickDirectory())
      const normalizedPath = selectedPath?.trim()
      if (!normalizedPath) return
      onWorkspaceRootChange(normalizedPath)
      // 选了目录即进入 root 绑定空间；无绑定空间（日常任务）自动切换（宪章 §2 查表化）。
      if (isUnboundSpace(space)) onSpaceChange(WorkspaceSpaceKind.Project)
    } catch (pickError) {
      setWorkspaceRootError(AppError.getMessage(pickError))
    } finally {
      setPickingWorkspaceRoot(false)
    }
  }

  return (
    <DesktopConversationComposerPortProvider>
      <div className={cx('scheduledTaskComposerShell')}>
        <div className={cx('scheduledTaskComposerMain')}>
          {!hideTitleInput && (
            <div className={cx('formField')}>
              <Input
                id={`${idPrefix}-name`}
                aria-label={t('tasksPage.fieldName')}
                autoFocus={autoFocusName}
                value={name}
                placeholder={t('tasksPage.fieldNamePlaceholder')}
                disabled={disabled}
                className={cx('scheduledTaskTitleInput')}
                onChange={(event) => onNameChange(event.target.value)}
              />
            </div>
          )}

          <div className={cx('formField')}>
            <Textarea
              id={`${idPrefix}-prompt`}
              aria-label={t('tasksPage.fieldPrompt')}
              value={prompt}
              rows={10}
              disabled={disabled}
              className={cx('scheduledTaskComposerPrompt')}
              placeholder={t('tasksPage.fieldPromptPlaceholder')}
              onChange={(event) => onPromptChange(event.target.value)}
            />
            <ComposerFilePreview
              files={files}
              disabled={disabled}
              imageOpenPreviewLabel={t('chat.openImagePreview')}
              removeFileLabel={t('chat.removeFile')}
              onPreviewImageSubsetIndex={setPreviewOpenIndex}
              onRemoveFileAtFilesIndex={handleRemoveFile}
            />
          </div>
        </div>

        <div className={cx('scheduledTaskComposerToolbar')}>
          {!!onFilesChange && (
            <Input
              ref={fileInputRef}
              type="file"
              multiple
              variant="ghost"
              size="sm"
              onChange={handleHiddenFileInputChange}
              className={cx('scheduledTaskFileInputHidden')}
              disabled={!canAcceptFiles}
            />
          )}
          <ComposerAddMenu
            chrome={{
              disabled,
              // 宿主 MessageKey（字面量并集）窄于包件契约的 string key：装配边界 cast 对齐。
              t: t as (key: string, params?: Record<string, string | number>) => string,
              anchorMenuLabel: t('chat.composerAddMenu'),
            }}
            menu={{
              menuOpen: composerMenuOpen,
              onMenuOpenChange: setComposerMenuOpenState,
              activeSubmenuId: composerSubmenuId,
              onActiveSubmenuChangeFromCascading: handleComposerActiveSubmenuChange,
              onCloseSubmenus: closeComposerSubmenus,
            }}
            attachments={{
              showAddFilesItem: !!onFilesChange,
              onSelectFilesClick: handleSelectFiles,
            }}
            features={{
              showSkillsSubmenu: false,
              showQuickPromptsSubmenu: false,
              showPluginsSubmenu: false,
              canTogglePlanFeature: true,
              planModeActive: planMode,
              updatePlanMode: onPlanModeChange,
              canToggleGoalMode: true,
              goalModeActive: goalMode,
              updateGoalMode: onGoalModeChange,
              availableSkills: EmptyScheduledTaskSkillItems,
              quickPrompts: EmptyScheduledTaskQuickPrompts,
              pluginOptions: EmptyScheduledTaskPluginOptions,
              selectedPromptFeatures,
              updatePromptFeatureGroup: noopScheduledTaskComposerMenuAction,
              selectedSkillIdSet: EmptyScheduledTaskSelectedSkillIds,
              updateSelectedSkill: noopScheduledTaskComposerMenuAction,
              handleSelectQuickPrompt: noopScheduledTaskComposerMenuAction,
            }}
          />

          <Popover open={spaceMenuOpen} onOpenChange={setSpaceMenuOpen}>
            <PopoverAnchor asChild>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                className={cx('scheduledTaskToolbarButton')}
                onClick={() => setSpaceMenuOpen((open) => !open)}
              >
                <WorkspaceSpaceIcon space={space} size={16} />
                <span>{getSpaceLabel(space, t)}</span>
                <CaretDownIcon size={12} />
              </Button>
            </PopoverAnchor>
            <PopoverContent
              align="start"
              sideOffset={8}
              widthStrategy="content"
              className={cx('scheduledTaskToolbarPopover')}
            >
              <div className={cx('scheduledTaskToolbarMenu')}>
                <span className={cx('scheduledTaskPopoverLabel')}>{t('tasksPage.fieldSpace')}</span>
                {WorkspaceSpaceOptions.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={cx(
                      'scheduledTaskToolbarMenuItem',
                      option === space && 'scheduledTaskToolbarMenuItemActive'
                    )}
                    onClick={() => {
                      onSpaceChange(option)
                      setSpaceMenuOpen(false)
                    }}
                  >
                    <WorkspaceSpaceIcon space={option} size={16} />
                    <span>{getSpaceLabel(option, t)}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          {isRootBoundSpace(space) && (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled || pickingWorkspaceRoot}
                className={cx(
                  'scheduledTaskToolbarButton',
                  isBlank(workspaceRoot.trim()) && 'scheduledTaskToolbarPlaceholder'
                )}
                onClick={() => void handlePickWorkspaceRoot()}
              >
                <FolderOpenIcon size={16} />
                <span>{getProjectTargetLabel(workspaceRoot, t)}</span>
              </Button>
              {isPresent(workspaceRootError) && (
                <span className={cx('rruleHint', 'rruleHintWarning')}>{workspaceRootError}</span>
              )}
            </>
          )}

          {isSiteBoundSpace(space) && (
            <label className={cx('scheduledTaskToolbarUrlField')} htmlFor={browserUrlInputId}>
              <ChromeBrowserIcon size={16} />
              <Input
                id={browserUrlInputId}
                value={browserUrl}
                disabled={disabled}
                className={cx('scheduledTaskToolbarUrlInput')}
                placeholder={t('tasksPage.fieldBrowserUrlPlaceholder')}
                onChange={(event) => onBrowserUrlChange(event.target.value)}
              />
            </label>
          )}

          <Popover open={scheduleMenuOpen} onOpenChange={setScheduleMenuOpen}>
            <PopoverAnchor asChild>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                className={cx('scheduledTaskToolbarButton')}
                onClick={() => setScheduleMenuOpen((open) => !open)}
              >
                <CalendarCheckIcon size={16} />
                <span>{formatScheduleToolbarLabel(draft, t)}</span>
                <CaretDownIcon size={12} />
              </Button>
            </PopoverAnchor>
            <PopoverContent
              align="start"
              side="top"
              sideOffset={8}
              widthStrategy="content"
              className={cx('scheduledTaskToolbarPopover', 'scheduledTaskSchedulePopover')}
            >
              <span className={cx('scheduledTaskPopoverLabel')}>
                {t('tasksPage.fieldSchedule')}
              </span>
              <ScheduleDraftFields
                draft={draft}
                onChange={onDraftChange}
                idPrefix={idPrefix}
                disabled={disabled}
                initialNlInput={initialNlInput}
              />
            </PopoverContent>
          </Popover>

          <div className={cx('scheduledTaskModelControl')}>
            <ComposerModelRunSelector
              t={t as (key: string, params?: Record<string, string | number>) => string}
              modelSelector={modelControls.modelSelector}
              thinkingDepth={modelControls.thinkingDepth}
            />
          </div>

          <Popover open={skillMenuOpen} onOpenChange={setSkillMenuOpen}>
            <PopoverAnchor asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                className={cx('scheduledTaskToolbarIconButton')}
                title={t('tasksPage.importPromptFromSkill')}
                onClick={() => setSkillMenuOpen((open) => !open)}
              >
                <PuzzlePieceIcon size={16} />
              </Button>
            </PopoverAnchor>
            <PopoverContent
              align="end"
              sideOffset={8}
              widthStrategy="content"
              className={cx('scheduledTaskToolbarPopover', 'skillImportPopover')}
            >
              {!installedSkills || isEmpty(installedSkills) ? (
                <div className={cx('skillImportEmpty')}>{t('tasksPage.skillImportEmpty')}</div>
              ) : (
                <div className={cx('skillImportList')}>
                  {installedSkills.map((skill) => (
                    <button
                      key={skill.id}
                      type="button"
                      className={cx('skillImportItem')}
                      onClick={() => void handleImportSkillPrompt(skill.id)}
                    >
                      <span className={cx('skillImportName')}>{skill.name}</span>
                      {!isBlank(skill.description) && (
                        <span className={cx('skillImportDescription')}>{skill.description}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>

          {!!actions && <div className={cx('scheduledTaskComposerActions')}>{actions}</div>}
        </div>
        <ImagePreviewDialog
          items={previewItems}
          openIndex={previewOpenIndex}
          onOpenIndexChange={setPreviewOpenIndex}
          messages={imagePreviewMessages}
        />
      </div>
    </DesktopConversationComposerPortProvider>
  )
}

export function isScheduledTaskExecutionTargetSubmittable(
  space: WorkspaceSpaceKind,
  workspaceRoot: string,
  browserUrl: string
): boolean {
  // 执行目标按绑定语义校验：site 需站点 URL，root 需项目目录，无绑定空间恒可提交。
  if (isSiteBoundSpace(space)) return !isBlank(browserUrl.trim())
  if (isRootBoundSpace(space)) return !isBlank(workspaceRoot.trim())
  return true
}

function useScheduledTaskModelControls({
  space,
  provider,
  model,
  reasoningLevel,
  disabled,
  onModelSelectionChange,
  onReasoningLevelChange,
}: {
  space: WorkspaceSpaceKind
  provider: Nullable<ChatProviderId>
  model: string
  reasoningLevel: ReasoningLevel
  disabled: boolean
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  onReasoningLevelChange: (value: ReasoningLevel) => void
}): {
  modelSelector?: ChatComposerModelSelectorControl
  thinkingDepth: ChatInputThinkingDepthControl
} {
  const { t } = useI18n()
  const { updateManagedModelSelection } = useCloudAccount()
  const { config, isSaving } = useChatConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = useAppConfig().modelProvider
  const managedModels = useCloudManagedModelConfigs()
  const providerModelOptions = useMemo(
    () =>
      buildAvailableProviderModelOptions({
        config,
        providerRuntimeConfigs,
        selectedProvider: provider,
        selectedModel: model,
        managedModels,
        workspaceSpace: space,
        t,
      }),
    [config, managedModels, model, provider, providerRuntimeConfigs, space, t]
  )
  const effectiveSelection = useMemo(
    () =>
      resolveEffectiveProviderModelSelection({
        config,
        providerRuntimeConfigs,
        selectedProvider: provider,
        selectedModel: model,
      }),
    [config, model, provider, providerRuntimeConfigs]
  )
  const managedModel = managedModels.find(
    (entry) => entry.providerId === effectiveSelection.provider
  )

  useEffect(() => {
    if (provider || !isBlank(model.trim())) return
    onModelSelectionChange(effectiveSelection.provider, effectiveSelection.model)
  }, [
    effectiveSelection.model,
    effectiveSelection.provider,
    model,
    onModelSelectionChange,
    provider,
  ])

  const modelSelector = useMemo((): ChatComposerModelSelectorControl | undefined => {
    if (isEmpty(providerModelOptions)) return undefined
    return {
      label: t('chat.selectModel'),
      provider: effectiveSelection.provider,
      model: managedModel
        ? getCloudManagedModelSelectionValue(
            managedModel,
            getVelarManagedModelUseCase(space),
            model
          )
        : effectiveSelection.model,
      providers: providerModelOptions,
      disabled: disabled || isSaving,
      onChange: (nextProvider, nextModel) => {
        const provider = nextProvider as ChatProviderId
        const providerManagedModel = managedModels.find((entry) => entry.providerId === provider)
        const managedSelection = providerManagedModel
          ? parseCloudManagedModelOptionValue(providerManagedModel.providerId, nextModel)
          : undefined
        if (managedSelection && providerManagedModel) {
          // 具体 Cloud 模型写入任务，保证不同任务按各自选择稳定执行。
          onModelSelectionChange(provider, managedSelection)
          void setProviderRuntimeConfig(provider, {
            enabled: true,
            defaultModel: managedSelection,
          })
          if (providerManagedModel.providerId === 'velaros')
            void updateManagedModelSelection(managedSelection).catch((error) => {
              Log.tag('cloud-account').warn('Failed to update the managed model selection', error)
            })
          return
        }
        onModelSelectionChange(provider, nextModel)
      },
    }
  }, [
    disabled,
    effectiveSelection.model,
    effectiveSelection.provider,
    isSaving,
    managedModel,
    managedModels,
    onModelSelectionChange,
    providerModelOptions,
    space,
    setProviderRuntimeConfig,
    t,
    updateManagedModelSelection,
  ])

  return {
    modelSelector,
    thinkingDepth: {
      value: ReasoningLevelValues.includes(reasoningLevel) ? reasoningLevel : DefaultReasoningLevel,
      disabled,
      onChange: onReasoningLevelChange,
    },
  }
}

const WorkspaceSpaceOptions = [
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Browser,
] as const

function inferTaskSpace(task: LooseOptional<ScheduledTask>): WorkspaceSpaceKind {
  return (
    task?.space ??
    (task?.browserUrl
      ? WorkspaceSpaceKind.Browser
      : task?.workspaceRoot
        ? WorkspaceSpaceKind.Project
        : WorkspaceSpaceKind.Project)
  )
}

// 任务页的空间措辞变体按绑定语义查表（宪章 §2），不再按枚举硬分派。
function getSpaceLabel(space: WorkspaceSpaceKind, t: (key: any) => string): string {
  switch (getWorkspaceSpaceBinding(space)) {
    case 'site':
      return t('tasksPage.spaceBrowser')
    case 'none':
      return t('tasksPage.spaceSystem')
    case 'root':
    default:
      return t('tasksPage.spaceProject')
  }
}

function getProjectTargetLabel(workspaceRoot: string, t: (key: any) => string): string {
  return getPathBasename(workspaceRoot) || t('tasksPage.fieldWorkspaceRootPlaceholder')
}

function formatScheduleToolbarLabel(draft: ScheduleFormDraft, t: (key: any) => string): string {
  if (draft.kind === 'interval')
    return `${t('tasksPage.scheduleInterval')} ${draft.intervalMinutes}${t(
      'tasksPage.intervalUnitMinutes'
    )}`
  if (draft.kind === 'rrule') return t('tasksPage.scheduleRrule')
  return `${getScheduleKindLabel(draft.kind, t)} ${formatTime(draft.dailyHour, draft.dailyMinute)}`
}

function getScheduleKindLabel(kind: ScheduleFormDraft['kind'], t: (key: any) => string): string {
  switch (kind) {
    case 'once':
      return t('tasksPage.scheduleOnce')
    case 'weekday':
      return t('tasksPage.scheduleWeekday')
    case 'weekly':
      return t('tasksPage.scheduleWeekly')
    case 'monthly':
      return t('tasksPage.scheduleMonthly')
    case 'daily':
    default:
      return t('tasksPage.scheduleDaily')
  }
}

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function getPathBasename(path: string): string {
  const normalized = path.trim().replace(/[/\\]+$/u, '')
  if (isBlank(normalized)) return ''
  return last(normalized.split(/[/\\]/u)) ?? normalized
}
