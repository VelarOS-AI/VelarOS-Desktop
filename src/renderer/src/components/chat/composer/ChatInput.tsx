import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { Inline } from '@velaros/ui/primitives/layout/Inline'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { ImagePreviewDialog } from '@velaros/ui/primitives/overlays/ImagePreviewDialog'

import type {
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
} from '@velaros/core/types'
import { DefaultSessionWebSearchEnabled } from '@velaros/core/constants/config'
import { buildChatInputComposerAddMenuProps } from '@hooks/chat/composer/buildChatInputComposerAddMenuProps'
import {
  resolveCanUseExperimentalFeatures,
  resolveComposerRunProfileDefaults,
} from '@hooks/chat/composer/runProfileComposerDefaults'
import {
  type ChatInputVoiceInsertBridge,
  useChatInputDraftActions,
} from '@hooks/chat/composer/useChatInputDraftActions'
import { useChatInputFileAttachments } from '@hooks/chat/composer/useChatInputFileAttachments'
import { useChatInputInsertDraftBridge } from '@hooks/chat/composer/useChatInputInsertDraftBridge'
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
import { StyleUtils } from '@utils/style/style.utils'

import { focusComposerTextareaNextFrame } from './chatInputComposerFocus.utils'
import {
  resolveChatInputInteractionState,
  resolveChatInputPrimaryActionState,
  resolveChatInputPrimaryActionStopHandler,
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
  canUseExperimentalFeatures?: boolean
  canUseOrchestrator?: boolean
  onOrchestratorModeChange?: (mode: CodingOrchestratorMode) => void
}

export interface ChatInputExecutionControl {
  autoMemoryEnabled?: boolean
  goalMode?: boolean
  pureChatMode?: boolean
  webSearchEnabled?: boolean
  workspaceSandboxEnabled?: boolean
  permissionApprovalMode?: SessionPermissionApprovalMode
  onPermissionApprovalModeChange?: (mode: SessionPermissionApprovalMode) => void
  onAutoMemoryEnabledChange?: (enabled: boolean) => void
  onGoalModeChange?: (enabled: boolean) => void
  onPureChatModeChange?: (enabled: boolean) => void
  onWebSearchEnabledChange?: (enabled: boolean) => void
  onWorkspaceSandboxEnabledChange?: (enabled: boolean) => void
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
  canStop?: boolean
  onStop?: () => void | Promise<void>
}

