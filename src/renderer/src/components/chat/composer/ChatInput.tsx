import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StyleUtils } from '@utils/style/style.utils'

import { Text } from '@velaros/ui-foundation/display/Text'
import { Textarea } from '@velaros/ui-foundation/forms/Textarea'
import { Inline } from '@velaros/ui-foundation/layout/Inline'
import { Stack } from '@velaros/ui-foundation/layout/Stack'
import { ImagePreviewDialog } from '@velaros/ui-foundation/overlays/ImagePreviewDialog'

import type {
  AgentExperienceMode,
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@shared/types'
import { buildChatInputComposerAddMenuProps } from '@hooks/chat/composer/buildChatInputComposerAddMenuProps'
import { resolveComposerRunProfileDefaults } from '@hooks/chat/composer/runProfileComposerDefaults'
import { useChatInputVoiceRecognition } from '@hooks/chat/composer/useChatInputVoiceRecognition'
import { useChatMicrophoneSettingsAction } from '@hooks/chat/composer/useChatMicrophoneSettingsAction'
import { useComposerAddMenuState } from '@hooks/chat/composer/useComposerAddMenuState'
import { useComposerOrchestratorMode } from '@hooks/chat/composer/useComposerOrchestratorMode'
import { useComposerPromptFeatures } from '@hooks/chat/composer/useComposerPromptFeatures'
import { useComposerSkillSelection } from '@hooks/chat/composer/useComposerSkillSelection'
import { useLatest, useTimerScope } from '@hooks/generic'
import { useAutoFocus } from '@hooks/ui/useAutoFocus'
import { useAutoResize } from '@hooks/ui/useAutoResize'
import { useImagePreviewDialogMessages } from '@hooks/ui/useImagePreviewDialogMessages'
import { useObjectUrls } from '@hooks/ui/useObjectUrl'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  ChatComposerInputMaxChars,
  ChatComposerInputWarningChars,
  type ChatComposerLimitViolation,
  clampChatComposerInput,
  formatChatComposerLimitViolation,
} from '@utils/chat/chatComposerLimits'

import { focusComposerTextareaNextFrame } from './chatInputComposerFocus.utils'
import {
  resolveChatInputInteractionState,
  resolveChatInputStopState,
} from './chatInputInteractionState.pure'
import { ChatInputQueuePanel } from './ChatInputQueuePanel'
import type {
  ChatInputManualTestPromptOption,
  ChatInputQueuedDraft,
  ChatInputSelectionRange,
  ChatInputSendDraft,
  ChatInputSkillOption,
} from './chatInputTypes'
import { formatChatInputFileSize, hasDraggedFiles } from './chatInputUtils'
import { ComposerActiveChipsBar } from './ComposerActiveChipsBar'
import { ComposerDropOverlay } from './ComposerDropOverlay'
import { ComposerFilePreview } from './ComposerFilePreview'
import { ComposerToolbarLeading } from './ComposerToolbarLeading'
import { ComposerToolbarRight } from './ComposerToolbarRight'
import {
  type ChatInputVoiceInsertBridge,
  useChatInputDraftActions,
} from './useChatInputDraftActions'
import { useChatInputFileAttachments } from './useChatInputFileAttachments'
import { useChatInputInsertDraftBridge } from './useChatInputInsertDraftBridge'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ChatInputFieldControl {
  value: string
  selection?: LooseOptional<ChatInputSelectionRange>
  placeholder?: string
  disabled?: boolean
  onValueChange: (value: string) => void
  onSelectionChange?: (selection: ChatInputSelectionRange) => void
  onSend: (draft?: ChatInputSendDraft) => void | Promise<void>
}

export interface ChatInputAttachmentsControl {
  files: File[]
  onFilesChange?: (files: File[]) => void
}

export interface ChatInputQueueControl {
  queuedDrafts?: ChatInputQueuedDraft[]
  isQueueDraining?: boolean
  onQueuedDraftMove?: (id: string, direction: 'up' | 'down') => void
  onQueuedDraftRemove?: (id: string) => void
  onQueuedDraftUpdate?: (id: string, value: string) => void
  onQueuedDraftGuide?: (id: string) => void | Promise<void>
  onQueuedDraftReturnToInput?: (id: string) => void
  onQueuedDraftRunNow?: (id: string) => void | Promise<void>
}