export interface ChatInputControl {
  input: ChatInputFieldControl
  attachments: ChatInputAttachmentsControl
  queue?: ChatInputQueueControl
  execution?: ChatInputExecutionControl
  orchestrator?: ChatInputOrchestratorControl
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
const EmptyQueuedDrafts: ChatInputQueuedDraft[] = []
const EmptyBrowserElementSelections: BrowserElementSelection[] = []
const EmptyPromptFeatures: ChatPromptFeatureId[] = []
const EmptyAvailableSkills: ChatInputSkillOption[] = []
const EmptySelectedSkillIds: string[] = []
const EmptyManualTestPrompts: ChatInputManualTestPromptOption[] = []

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
    queuedDrafts = EmptyQueuedDrafts,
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
    canUseExperimentalFeatures = false,
    canUseOrchestrator = false,
    onOrchestratorModeChange,
  } = control.orchestrator ?? {}
  const {
    autoMemoryEnabled = true,
    goalMode = false,
    pureChatMode = false,
    webSearchEnabled = DefaultSessionWebSearchEnabled,
    workspaceSandboxEnabled = false,
    permissionApprovalMode = 'low-risk',
    onPermissionApprovalModeChange,
    onAutoMemoryEnabledChange,
    onGoalModeChange,
    onPureChatModeChange,
    onWebSearchEnabledChange,
    onWorkspaceSandboxEnabledChange,
  } = control.execution ?? {}
  const {
    runProfile = 'auto',
    onRunProfileChange,
  } = control.runProfile ?? {}
  const effectiveCanUseExperimentalFeatures = canUseExperimentalFeatures
  const effectiveCanUseOrchestrator = canUseOrchestrator
  // 按「数据 vs 回调」拆成两组取用：features 域字段较多，混取会把状态与动作摊平成一大坨局部变量。
  const {
    browserControlMode = 'code-first',
    browserElementSelections = EmptyBrowserElementSelections,
    lockedPromptFeatures = EmptyPromptFeatures,
    promptFeatures = EmptyPromptFeatures,
    availableSkills = EmptyAvailableSkills,
    selectedSkillIds = EmptySelectedSkillIds,
    manualTestPrompts = EmptyManualTestPrompts,
    quickPrompts = EmptyManualTestPrompts,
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
  const { isStreaming = false, canStop = false, onStop } = control.streaming ?? {}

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

    if (selection?.start === nextSelection.start && selection.end === nextSelection.end) return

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
  const handleHiddenFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      handleFileSelect(event.target.files)
      event.target.value = ''
    },
    [handleFileSelect]
  )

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
  const activeSkillOptions = useMemo(() => {
    const nextActiveSkillOptions: ChatInputSkillOption[] = []

    for (const skill of availableSkills) {
      if (selectedSkillIdSet.has(skill.id)) nextActiveSkillOptions.push(skill)
    }

    return nextActiveSkillOptions
  }, [availableSkills, selectedSkillIdSet])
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

  const handleClearPlanMode = useCallback((): void => {
    updatePromptFeature('plan', false)
  }, [updatePromptFeature])
  const handleClearWorkspaceSandbox = useCallback((): void => {
    onWorkspaceSandboxEnabledChange?.(false)
  }, [onWorkspaceSandboxEnabledChange])
  const handleClearGoalMode = useCallback((): void => {
    onGoalModeChange?.(false)
  }, [onGoalModeChange])
  const handleTogglePureChatMode = useCallback((): void => {
    onPureChatModeChange?.(!pureChatMode)
  }, [onPureChatModeChange, pureChatMode])
  const handleEnableAutoMemory = useCallback((): void => {
    onAutoMemoryEnabledChange?.(true)
  }, [onAutoMemoryEnabledChange])
  const handleClearWebSearch = useCallback((): void => {
    onWebSearchEnabledChange?.(false)
  }, [onWebSearchEnabledChange])
  const handleResetPermissionToLowRisk = useCallback((): void => {
    onPermissionApprovalModeChange?.('low-risk')
  }, [onPermissionApprovalModeChange])
  const handleClearRunProfile = useCallback((): void => {
    onRunProfileChange?.('auto')
  }, [onRunProfileChange])
  const handleResetBrowserControlMode = useCallback((): void => {
    onBrowserControlModeChange?.('code-first')
  }, [onBrowserControlModeChange])

  function handleTogglePluginFeature(feature: ChatPromptFeatureId): void {
    updatePromptFeature(feature, !selectedPromptFeatures.has(feature))
    setComposerMenuOpenState(false)
    focusComposerTextareaNextFrame(textareaRef, timers)
  }

  const canShowComposerMenu =
    !!onFilesChange ||
    !!onPromptFeaturesChange ||
    hasOrchestratorControl ||
    !!onPermissionApprovalModeChange ||
    !!onAutoMemoryEnabledChange ||
    !!onGoalModeChange ||
    !!onRunProfileChange ||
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
  const imageSourceFiles = useMemo(() => {
    const nextImageSourceFiles: File[] = []

    for (const file of files) {
      if (file.type.startsWith('image/')) nextImageSourceFiles.push(file)
    }

    return nextImageSourceFiles
  }, [files])
  const imagePreviewUrls = useObjectUrls(imageSourceFiles)
  const inputLimitHelp =
    value.length >= ChatComposerInputWarningChars
      ? t('chat.composerInputLimitCounter', {
          count: value.length,
          max: ChatComposerInputMaxChars,
        })
      : null
  const visibleLimitMessage = draftLimitError ?? inputLimitHelp
  const primaryActionState = resolveChatInputPrimaryActionState({
    disabled,
    fileCount: files.length,
    hideSubmit,
    isRunActive: isStreaming,
    isStopAvailable: !!onStop && canStop,
    isStopPending,
    isSubmitting,
    value,
  })

  const handleStopRequest = useCallback((): void => {
    if (!onStop || primaryActionState.kind !== 'stop' || primaryActionState.disabled) return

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
  }, [onStop, primaryActionState.disabled, primaryActionState.kind, timers])

  const handleSendClick = useCallback((): void => {
    void requestSend()
  }, [requestSend])

  const toolbarRightChrome = useMemo(
    () => ({
      rightActions,
    }),
    [rightActions]
  )
  const toolbarRightVoice = useMemo(
    () => ({
      showVoiceInput,
      voiceInputLabel,
      voiceInputTitle,
      voiceInputDisabled,
      isVoiceListening,
      voiceInputSupported,
      voiceButtonClassName: cx('voiceButton', isVoiceListening && 'listening'),
      onToggleVoiceInput: handleToggleVoiceInput,
    }),
    [
      handleToggleVoiceInput,
      isVoiceListening,
      showVoiceInput,
      voiceInputDisabled,
      voiceInputLabel,
      voiceInputSupported,
      voiceInputTitle,
    ]
  )
  const toolbarRightPrimaryAction = useMemo(
    () => ({
      showButton: primaryActionState.showButton,
      kind: primaryActionState.kind,
      title:
        primaryActionState.kind === 'stop'
          ? t('chat.stopStreaming')
          : primaryActionState.kind === 'sending'
            ? t('chat.sendingMessage')
            : sendButtonTitle,
      disabled: primaryActionState.disabled,
      pending: primaryActionState.pending,
      buttonClassName:
        primaryActionState.kind === 'stop'
          ? styles.stopButton
          : cx(
              'sendButton',
              primaryActionState.kind === 'sending'
                ? 'submitting'
                : interactionState.sendButtonTone
            ),
      onSendClick: handleSendClick,
      onStop: resolveChatInputPrimaryActionStopHandler({
        onStopAvailable: !!onStop,
        handleStopRequest,
      }),
    }),
    [
      handleSendClick,
      handleStopRequest,
      interactionState.sendButtonTone,
      onStop,
      primaryActionState.disabled,
      primaryActionState.kind,
      primaryActionState.pending,
      primaryActionState.showButton,
      sendButtonTitle,
      t,
    ]
  )

  useEffect(() => {
    valueRef.current = value
  }, [value])

  useLayoutEffect(() => {
    if (!selection) return

    const textarea = textareaRef.current
    if (!textarea) return

    const nextSelection = clampChatInputSelection(selection, value.length)
    if (
      textarea.selectionStart === nextSelection.start &&
      textarea.selectionEnd === nextSelection.end
    ) return

    textarea.setSelectionRange(nextSelection.start, nextSelection.end)
  }, [selection, textareaRef, value.length])

  useEffect(() => {
    if (!isPresent(previewOpenIndex)) return

    if (previewOpenIndex >= imageSourceFiles.length) {
      setPreviewOpenIndex(imageSourceFiles.length ? imageSourceFiles.length - 1 : null)
    }
  }, [imageSourceFiles.length, previewOpenIndex])

  useEffect(() => {
    if (!isStreaming && isStopPending) {
      setIsStopPending(false)
    }
  }, [isStopPending, isStreaming])

  const previewItems = useMemo(
    () => {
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
          description: formatChatInputFileSize(file.size),
        })
      })

      return items
    },
    [imagePreviewUrls, imageSourceFiles]
  )

  const composerAddMenuDisabled = composerDisabled || pureChatMode

  useEffect(() => {
    if (!pureChatMode) return

    setComposerMenuOpenState(false)
    closeComposerSubmenus()
  }, [pureChatMode, closeComposerSubmenus])

  const composerAddMenuChromeInput = {
    disabled: composerAddMenuDisabled,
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
    hasAutoMemoryControl: !!onAutoMemoryEnabledChange,
    hasGoalModeControl: !!onGoalModeChange,
    hasWebSearchControl: !!onWebSearchEnabledChange,
    hasWorkspaceSandboxControl: !!onWorkspaceSandboxEnabledChange,
    hasPermissionControl: !!onPermissionApprovalModeChange,
    autoMemoryEnabled,
    goalMode,
    webSearchEnabled,
    workspaceSandboxEnabled,
    permissionApprovalMode,
    updateAutoMemoryEnabled: (enabled: boolean) => {
      onAutoMemoryEnabledChange?.(enabled)
    },
    updateGoalMode: (enabled: boolean) => {
      onGoalModeChange?.(enabled)
    },
    updateWebSearchEnabled: (enabled: boolean) => {
      onWebSearchEnabledChange?.(enabled)
    },
    updateWorkspaceSandboxEnabled: (enabled: boolean) => {
      onWorkspaceSandboxEnabledChange?.(enabled)
    },
    updatePermissionApprovalMode: (mode: SessionPermissionApprovalMode) => {
      onPermissionApprovalModeChange?.(mode)
    },
  }
  const composerAddMenuRunProfileInput = {
    canChooseRunProfile: !!onRunProfileChange,
    runProfile,
    updateRunProfile: (profile: RunProfileSelectionId) => {
      onRunProfileChange?.(profile)
      const runProfileDefaults = resolveComposerRunProfileDefaults({
        profile,
        canUseExperimentalFeatures: resolveCanUseExperimentalFeatures(profile),
      })
      if (!runProfileDefaults) return

      onOrchestratorModeChange?.(runProfileDefaults.orchestratorMode)
    },
  }
  const composerAddMenuOrchestratorInput = {
    hasOrchestratorControl,
    canUseExperimentalFeatures: effectiveCanUseExperimentalFeatures,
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
        if (!canAcceptFiles || !hasDraggedFiles(event.dataTransfer)) return

        event.preventDefault()
        dragDepthRef.current += 1
        setIsDragActive(true)
      }}
      onDragOver={(event) => {
        if (!canAcceptFiles || !hasDraggedFiles(event.dataTransfer)) return

        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!hasDraggedFiles(event.dataTransfer)) return

        event.preventDefault()
        dragDepthRef.current = Math.max(dragDepthRef.current - 1, 0)

        if (dragDepthRef.current === 0) {
          setIsDragActive(false)
        }
      }}
      onDrop={(event) => {
        if (!canAcceptFiles || !hasDraggedFiles(event.dataTransfer)) return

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
          onClearPlanMode={handleClearPlanMode}
          canToggleWorkspaceSandbox={!!onWorkspaceSandboxEnabledChange}
          workspaceSandboxActive={workspaceSandboxEnabled}
          onClearWorkspaceSandbox={handleClearWorkspaceSandbox}
          canToggleGoalMode={!!onGoalModeChange}
          goalModeActive={goalMode}
          onClearGoalMode={handleClearGoalMode}
          canToggleWebSearch={!!onWebSearchEnabledChange}
          pureChatMode={pureChatMode}
          webSearchEnabled={webSearchEnabled}
          onClearWebSearch={handleClearWebSearch}
          isOrchestratorModeActive={isOrchestratorModeActive}
          showAutoMemoryChip={!!onAutoMemoryEnabledChange}
          autoMemoryEnabled={autoMemoryEnabled}
          onEnableAutoMemory={handleEnableAutoMemory}
          hasPermissionControl={!!onPermissionApprovalModeChange}
          permissionApprovalMode={permissionApprovalMode}
          onResetPermissionToLowRisk={handleResetPermissionToLowRisk}
          runProfile={runProfile}
          onClearRunProfile={handleClearRunProfile}
          browserControlMode={browserControlMode}
          onResetBrowserControlMode={handleResetBrowserControlMode}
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

            if (!canAcceptFiles) return

            const pastedFiles: File[] = []
            for (const item of event.clipboardData.items) {
              if (item.kind !== 'file') continue

              const file = item.getAsFile()
              if (isPresent(file)) pastedFiles.push(file)
            }

            if (pastedFiles.isEmpty) return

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
          onHiddenFileInputChange={handleHiddenFileInputChange}
          showHiddenFileInput={!!onFilesChange}
          canShowComposerMenu={canShowComposerMenu}
          addMenuProps={composerAddMenuProps}
          attachFileLabel={t('chat.attachFile')}
          onFallbackAttachClick={handleSelectFiles}
          pureChatToggle={
            onPureChatModeChange
              ? {
                  disabled: composerDisabled,
                  active: pureChatMode,
                  label: t('chat.composerPureChatMode'),
                  hint: t('chat.composerPureChatModeHint'),
                  onToggle: handleTogglePureChatMode,
                }
              : null
          }
          leftActions={leftActions}
          bottomSlot={bottomSlot}
        />

        <ComposerToolbarRight
          chrome={toolbarRightChrome}
          submitSlot={submitSlot}
          voice={toolbarRightVoice}
          primaryAction={toolbarRightPrimaryAction}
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