export interface ChatInputOrchestratorControl {
  orchestratorMode?: CodingOrchestratorMode
  canUseOrchestrator?: boolean
  onOrchestratorModeChange?: (mode: CodingOrchestratorMode) => void
}

export interface ChatInputExecutionControl {
  agentExperienceMode?: AgentExperienceMode
  teamModeAvailable?: boolean
  teamModeUnavailableReason?: string
  thinkingDepth?: ThinkingDepth
  thinkingDepthOptions?: Array<{ value: ThinkingDepth; label: string }>
  autoMemoryEnabled?: boolean
  permissionApprovalMode?: SessionPermissionApprovalMode
  onAgentExperienceModeChange?: (mode: AgentExperienceMode) => void
  onPermissionApprovalModeChange?: (mode: SessionPermissionApprovalMode) => void
  onThinkingDepthChange?: (strategy: ThinkingDepth) => void
  onAutoMemoryEnabledChange?: (enabled: boolean) => void
}

export interface ChatInputFeaturesControl {
  browserControlMode?: BrowserControlMode
  browserElementSelections?: BrowserElementSelection[]
  lockedPromptFeatures?: ChatPromptFeatureId[]
  promptFeatures?: ChatPromptFeatureId[]
  onRemoveBrowserElementSelection?: (id: string) => void
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
  onBrowserControlModeChange?: (mode: BrowserControlMode) => void
  availableSkills?: ChatInputSkillOption[]
  selectedSkillIds?: string[]
  onSelectedSkillIdsChange?: (skillIds: string[]) => void
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  quickPrompts?: ChatInputManualTestPromptOption[]
}

export interface ChatInputToolSurfaceControl {
  toolSurfaceProfile: ToolSurfaceProfileId
  onToolSurfaceProfileChange: (profile: ToolSurfaceProfileId) => void
}

export interface ChatInputRunProfileControl {
  runProfile: RunProfileSelectionId
  onRunProfileChange: (profile: RunProfileSelectionId) => void
}

export interface ChatInputChromeControl {
  leftActions?: React.ReactNode
  rightActions?: React.ReactNode
  submitSlot?: React.ReactNode
  bottomSlot?: React.ReactNode
  hideSubmit?: boolean
}

export interface ChatInputStreamingControl {
  isStreaming?: boolean
  onStop?: () => void | Promise<void>
}

export interface ChatInputControl {
  input: ChatInputFieldControl
  attachments: ChatInputAttachmentsControl
  queue?: ChatInputQueueControl
  execution?: ChatInputExecutionControl
  orchestrator?: ChatInputOrchestratorControl
  toolSurface?: ChatInputToolSurfaceControl
  runProfile?: ChatInputRunProfileControl
  features?: ChatInputFeaturesControl
  chrome?: ChatInputChromeControl
  streaming?: ChatInputStreamingControl
}

interface ChatInputProps {
  control: ChatInputControl
  density?: 'default' | 'compact'
}

export type {
  ChatInputManualTestPromptOption,
  ChatInputQueuedDraft,
  ChatInputSendDraft,
  ChatInputSkillOption,
} from './chatInputTypes'

const cx = StyleUtils.bindCx(styles)

function clampChatInputSelection(
  selection: ChatInputSelectionRange,
  valueLength: number
): ChatInputSelectionRange {
  const start = Math.min(Math.max(selection.start, 0), valueLength)
  const end = Math.min(Math.max(selection.end, 0), valueLength)

  return { start, end }
}

function readTextareaSelection(
  textarea: HTMLTextAreaElement,
  valueLength: number
): ChatInputSelectionRange {
  return clampChatInputSelection(
    {
      start: textarea.selectionStart ?? valueLength,
      end: textarea.selectionEnd ?? valueLength,
    },
    valueLength
  )
}

// ── 主组件 ──────────────────────────────────────────────────────────────────
export function ChatInput({
  control,
  density = 'default',
}: ChatInputProps): React.ReactElement {
  const {
    t,
    locale,
    messageLatest: globalMessageLatest,
    tLatest,
  } = useStableGlobalMessageTranslate()
  const { openMicrophoneSettings } = useChatMicrophoneSettingsAction()
  const {
    value,
    selection,
    placeholder = t('chat.placeholder'),
    disabled = false,
    onValueChange,
    onSelectionChange,
    onSend,
  } = control.input
  const { files, onFilesChange } = control.attachments
  const {
    queuedDrafts = [],
    isQueueDraining = false,
    onQueuedDraftMove,
    onQueuedDraftRemove,
    onQueuedDraftUpdate,
    onQueuedDraftGuide,
    onQueuedDraftReturnToInput,
    onQueuedDraftRunNow,
  } = control.queue ?? {}
  const {
    orchestratorMode = 'off',
    canUseOrchestrator = false,
    onOrchestratorModeChange,
  } = control.orchestrator ?? {}
  const {
    agentExperienceMode = 'solo',
    teamModeAvailable = false,
    thinkingDepth = 'balanced',
    thinkingDepthOptions = [],
    autoMemoryEnabled = true,
    permissionApprovalMode = 'low-risk',
    onAgentExperienceModeChange,
    onPermissionApprovalModeChange,
    onThinkingDepthChange,
    onAutoMemoryEnabledChange,
  } = control.execution ?? {}
  const {
    toolSurfaceProfile = 'guided',
    onToolSurfaceProfileChange,
  } = control.toolSurface ?? {}
  const {
    runProfile = 'auto',
    onRunProfileChange,
  } = control.runProfile ?? {}
  const effectiveTeamModeAvailable = false
  const effectiveTeamModeUnavailableReason = t('chat.composerSubAgentViaDispatch')
  const effectiveCanUseOrchestrator = canUseOrchestrator
  // 按「数据 vs 回调」拆成两组取用：features 域字段较多，混取会把状态与动作摊平成一大坨局部变量。
  const {
    browserControlMode = 'code-first',
    browserElementSelections = [],
    lockedPromptFeatures = [],
    promptFeatures = [],
    availableSkills = [],
    selectedSkillIds = [],
    manualTestPrompts = [],
    quickPrompts = [],
  } = control.features ?? {}
  const {
    onBrowserControlModeChange,
    onRemoveBrowserElementSelection,
    onPromptFeaturesChange,
    onSelectedSkillIdsChange,
  } = control.features ?? {}
  const {
    leftActions,
    rightActions,
    submitSlot,
    bottomSlot,
    hideSubmit = false,
  } = control.chrome ?? {}
  const { isStreaming = false, onStop } = control.streaming ?? {}

  const isComposing = useRef(false)
  const dragDepthRef = useRef(0)
  const valueRef = useRef(value)
  const filesRef = useRef(files)
  const onValueChangeLatest = useLatest(onValueChange)
  const timers = useTimerScope('ChatInput')
  const isCompact = density === 'compact'
  const textareaRef = useAutoResize(value, { maxHeight: optionalWhenLazy(isCompact, () => 104) })
  useAutoFocus(textareaRef)
  const composerRootRef = useRef<HTMLDivElement>(null)
  const [isDragActive, setIsDragActive] = useState(false)
  const [draftLimitError, setDraftLimitError] = useState<Nullable<string>>(null)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<Nullable<number>>(null)
  const [isStopPending, setIsStopPending] = useState(false)
  const imagePreviewMessages = useImagePreviewDialogMessages()
  const {
    composerMenuOpen,
    composerSubmenuId,
    composerOfficeDetailOpen,
    setComposerOfficeDetailOpen,
    setComposerMenuOpenState,
    closeComposerSubmenus,
    handleComposerActiveSubmenuChange,
  } = useComposerAddMenuState()

  const voiceInsertBridgeRef = useRef<ChatInputVoiceInsertBridge>(null)

  function showDraftLimitError(description: string): void {
    setDraftLimitError(description)
    globalMessageLatest.current.warning({
      title: tLatest.current('chat.composerLimitTitle'),
      description,
    })
  }

  function showInputLimitError(): void {
    showDraftLimitError(
      tLatest.current('chat.composerInputLimitReached', {
        max: ChatComposerInputMaxChars,
      })
    )
  }

  function showAttachmentLimitError(violation: ChatComposerLimitViolation): void {
    showDraftLimitError(formatChatComposerLimitViolation(violation, tLatest.current))
  }

  function updateSelectionFromTextarea(
    textarea: HTMLTextAreaElement,
    nextValueLength: number
  ): void {
    const nextSelection = readTextareaSelection(textarea, nextValueLength)

    if (selection?.start === nextSelection.start && selection.end === nextSelection.end) {
      return
    }

    onSelectionChange?.(nextSelection)
  }

  function applyTextareaValue(nextValue: string, textarea?: HTMLTextAreaElement): void {
    const limitedValue = clampChatComposerInput(nextValue)

    if (limitedValue.truncated) {
      showInputLimitError()
    } else if (draftLimitError) {
      setDraftLimitError(null)
    }

    valueRef.current = limitedValue.value
    if (!isVoiceListening) {
      voiceBaseValueRef.current = limitedValue.value
    }
    onValueChange(limitedValue.value)

    if (textarea) {
      updateSelectionFromTextarea(textarea, limitedValue.value.length)
    }
  }

  const {
    requestSend,
    enqueueVoiceSendDraft,
    isSubmitting,
    handleKeyDown,
    handleSelectManualTestPrompt,
    insertTextAtCursor,
    canSend,
    sendButtonTitle,
  } = useChatInputDraftActions({
    value,
    valueRef,
    onValueChange,
    onSelectionChange,
    files,
    filesRef,
    textareaRef,
    disabled,
    hideSubmit,
    isStreaming,
    onSend,
    isComposing,
    voiceInsertBridgeRef,
    setComposerMenuOpenState,
    onInputLimitExceeded: showInputLimitError,
    t,
    timers,
  })
  const interactionState = resolveChatInputInteractionState({
    disabled,
    fileCount: files.length,
    hideSubmit,
    isStreaming,
    isSubmitting,
    value,
  })
  const composerDisabled = interactionState.composerDisabled

  const {
    fileInputRef,
    canAcceptFiles,
    appendFiles,
    handleFileSelect,
    handleRemoveFile,
    handleSelectFiles,
  } = useChatInputFileAttachments({
    files,
    onFilesChange,
    filesRef,
    disabled: composerDisabled,
    closeComposerMenu: () => setComposerMenuOpenState(false),
    onAttachmentLimitViolation: showAttachmentLimitError,
  })

  const {
    selectedPromptFeatures,
    activePluginOptions,
    hasOfficeFeatureSelected,
    updatePromptFeature,
    updatePromptFeatureGroup,
  } = useComposerPromptFeatures({
    lockedPromptFeatures,
    promptFeatures,
    onPromptFeaturesChange,
  })
  const selectedSkillIdSet = useMemo(() => new Set(selectedSkillIds), [selectedSkillIds])
  const activeSkillOptions = useMemo(
    () => availableSkills.filter((skill) => selectedSkillIdSet.has(skill.id)),
    [availableSkills, selectedSkillIdSet]
  )
  const { updateSelectedSkill } = useComposerSkillSelection({
    availableSkills,
    selectedSkillIds,
    onSelectedSkillIdsChange,
  })
  const { isOrchestratorModeActive, updateOrchestratorMode, hasOrchestratorControl } =
    useComposerOrchestratorMode({
      orchestratorMode,
      canUseOrchestrator: effectiveCanUseOrchestrator,
      onOrchestratorModeChange,
    })

  const {
    voiceBaseValueRef,
    isVoiceListening,
    voiceInputError,
    speechRecognitionConstructor,
    handleToggleVoiceInput,
  } = useChatInputVoiceRecognition({
    locale,
    textareaRef,
    valueRef,
    composerValue: value,
    onValueChangeLatest,
    enqueueVoiceSendDraft,
    disabled: composerDisabled,
    isStreaming,
    hideSubmit,
    t,
    tLatest,
    globalMessageLatest,
    openMicrophoneSettings,
  })

  voiceInsertBridgeRef.current = {
    voiceBaseValueRef,
    isVoiceListening: () => isVoiceListening,
  }

  useChatInputInsertDraftBridge(textareaRef, valueRef, onValueChangeLatest, timers)

  function handleTogglePluginFeature(feature: ChatPromptFeatureId): void {
    updatePromptFeature(feature, !selectedPromptFeatures.has(feature))
    setComposerMenuOpenState(false)
    focusComposerTextareaNextFrame(textareaRef, timers)
  }

  const canShowComposerMenu =
    !!onFilesChange ||
    !!onPromptFeaturesChange ||
    hasOrchestratorControl ||
    !!onAgentExperienceModeChange ||
    !!onPermissionApprovalModeChange ||
    !!onThinkingDepthChange ||
    !!onAutoMemoryEnabledChange ||
    !!onBrowserControlModeChange ||
    (!!onSelectedSkillIdsChange && !!availableSkills.length) ||
    !!manualTestPrompts.length ||
    !!quickPrompts.length
  const showVoiceInput = !hideSubmit
  const voiceInputSupported = !!speechRecognitionConstructor
  const voiceInputDisabled = composerDisabled || isStreaming
  const voiceInputLabel = isVoiceListening
    ? t('chat.voiceInputStop')
    : voiceInputSupported
      ? t('chat.voiceInputStart')
      : t('chat.voiceInputUnsupported')
  const voiceInputTitle = voiceInputError ?? voiceInputLabel
  const imageSourceFiles = useMemo(
    () => files.filter((file) => file.type.startsWith('image/')),
    [files]
  )
  const imagePreviewUrls = useObjectUrls(imageSourceFiles)
  const inputLimitHelp =
    value.length >= ChatComposerInputWarningChars
      ? t('chat.composerInputLimitCounter', {
          count: value.length,
          max: ChatComposerInputMaxChars,
        })
      : null
  const visibleLimitMessage = draftLimitError ?? inputLimitHelp
  const stopState = resolveChatInputStopState({
    hideSubmit,
    isStreaming,
    isStopPending,
    onStopAvailable: !!onStop,
  })

  function handleStopRequest(): void {
    if (!onStop || stopState.stopButtonDisabled) {
      return
    }

    setIsStopPending(true)
    timers.after(1200, () => setIsStopPending(false), {
      label: 'chatInput.stopPendingFallback',
    })

    try {
      const result = onStop()
      if (result) {
        void Promise.resolve(result).catch(() => {
          setIsStopPending(false)
        })
      }
    } catch (error) {
      setIsStopPending(false)
      throw error
    }
  }

  useEffect(() => {
    valueRef.current = value
  }, [value])

  useLayoutEffect(() => {
    if (!selection) {
      return
    }

    const textarea = textareaRef.current
    if (!textarea) {
      return
    }

    const nextSelection = clampChatInputSelection(selection, value.length)
    if (
      textarea.selectionStart === nextSelection.start &&
      textarea.selectionEnd === nextSelection.end
    ) {
      return
    }

    textarea.setSelectionRange(nextSelection.start, nextSelection.end)
  }, [selection, textareaRef, value.length])

  useEffect(() => {
    if (!isPresent(previewOpenIndex)) {
      return
    }

    if (previewOpenIndex >= imageSourceFiles.length) {
      setPreviewOpenIndex(imageSourceFiles.length ? imageSourceFiles.length - 1 : null)
    }
  }, [imageSourceFiles.length, previewOpenIndex])

  useEffect(() => {
    if (!isStreaming && isStopPending) {
      setIsStopPending(false)
    }
  }, [isStopPending, isStreaming])

  const previewItems = imageSourceFiles.flatMap((file, index) => {
    const src = imagePreviewUrls[index]

    if (!src) {
      return []
    }

    return [
      {
        id: `${file.name}-${file.size}-${file.lastModified}`,
        src,
        alt: file.name,
        title: file.name,
        description: formatChatInputFileSize(file.size),
      },
    ]
  })

  const composerAddMenuChromeInput = {
    disabled: composerDisabled,
    t,
  }
  const composerAddMenuNavigationInput = {
    menuOpen: composerMenuOpen,
    onMenuOpenChange: setComposerMenuOpenState,
    activeSubmenuId: composerSubmenuId,
    onActiveSubmenuChangeFromCascading: handleComposerActiveSubmenuChange,
    onCloseSubmenus: closeComposerSubmenus,
  }
  const composerAddMenuAttachmentInput = {
    onSelectFilesClick: handleSelectFiles,
    canAttachFiles: !!onFilesChange,
  }
  const composerAddMenuExecutionInput = {
    hasExecutionModeControl: !!onAgentExperienceModeChange,
    hasThinkingDepthControl: !!onThinkingDepthChange,
    hasAutoMemoryControl: !!onAutoMemoryEnabledChange,
    hasPermissionControl: !!onPermissionApprovalModeChange,
    agentExperienceMode,
    teamModeAvailable: effectiveTeamModeAvailable,
    teamModeUnavailableReason: effectiveTeamModeUnavailableReason,
    thinkingDepth,
    thinkingDepthOptions,
    autoMemoryEnabled,
    permissionApprovalMode,
    updateAgentExperienceMode: (mode: AgentExperienceMode) => {
      onAgentExperienceModeChange?.(mode)
    },
    updateThinkingDepth: (strategy: ThinkingDepth) => {
      onThinkingDepthChange?.(strategy)
    },
    updateAutoMemoryEnabled: (enabled: boolean) => {
      onAutoMemoryEnabledChange?.(enabled)
    },
    updatePermissionApprovalMode: (mode: SessionPermissionApprovalMode) => {
      onPermissionApprovalModeChange?.(mode)
    },
  }
  const composerAddMenuToolSurfaceInput = {
    canChooseToolSurface: !!onToolSurfaceProfileChange,
    toolSurfaceProfile,
    updateToolSurfaceProfile: (profile: ToolSurfaceProfileId) => {
      onToolSurfaceProfileChange?.(profile)
    },
  }
  const composerAddMenuRunProfileInput = {
    canChooseRunProfile: !!onRunProfileChange,
    runProfile,
    updateRunProfile: (profile: RunProfileSelectionId) => {
      onRunProfileChange?.(profile)
      const runProfileDefaults = resolveComposerRunProfileDefaults({
        profile,
        teamModeAvailable,
        canUseOrchestrator,
      })
      if (!runProfileDefaults) {
        return
      }

      onThinkingDepthChange?.(runProfileDefaults.thinkingDepth)
      onToolSurfaceProfileChange?.(runProfileDefaults.toolSurfaceProfile)
      onAgentExperienceModeChange?.(runProfileDefaults.agentExperienceMode)
      onOrchestratorModeChange?.(runProfileDefaults.orchestratorMode)
    },
  }
  const composerAddMenuOrchestratorInput = {
    hasOrchestratorControl,
    canUseOrchestrator: effectiveCanUseOrchestrator,
    isOrchestratorModeActive,
    updateOrchestratorMode,
  }
  const composerAddMenuFeatureInput = {
    composerOfficeDetailOpen,
    setComposerOfficeDetailOpen,
    canTogglePromptFeatures: !!onPromptFeaturesChange,
    canToggleSkills: !!onSelectedSkillIdsChange && !availableSkills.isEmpty,
    manualTestPrompts,
    quickPrompts,
    browserControlMode,
    selectedPromptFeatures,
    hasOfficeFeatureSelected,
    availableSkills,
    selectedSkillIdSet,
    updatePromptFeature,
    updatePromptFeatureGroup,
    updateBrowserControlMode: (mode: BrowserControlMode) => {
      onBrowserControlModeChange?.(mode)
    },
    updateSelectedSkill,
    handleTogglePluginFeature,
    handleSelectManualTestPrompt,
    handleSelectQuickPrompt: handleSelectManualTestPrompt,
  }
  const composerAddMenuProps = buildChatInputComposerAddMenuProps(canShowComposerMenu, {
    ...composerAddMenuChromeInput,
    ...composerAddMenuNavigationInput,
    ...composerAddMenuAttachmentInput,
    ...composerAddMenuExecutionInput,
    ...composerAddMenuToolSurfaceInput,
    ...composerAddMenuRunProfileInput,
    ...composerAddMenuOrchestratorInput,
    ...composerAddMenuFeatureInput,
  })

  return (
    <Stack
      ref={composerRootRef}
      className={cx('root', isDragActive && 'dragActive', isCompact && 'rootCompact')}
      gap="none"
      onDragEnter={(event) => {
        if (!canAcceptFiles || !hasDraggedFiles(event.dataTransfer)) {
          return
        }

        event.preventDefault()
        dragDepthRef.current += 1
        setIsDragActive(true)
      }}
      onDragOver={(event) => {
        if (!canAcceptFiles || !hasDraggedFiles(event.dataTransfer)) {
          return
        }

        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!hasDraggedFiles(event.dataTransfer)) {
          return
        }

        event.preventDefault()
        dragDepthRef.current = Math.max(dragDepthRef.current - 1, 0)

        if (dragDepthRef.current === 0) {
          setIsDragActive(false)
        }
      }}
      onDrop={(event) => {
        if (!canAcceptFiles || !hasDraggedFiles(event.dataTransfer)) {
          return
        }

        event.preventDefault()
        dragDepthRef.current = 0
        setIsDragActive(false)
        appendFiles(Array.from(event.dataTransfer.files))
      }}
    >
      <ComposerDropOverlay
        active={isDragActive}
        title={t('chat.dropFilesHere')}
        hint={t('chat.dropFilesHint')}
      />

      <ChatInputQueuePanel
        queuedDrafts={queuedDrafts}
        isQueueDraining={isQueueDraining}
        isStreaming={isStreaming}
        onQueuedDraftMove={onQueuedDraftMove}
        onQueuedDraftRemove={onQueuedDraftRemove}
        onQueuedDraftUpdate={onQueuedDraftUpdate}
        onQueuedDraftGuide={onQueuedDraftGuide}
        onQueuedDraftReturnToInput={onQueuedDraftReturnToInput}
        onQueuedDraftRunNow={onQueuedDraftRunNow}
      />

      <ComposerFilePreview
        files={files}
        disabled={composerDisabled}
        imageOpenPreviewLabel={t('chat.openImagePreview')}
        removeFileLabel={t('chat.removeFile')}
        onPreviewImageSubsetIndex={setPreviewOpenIndex}
        onRemoveFileAtFilesIndex={handleRemoveFile}
      />

      {/* textarea */}
      <div className={styles.textareaWrapper}>
        <ComposerActiveChipsBar
          t={t}
          disabled={composerDisabled}
          canTogglePlanFeature={!!onPromptFeaturesChange}
          planModeActive={selectedPromptFeatures.has('plan')}
          onClearPlanMode={() => updatePromptFeature('plan', false)}
          hasExecutionModeControl={!!onAgentExperienceModeChange}
          agentExperienceMode={agentExperienceMode}
          onClearTeamMode={() => onAgentExperienceModeChange?.('solo')}
          isOrchestratorModeActive={isOrchestratorModeActive}
          showThinkingDepthChip={!!onThinkingDepthChange}
          thinkingDepth={thinkingDepth}
          thinkingDepthOptions={thinkingDepthOptions}
          showAutoMemoryChip={!!onAutoMemoryEnabledChange}
          autoMemoryEnabled={autoMemoryEnabled}
          onEnableAutoMemory={() => onAutoMemoryEnabledChange?.(true)}
          hasPermissionControl={!!onPermissionApprovalModeChange}
          permissionApprovalMode={permissionApprovalMode}
          onResetPermissionToLowRisk={() => onPermissionApprovalModeChange?.('low-risk')}
          toolSurfaceProfile={toolSurfaceProfile}
          onClearToolSurface={() => onToolSurfaceProfileChange?.('guided')}
          runProfile={runProfile}
          onClearRunProfile={() => onRunProfileChange?.('auto')}
          browserControlMode={browserControlMode}
          onResetBrowserControlMode={() => onBrowserControlModeChange?.('code-first')}
          browserElementSelections={browserElementSelections}
          onRemoveBrowserElementSelection={onRemoveBrowserElementSelection}
          activePluginOptions={activePluginOptions}
          activeSkillOptions={activeSkillOptions}
          lockedPromptFeatures={lockedPromptFeatures}
          updateOrchestratorMode={updateOrchestratorMode}
          updatePromptFeatureGroup={updatePromptFeatureGroup}
          updateSelectedSkill={updateSelectedSkill}
        />
        <Textarea
          ref={textareaRef}
          variant="bare"
          value={value}
          maxLength={ChatComposerInputMaxChars}
          onChange={(event) => {
            applyTextareaValue(event.target.value, event.currentTarget)
          }}
          onSelect={(event) => {
            updateSelectionFromTextarea(event.currentTarget, value.length)
          }}
          onPaste={(event) => {
            const pastedText = event.clipboardData.getData('text/plain')
            const selectionStart = event.currentTarget.selectionStart ?? value.length
            const selectionEnd = event.currentTarget.selectionEnd ?? value.length
            const wouldExceedInputLimit =
              !!pastedText &&
              `${value.slice(0, selectionStart)}${pastedText}${value.slice(selectionEnd)}`.length >
                ChatComposerInputMaxChars

            if (wouldExceedInputLimit) {
              event.preventDefault()
              insertTextAtCursor(pastedText)
              return
            }

            if (!canAcceptFiles) {
              return
            }

            const pastedFiles = Array.from(event.clipboardData.items)
              .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
              .filter((file): file is File => isPresent(file))

            if (pastedFiles.isEmpty) {
              return
            }

            event.preventDefault()
            appendFiles(pastedFiles)
            if (pastedText) {
              insertTextAtCursor(pastedText)
            }
          }}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            isComposing.current = true
          }}
          onCompositionEnd={() => {
            isComposing.current = false
          }}
          placeholder={placeholder}
          disabled={composerDisabled}
          rows={isCompact ? 1 : 2}
          className={styles.textarea}
        />
        {visibleLimitMessage ? (
          <Text
            className={cx('limitMessage', !!draftLimitError && 'limitMessageError')}
            role={optionalWhenLazy(draftLimitError, () => 'alert')}
          >
            {visibleLimitMessage}
          </Text>
        ) : null}
      </div>

      <Inline className={styles.toolbar} justify="between">
        <ComposerToolbarLeading
          disabled={composerDisabled}
          fileInputRef={fileInputRef}
          onHiddenFileInputChange={(event) => {
            handleFileSelect(event.target.files)
            event.target.value = ''
          }}
          showHiddenFileInput={!!onFilesChange}
          canShowComposerMenu={canShowComposerMenu}
          addMenuProps={composerAddMenuProps}
          attachFileLabel={t('chat.attachFile')}
          onFallbackAttachClick={handleSelectFiles}
          leftActions={leftActions}
          bottomSlot={bottomSlot}
        />

        <ComposerToolbarRight
          chrome={{ rightActions }}
          submitSlot={submitSlot}
          voice={{
            showVoiceInput,
            voiceInputLabel,
            voiceInputTitle,
            voiceInputDisabled,
            isVoiceListening,
            voiceInputSupported,
            voiceButtonClassName: cx('voiceButton', isVoiceListening && 'listening'),
            onToggleVoiceInput: handleToggleVoiceInput,
          }}
          send={{
            showSendButton: !hideSubmit && !isStreaming,
            sendButtonTitle,
            canSend,
            isSubmitting,
            sendButtonClassName: cx(
              'sendButton',
              interactionState.sendButtonTone
            ),
            onSendClick: () => {
              void requestSend()
            },
          }}
          stop={{
            showStopButton: stopState.showStopButton,
            stopButtonLabel: t('chat.stopStreaming'),
            stopButtonDisabled: stopState.stopButtonDisabled,
            stopButtonPending: stopState.stopButtonPending,
            onStop: handleStopRequest,
          }}
        />
      </Inline>

      <ImagePreviewDialog
        items={previewItems}
        openIndex={previewOpenIndex}
        onOpenIndexChange={setPreviewOpenIndex}
        messages={imagePreviewMessages}
      />
    </Stack>
  )
}
