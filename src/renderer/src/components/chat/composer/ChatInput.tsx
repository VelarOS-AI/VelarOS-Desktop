import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowBendDownLeftIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BrowserIcon,
  CaretRightIcon,
  CardsIcon,
  ChartBarIcon,
  CheckIcon,
  FileCodeIcon,
  FileDocIcon,
  FilePdfIcon,
  FilePptIcon,
  FileTextIcon,
  FileXlsIcon,
  FlaskIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  ImageIcon,
  ListChecksIcon,
  MicrophoneIcon,
  MicrophoneSlashIcon,
  PaperclipIcon,
  PaperPlaneRightIcon,
  PencilSimpleIcon,
  PlusIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
  SpinnerGapIcon,
  StopIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { ChatPromptFeatureId } from '@shared/types'
import {
  Button,
  CascadingMenu,
  FileTypeIcon,
  IconButton,
  ImagePreviewDialog,
  Inline,
  Stack,
  Switch,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useChatMicrophoneSettingsAction } from '@/hooks/chat/composer/useChatMicrophoneSettingsAction'
import { useAutoResize } from '@/hooks/ui/useAutoResize'
import { useAutoFocus } from '@/hooks/ui/useAutoFocus'
import {
  appendChatDraftText,
  claimInsertChatDraftText,
  InsertChatDraftEventName,
} from '@/utils/chat/chatDraftInsertion.utils'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ChatInputControl {
  value: string
  files: File[]
  placeholder?: string
  disabled?: boolean
  isStreaming?: boolean
  queuedDrafts?: ChatInputQueuedDraft[]
  isQueueDraining?: boolean
  hideSubmit?: boolean
  leftActions?: React.ReactNode
  rightActions?: React.ReactNode
  bottomSlot?: React.ReactNode
  promptFeatures?: ChatPromptFeatureId[]
  availableSkills?: ChatInputSkillOption[]
  selectedSkillIds?: string[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  onValueChange: (value: string) => void
  onFilesChange?: (files: File[]) => void
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
  onSelectedSkillIdsChange?: (skillIds: string[]) => void
  onSend: (draft?: ChatInputSendDraft) => void | Promise<void>
  onStop?: () => void
  onQueuedDraftMove?: (id: string, direction: 'up' | 'down') => void
  onQueuedDraftRemove?: (id: string) => void
  onQueuedDraftUpdate?: (id: string, value: string) => void
  onQueuedDraftReturnToInput?: (id: string) => void
  onQueuedDraftRunNow?: (id: string) => void | Promise<void>
}

interface ChatInputProps {
  control: ChatInputControl
  density?: 'default' | 'compact'
}

export interface ChatInputSendDraft {
  value?: string
  files?: File[]
}

export interface ChatInputQueuedDraft {
  id: string
  value: string
  files: File[]
}

interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: BrowserSpeechRecognitionAlternative | undefined
}

interface BrowserSpeechRecognitionResultList {
  readonly length: number
  readonly [index: number]: BrowserSpeechRecognitionResult | undefined
}

interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number
  readonly results: BrowserSpeechRecognitionResultList
}

interface BrowserSpeechRecognitionErrorEvent {
  readonly error?: string
  readonly message?: string
}

interface BrowserSpeechRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  maxAlternatives: number
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition

function OfficeSuiteIcon({
  size = 16,
  weight,
}: {
  size?: number
  weight?: 'regular' | 'bold' | 'fill'
}): React.ReactElement {
  const strokeWidth = weight === 'bold' || weight === 'fill' ? 20 : 16

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M86 45 177 28l39 25v150l-39 25-91-17-46-32V77Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M86 45v166m0-166 86 32v102l-86 32m86-134 44-24m-44 126 44 24"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}

type ChatInputPromptFeatureLabelKey =
  | 'chat.composerPluginOffice'
  | 'chat.composerPluginBrowser'
  | 'chat.composerPluginWidget'
  | 'chat.composerPluginDocuments'
  | 'chat.composerPluginSpreadsheets'
  | 'chat.composerPluginPresentations'
  | 'chat.composerPluginPdf'
  | 'chat.composerPluginPdfConvert'
  | 'chat.composerPluginPdfEdit'
  | 'chat.composerPluginLatexPdf'

interface ChatInputPromptFeatureOption {
  id: ChatPromptFeatureId
  labelKey: ChatInputPromptFeatureLabelKey
  icon: React.ComponentType<{ size?: number; weight?: 'regular' | 'bold' | 'fill' }>
}

interface ChatInputPromptFeatureGroupOption {
  featureIds: ChatPromptFeatureId[]
  id: string
  labelKey: ChatInputPromptFeatureLabelKey
  icon: React.ComponentType<{ size?: number; weight?: 'regular' | 'bold' | 'fill' }>
}

type ComposerSubmenuId = 'plugins' | 'skills' | 'tests'

export interface ChatInputSkillOption {
  id: string
  label: string
  description?: string
}

export interface ChatInputManualTestPromptOption {
  id: string
  title: string
  description?: string
  prompt: string
}

const cx = StyleUtils.bindCx(styles)
const TrailingVoicePunctuationPattern = /[\s,，.。!！?？;；:：、]+$/g
const VoiceSendCommandPattern =
  '(?:发送|发出|发出去|提交|确认发送|发送吧|发吧|send|send it|submit|send message)'
const ExactVoiceSendCommands = new Set([
  '发送',
  '发出',
  '发出去',
  '提交',
  '确认发送',
  '发送吧',
  '发吧',
  '然后发送',
  '然后提交',
  'send',
  'send it',
  'submit',
  'send message',
])

function getManualTestPromptIcon(promptId: string): React.ReactNode {
  switch (promptId) {
    case 'workspace-list':
      return <FolderOpenIcon size={14} />
    case 'workspace-add-approval':
      return <FolderPlusIcon size={14} />
    case 'workspace-switch-suggestion':
      return <CardsIcon size={14} />
    case 'workspace-package-read':
      return <FileTextIcon size={14} />
    case 'confirmation-card':
      return <ShieldCheckIcon size={14} />
    default:
      return <FlaskIcon size={14} />
  }
}

const ChatPromptFeatureOptions: ChatInputPromptFeatureOption[] = [
  {
    id: 'office',
    labelKey: 'chat.composerPluginOffice',
    icon: OfficeSuiteIcon,
  },
  {
    id: 'browser',
    labelKey: 'chat.composerPluginBrowser',
    icon: BrowserIcon,
  },
  {
    id: 'widget',
    labelKey: 'chat.composerPluginWidget',
    icon: ChartBarIcon,
  },
]
const OfficePromptFeatureOptions: ChatInputPromptFeatureGroupOption[] = [
  {
    id: 'office-document',
    featureIds: ['office-document'],
    labelKey: 'chat.composerPluginDocuments',
    icon: FileDocIcon,
  },
  {
    id: 'office-spreadsheet',
    featureIds: ['office-spreadsheet'],
    labelKey: 'chat.composerPluginSpreadsheets',
    icon: FileXlsIcon,
  },
  {
    id: 'office-presentation',
    featureIds: ['office-presentation'],
    labelKey: 'chat.composerPluginPresentations',
    icon: FilePptIcon,
  },
  {
    id: 'office-pdf',
    featureIds: ['office-pdf-convert', 'office-pdf-edit'],
    labelKey: 'chat.composerPluginPdf',
    icon: FilePdfIcon,
  },
  {
    id: 'office-latex-pdf',
    featureIds: ['office-latex-pdf'],
    labelKey: 'chat.composerPluginLatexPdf',
    icon: FileCodeIcon,
  },
]
const OfficePromptFeatureIds = OfficePromptFeatureOptions.flatMap((option) => option.featureIds)
const NonOfficePromptFeatureOptions = ChatPromptFeatureOptions.filter(
  (option) => option.id !== 'office'
)
const ChatPromptFeatureOrder: ChatPromptFeatureId[] = [
  'plan',
  'office',
  ...OfficePromptFeatureIds,
  ...NonOfficePromptFeatureOptions.map((option) => option.id),
]

function isOfficePromptFeature(feature: ChatPromptFeatureId): boolean {
  return feature === 'office' || OfficePromptFeatureIds.includes(feature)
}

function formatChatInputFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function buildChatInputFileKey(file: File): string {
  return [file.name, file.size, file.type, file.lastModified].join(':')
}

function mergeChatInputFiles(currentFiles: File[], nextFiles: Iterable<File>): File[] {
  const mergedFiles = [...currentFiles]
  const seen = new Set(currentFiles.map((file) => buildChatInputFileKey(file)))

  for (const file of nextFiles) {
    const key = buildChatInputFileKey(file)

    if (seen.has(key)) {
      continue
    }

    mergedFiles.push(file)
    seen.add(key)
  }

  return mergedFiles
}

function hasDraggedFiles(dataTransfer?: DataTransfer | null): boolean {
  if (!dataTransfer) {
    return false
  }

  if (dataTransfer.items.length) {
    return Array.from(dataTransfer.items).some((item) => item.kind === 'file')
  }

  return Array.from(dataTransfer.types).includes('Files')
}

function getSpeechRecognitionConstructor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') {
    return null
  }

  const speechWindow = window as Window & {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor
  }

  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null
}

function normalizeVoiceCommandText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(TrailingVoicePunctuationPattern, '')
    .trim()
    .toLowerCase()
}

function parseVoiceTranscript(text: string): { shouldSend: boolean; text: string } {
  const normalizedText = text.replace(/\s+/g, ' ').trim()
  const normalizedCommand = normalizeVoiceCommandText(normalizedText)

  if (ExactVoiceSendCommands.has(normalizedCommand)) {
    return { shouldSend: true, text: '' }
  }

  const separatedCommandMatch = normalizedText.match(
    new RegExp(
      `^(.*?)[\\s,，.。!！?？;；:：、]+${VoiceSendCommandPattern}[\\s,，.。!！?？;；:：、]*$`,
      'i'
    )
  )

  if (separatedCommandMatch?.[1]?.trim()) {
    return { shouldSend: true, text: separatedCommandMatch[1].trim() }
  }

  const connectedCommandMatch = normalizedText.match(
    new RegExp(
      `^(.*?)(?:然后|并且|并|再|就)${VoiceSendCommandPattern}[\\s,，.。!！?？;；:：、]*$`,
      'i'
    )
  )

  if (connectedCommandMatch?.[1]?.trim()) {
    return { shouldSend: true, text: connectedCommandMatch[1].trim() }
  }

  return { shouldSend: false, text: normalizedText }
}

function shouldInsertVoiceSpace(base: string, addition: string): boolean {
  return /[A-Za-z0-9]$/.test(base.trimEnd()) && /^[A-Za-z0-9]/.test(addition.trimStart())
}

function appendVoiceTranscript(base: string, addition: string): string {
  const normalizedAddition = addition.replace(/\s+/g, ' ').trim()

  if (normalizedAddition.isBlank) {
    return base
  }

  if (base.isBlank) {
    return normalizedAddition
  }

  return `${base.trimEnd()}${shouldInsertVoiceSpace(base, normalizedAddition) ? ' ' : ''}${normalizedAddition}`
}

function normalizeIncomingFile(file: File, index: number): File {
  if (!file.name.trim()) {
    const extension = file.type.split('/')[1]?.split('+')[0] || 'bin'
    const prefix = file.type.startsWith('image/') ? 'pasted-image' : 'attachment'

    return new File([file], `${prefix}-${Date.now()}-${index}.${extension}`, {
      type: file.type || 'application/octet-stream',
      lastModified: file.lastModified || Date.now(),
    })
  }

  return file
}

function ChatInputImageThumb({
  file,
  previewLabel,
  onPreview,
  onRemove,
  disabled,
  removeLabel,
}: {
  file: File
  previewLabel: string
  onPreview: () => void
  onRemove: () => void
  disabled?: boolean
  removeLabel: string
}): React.ReactElement {
  const [previewUrl, setPreviewUrl] = useState<string>()

  useEffect(() => {
    const nextPreviewUrl = URL.createObjectURL(file)
    setPreviewUrl(nextPreviewUrl)

    return () => {
      URL.revokeObjectURL(nextPreviewUrl)
    }
  }, [file])

  if (!previewUrl) {
    return (
      <div className={styles.imageThumbPlaceholder}>
        <ImageIcon size={16} className={styles.fileChipName} />
        <IconButton
          label={removeLabel}
          size="icon-sm"
          onClick={onRemove}
          disabled={disabled}
          className={styles.fileRemoveBtn}
        >
          <XIcon size={10} />
        </IconButton>
      </div>
    )
  }

  return (
    <div className={styles.imageThumb}>
      <button
        type="button"
        className={styles.imageThumbButton}
        onClick={onPreview}
        aria-label={previewLabel}
        disabled={disabled}
      >
        <img src={previewUrl} alt={file.name} className={styles.imageThumbImg} />
      </button>
      <IconButton
        label={removeLabel}
        size="icon-sm"
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
        disabled={disabled}
        className={styles.fileRemoveBtn}
      >
        <XIcon size={10} />
      </IconButton>
    </div>
  )
}

// ── 主组件 ──────────────────────────────────────────────────────────────────
export function ChatInput({ control, density = 'default' }: ChatInputProps): React.ReactElement {
  const { t, locale } = useI18n()
  const globalMessage = useGlobalMessage()
  const { openMicrophoneSettings } = useChatMicrophoneSettingsAction()
  const {
    value,
    files,
    placeholder = t('chat.placeholder'),
    disabled = false,
    isStreaming = false,
    queuedDrafts = [],
    isQueueDraining = false,
    hideSubmit = false,
    leftActions,
    rightActions,
    bottomSlot,
    promptFeatures = [],
    availableSkills = [],
    selectedSkillIds = [],
    manualTestPrompts = [],
    onValueChange,
    onFilesChange,
    onPromptFeaturesChange,
    onSelectedSkillIdsChange,
    onSend,
    onStop,
    onQueuedDraftMove,
    onQueuedDraftRemove,
    onQueuedDraftUpdate,
    onQueuedDraftReturnToInput,
    onQueuedDraftRunNow,
  } = control
  const isComposing = useRef(false)
  const dragDepthRef = useRef(0)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const valueRef = useRef(value)
  const filesRef = useRef(files)
  const onValueChangeRef = useRef(onValueChange)
  const onSendRef = useRef(onSend)
  const isSubmittingRef = useRef(false)
  const disabledRef = useRef(disabled)
  const isStreamingRef = useRef(isStreaming)
  const hideSubmitRef = useRef(hideSubmit)
  const voiceBaseValueRef = useRef(value)
  const isCompact = density === 'compact'
  const textareaRef = useAutoResize(value, { maxHeight: isCompact ? 104 : undefined })
  useAutoFocus(textareaRef)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragActive, setIsDragActive] = useState(false)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<number | null>(null)
  const [composerMenuOpen, setComposerMenuOpen] = useState(false)
  const [composerSubmenuId, setComposerSubmenuId] = useState<ComposerSubmenuId | null>(null)
  const [composerOfficeDetailOpen, setComposerOfficeDetailOpen] = useState(false)
  const [isVoiceListening, setIsVoiceListening] = useState(false)
  const [voiceInputError, setVoiceInputError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [editingQueuedDraftId, setEditingQueuedDraftId] = useState<string | null>(null)
  const [queuedDraftEditValue, setQueuedDraftEditValue] = useState('')
  const speechRecognitionConstructor = useMemo(() => getSpeechRecognitionConstructor(), [])
  const canAcceptFiles = !!onFilesChange && !disabled
  const selectedPromptFeatures = useMemo(
    () => new Set<ChatPromptFeatureId>(promptFeatures),
    [promptFeatures]
  )
  const activePluginOptions = useMemo(() => {
    const options: ChatInputPromptFeatureGroupOption[] = []
    const selectedOfficeFeatures = OfficePromptFeatureIds.filter((featureId) =>
      selectedPromptFeatures.has(featureId)
    )

    if (selectedPromptFeatures.has('office') || selectedOfficeFeatures.length) {
      const officeOption = ChatPromptFeatureOptions.find((option) => option.id === 'office')
      if (officeOption) {
        options.push({
          ...officeOption,
          featureIds: ['office', ...selectedOfficeFeatures],
        })
      }
    }

    options.push(
      ...NonOfficePromptFeatureOptions.filter((option) =>
        selectedPromptFeatures.has(option.id)
      ).map((option) => ({
        ...option,
        featureIds: [option.id],
      }))
    )

    return options
  }, [selectedPromptFeatures])
  const selectedSkillIdSet = useMemo(() => new Set(selectedSkillIds), [selectedSkillIds])
  const activeSkillOptions = useMemo(
    () => availableSkills.filter((skill) => selectedSkillIdSet.has(skill.id)),
    [availableSkills, selectedSkillIdSet]
  )
  const hasOfficeFeatureSelected =
    selectedPromptFeatures.has('office') ||
    OfficePromptFeatureIds.some((feature) => selectedPromptFeatures.has(feature))
  const hasQueuedDraftActions =
    !!onQueuedDraftMove ||
    !!onQueuedDraftRemove ||
    !!onQueuedDraftUpdate ||
    !!onQueuedDraftReturnToInput ||
    !!onQueuedDraftRunNow

  function appendFiles(nextFiles: Iterable<File>): void {
    if (!onFilesChange) {
      return
    }

    const normalizedFiles = Array.from(nextFiles).map((file, index) =>
      normalizeIncomingFile(file, index)
    )

    if (!normalizedFiles.length) {
      return
    }

    const mergedFiles = mergeChatInputFiles(files, normalizedFiles)
    filesRef.current = mergedFiles
    onFilesChange(mergedFiles)
  }

  function insertTextAtCursor(text: string): void {
    const textarea = textareaRef.current

    if (!textarea) {
      onValueChange(`${value}${text}`)
      return
    }

    const selectionStart = textarea.selectionStart ?? value.length
    const selectionEnd = textarea.selectionEnd ?? value.length
    const nextValue = `${value.slice(0, selectionStart)}${text}${value.slice(selectionEnd)}`
    const nextCursor = selectionStart + text.length

    valueRef.current = nextValue
    if (!isVoiceListening) {
      voiceBaseValueRef.current = nextValue
    }
    onValueChange(nextValue)

    requestAnimationFrame(() => {
      textarea.focus()
      textarea.setSelectionRange(nextCursor, nextCursor)
    })
  }

  function updateVoiceDraft(nextValue: string): void {
    valueRef.current = nextValue
    onValueChangeRef.current(nextValue)
  }

  async function requestSend(draft?: ChatInputSendDraft): Promise<void> {
    if (isSubmittingRef.current || disabledRef.current || hideSubmitRef.current) {
      return
    }

    const sendDraft = draft ?? {
      value: valueRef.current,
      files: filesRef.current,
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)

    try {
      await onSendRef.current(sendDraft)
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }

  function sendVoiceDraft(nextValue: string): void {
    if (
      disabledRef.current ||
      isStreamingRef.current ||
      hideSubmitRef.current ||
      isSubmittingRef.current
    ) {
      return
    }

    const nextFiles = filesRef.current

    if (nextValue.trim().isBlank && !nextFiles.length) {
      return
    }

    void requestSend({
      value: nextValue,
      files: nextFiles,
    })
  }

  function stopVoiceRecognition(): void {
    recognitionRef.current?.stop()
    setIsVoiceListening(false)
  }

  function handleVoiceResult(event: BrowserSpeechRecognitionEvent): void {
    let nextBaseValue = voiceBaseValueRef.current
    let interimTranscript = ''
    let shouldAutoSend = false

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index]
      const transcript = result?.[0]?.transcript ?? ''

      if (transcript.trim().isBlank) {
        continue
      }

      if (result?.isFinal) {
        const parsedTranscript = parseVoiceTranscript(transcript)
        nextBaseValue = appendVoiceTranscript(nextBaseValue, parsedTranscript.text)
        shouldAutoSend = shouldAutoSend || parsedTranscript.shouldSend
        continue
      }

      interimTranscript = appendVoiceTranscript(interimTranscript, transcript)
    }

    voiceBaseValueRef.current = nextBaseValue
    updateVoiceDraft(
      shouldAutoSend ? nextBaseValue : appendVoiceTranscript(nextBaseValue, interimTranscript)
    )

    if (shouldAutoSend) {
      stopVoiceRecognition()
      window.requestAnimationFrame(() => sendVoiceDraft(nextBaseValue))
    }
  }

  function getVoiceInputErrorMessage(event: BrowserSpeechRecognitionErrorEvent): string {
    switch (event.error) {
      case 'not-allowed':
      case 'service-not-allowed':
        return t('chat.voiceInputPermissionError')
      case 'audio-capture':
        return t('chat.voiceInputMicrophoneUnavailable')
      case 'network':
        return t('chat.voiceInputNetworkError')
      default:
        return event.message || t('chat.voiceInputError')
    }
  }

  function isVoiceInputPermissionError(event: BrowserSpeechRecognitionErrorEvent): boolean {
    return event.error === 'not-allowed' || event.error === 'service-not-allowed'
  }

  function getVoiceInputStartErrorMessage(error: unknown): string {
    if (error instanceof DOMException) {
      switch (error.name) {
        case 'NotAllowedError':
        case 'SecurityError':
          return t('chat.voiceInputPermissionError')
        case 'NotFoundError':
        case 'NotReadableError':
          return t('chat.voiceInputMicrophoneUnavailable')
        default:
          return error.message || t('chat.voiceInputError')
      }
    }

    return error instanceof Error ? error.message : t('chat.voiceInputError')
  }

  function isVoiceInputStartPermissionError(error: unknown): boolean {
    return (
      error instanceof DOMException &&
      (error.name === 'NotAllowedError' || error.name === 'SecurityError')
    )
  }

  function showVoiceInputError(message: string, canOpenSettings = false): void {
    setVoiceInputError(message)
    globalMessage.error({
      title: message,
      duration: canOpenSettings ? 10_000 : undefined,
      actionLabel: canOpenSettings ? t('chat.voiceInputOpenMicrophoneSettings') : undefined,
      onAction: canOpenSettings
        ? () => {
            void openMicrophoneSettings()
          }
        : undefined,
    })
  }

  function handleVoiceError(event: BrowserSpeechRecognitionErrorEvent): void {
    const ignoredErrors = new Set(['aborted', 'no-speech'])

    if (!event.error || !ignoredErrors.has(event.error)) {
      const message = getVoiceInputErrorMessage(event)
      showVoiceInputError(message, isVoiceInputPermissionError(event))
    }

    setIsVoiceListening(false)
  }

  function handleToggleVoiceInput(): void {
    if (isVoiceListening) {
      stopVoiceRecognition()
      return
    }

    if (!speechRecognitionConstructor) {
      const message = t('chat.voiceInputUnsupported')
      setVoiceInputError(message)
      globalMessage.warning({ title: message })
      return
    }

    const recognition = new speechRecognitionConstructor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    recognition.lang = locale
    recognition.onresult = handleVoiceResult
    recognition.onerror = handleVoiceError
    recognition.onend = () => {
      recognitionRef.current = null
      setIsVoiceListening(false)
      window.requestAnimationFrame(() => textareaRef.current?.focus())
    }

    try {
      voiceBaseValueRef.current = valueRef.current
      recognitionRef.current = recognition
      recognition.start()
      setVoiceInputError(null)
      setIsVoiceListening(true)
    } catch (error) {
      recognitionRef.current = null
      setIsVoiceListening(false)
      const message = getVoiceInputStartErrorMessage(error)
      showVoiceInputError(message, isVoiceInputStartPermissionError(error))
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (isComposing.current) return
    if (!hideSubmit && !isStreaming && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!disabled && !isSubmitting && (!value.isBlank || !!files.length)) void requestSend()
    }
  }

  function handleFileSelect(fileList: FileList | null): void {
    if (!fileList || !onFilesChange) return
    appendFiles(Array.from(fileList))
  }

  function handleRemoveFile(index: number): void {
    if (!onFilesChange) return
    const nextFiles = files.filter((_, i) => i !== index)
    filesRef.current = nextFiles
    onFilesChange(nextFiles)
  }

  function startEditingQueuedDraft(item: ChatInputQueuedDraft): void {
    setEditingQueuedDraftId(item.id)
    setQueuedDraftEditValue(item.value)
  }

  function cancelEditingQueuedDraft(): void {
    setEditingQueuedDraftId(null)
    setQueuedDraftEditValue('')
  }

  function saveEditingQueuedDraft(id: string): void {
    onQueuedDraftUpdate?.(id, queuedDraftEditValue)
    cancelEditingQueuedDraft()
  }

  function formatQueuedDraftText(item: ChatInputQueuedDraft): string {
    const text = item.value.trim()

    if (!text.isBlank) {
      return text
    }

    if (item.files.length) {
      return item.files.map((file) => file.name).join(', ')
    }

    return t('chat.composerQueueEmptyDraft')
  }

  function renderQueuedDraftStatus(index: number): string {
    if (isQueueDraining && index === 0) {
      return t('chat.composerQueueDispatching')
    }

    if (index === 0) {
      return isStreaming ? t('chat.composerQueueWaiting') : t('chat.composerQueueNext')
    }

    return t('chat.composerQueueQueued')
  }

  function handleSelectFiles(): void {
    fileInputRef.current?.click()
    setComposerMenuOpenState(false)
  }

  function closeComposerSubmenus(): void {
    setComposerSubmenuId(null)
    setComposerOfficeDetailOpen(false)
  }

  function setComposerMenuOpenState(open: boolean): void {
    if (!open) {
      closeComposerSubmenus()
    }

    setComposerMenuOpen(open)
  }

  function updatePromptFeature(feature: ChatPromptFeatureId, enabled: boolean): void {
    if (!onPromptFeaturesChange) {
      return
    }

    const nextFeatures = new Set(promptFeatures)

    if (feature === 'office') {
      if (enabled) {
        OfficePromptFeatureIds.forEach((officeFeature) => nextFeatures.delete(officeFeature))
        nextFeatures.add('office')
      } else {
        nextFeatures.delete('office')
        OfficePromptFeatureIds.forEach((officeFeature) => nextFeatures.delete(officeFeature))
      }
    } else if (isOfficePromptFeature(feature)) {
      const hadFullOffice = nextFeatures.has('office')
      nextFeatures.delete('office')

      if (enabled) {
        if (hadFullOffice) {
          OfficePromptFeatureIds.forEach((officeFeature) => nextFeatures.delete(officeFeature))
        }
        nextFeatures.add(feature)
      } else {
        nextFeatures.delete(feature)
      }
    } else if (enabled) {
      nextFeatures.add(feature)
    } else {
      nextFeatures.delete(feature)
    }

    onPromptFeaturesChange(
      ChatPromptFeatureOrder.filter((candidate) => nextFeatures.has(candidate))
    )
  }

  function updatePromptFeatureGroup(
    option: ChatInputPromptFeatureGroupOption,
    enabled: boolean
  ): void {
    if (!onPromptFeaturesChange) {
      return
    }

    const nextFeatures = new Set(promptFeatures)
    const touchesOffice = option.featureIds.some((feature) => isOfficePromptFeature(feature))

    if (touchesOffice) {
      nextFeatures.delete('office')
    }

    option.featureIds.forEach((feature) => {
      if (enabled) {
        nextFeatures.add(feature)
      } else {
        nextFeatures.delete(feature)
      }
    })

    onPromptFeaturesChange(
      ChatPromptFeatureOrder.filter((candidate) => nextFeatures.has(candidate))
    )
  }

  function updateSelectedSkill(skillId: string, enabled: boolean): void {
    if (!onSelectedSkillIdsChange) {
      return
    }

    const nextSkillIds = new Set(selectedSkillIds)

    if (enabled) {
      nextSkillIds.add(skillId)
    } else {
      nextSkillIds.delete(skillId)
    }

    onSelectedSkillIdsChange(
      availableSkills.map((skill) => skill.id).filter((candidate) => nextSkillIds.has(candidate))
    )
  }

  function handleTogglePluginFeature(feature: ChatPromptFeatureId): void {
    updatePromptFeature(feature, !selectedPromptFeatures.has(feature))
    setComposerMenuOpenState(false)
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  function handleSelectManualTestPrompt(option: ChatInputManualTestPromptOption): void {
    valueRef.current = option.prompt
    if (!isVoiceListening) {
      voiceBaseValueRef.current = option.prompt
    }
    onValueChange(option.prompt)
    setComposerMenuOpenState(false)
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(option.prompt.length, option.prompt.length)
    })
  }

  const canSend =
    !hideSubmit && !disabled && !isStreaming && !isSubmitting && (!value.isBlank || !!files.length)
  const sendButtonTitle = isSubmitting ? t('chat.sendingMessage') : t('chat.sendMessage')
  const canShowComposerMenu =
    !!onFilesChange ||
    !!onPromptFeaturesChange ||
    (!!onSelectedSkillIdsChange && !!availableSkills.length) ||
    !!manualTestPrompts.length
  const showVoiceInput = !hideSubmit
  const voiceInputSupported = !!speechRecognitionConstructor
  const voiceInputDisabled = disabled || isStreaming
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
  const indexedFiles = files.map((file, index) => ({ file, index }))
  const imageFiles = indexedFiles.filter(({ file }) => file.type.startsWith('image/'))
  const otherFiles = indexedFiles.filter(({ file }) => !file.type.startsWith('image/'))
  const [imagePreviewUrls, setImagePreviewUrls] = useState<string[]>([])

  useEffect(() => {
    valueRef.current = value

    if (!isVoiceListening) {
      voiceBaseValueRef.current = value
    }
  }, [isVoiceListening, value])

  useEffect(() => {
    filesRef.current = files
  }, [files])

  useEffect(() => {
    onValueChangeRef.current = onValueChange
  }, [onValueChange])

  useEffect(() => {
    onSendRef.current = onSend
  }, [onSend])

  useEffect(() => {
    disabledRef.current = disabled
  }, [disabled])

  useEffect(() => {
    isStreamingRef.current = isStreaming
  }, [isStreaming])

  useEffect(() => {
    hideSubmitRef.current = hideSubmit
  }, [hideSubmit])

  useEffect(() => {
    if (isVoiceListening && (disabled || isStreaming || hideSubmit)) {
      stopVoiceRecognition()
    }
  }, [disabled, hideSubmit, isStreaming, isVoiceListening])

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current

      if (recognition) {
        recognition.onresult = null
        recognition.onerror = null
        recognition.onend = null
        recognition.abort()
      }

      recognitionRef.current = null
    }
  }, [])

  useEffect(() => {
    const nextUrls = imageSourceFiles.map((file) => URL.createObjectURL(file))
    setImagePreviewUrls(nextUrls)

    return () => {
      nextUrls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [imageSourceFiles])

  useEffect(() => {
    const handleInsertDraft = (event: Event): void => {
      const text = claimInsertChatDraftText(event)

      if (!text) {
        return
      }

      const nextValue = appendChatDraftText(valueRef.current, text)
      valueRef.current = nextValue
      onValueChangeRef.current(nextValue)
      requestAnimationFrame(() => {
        textareaRef.current?.focus()
      })
    }

    window.addEventListener(InsertChatDraftEventName, handleInsertDraft)
    return () => window.removeEventListener(InsertChatDraftEventName, handleInsertDraft)
  }, [textareaRef])

  useEffect(() => {
    if (previewOpenIndex === null) {
      return
    }

    if (previewOpenIndex >= imageSourceFiles.length) {
      setPreviewOpenIndex(imageSourceFiles.length ? imageSourceFiles.length - 1 : null)
    }
  }, [imageSourceFiles.length, previewOpenIndex])

  useEffect(() => {
    if (
      editingQueuedDraftId &&
      !queuedDrafts.some((queuedDraft) => queuedDraft.id === editingQueuedDraftId)
    ) {
      cancelEditingQueuedDraft()
    }
  }, [editingQueuedDraftId, queuedDrafts])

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

  return (
    <Stack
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
      {isDragActive && (
        <div className={styles.dropOverlay} aria-hidden="true">
          <div className={styles.dropOverlayTitle}>{t('chat.dropFilesHere')}</div>
          <div className={styles.dropOverlayHint}>{t('chat.dropFilesHint')}</div>
        </div>
      )}

      {!!queuedDrafts.length && (
        <div className={styles.queuePanel}>
          <div className={styles.queueHeader}>
            <span className={styles.queueTitle}>{t('chat.composerQueueTitle')}</span>
            <span className={styles.queueCount}>
              {t('chat.composerQueueCount', { count: queuedDrafts.length })}
            </span>
          </div>
          <div className={styles.queueList}>
            {queuedDrafts.map((item, index) => {
              const isEditing = editingQueuedDraftId === item.id
              const isFirst = index === 0
              const isLast = index === queuedDrafts.length - 1
              const isItemDraining = isQueueDraining && isFirst
              const displayText = formatQueuedDraftText(item)

              return (
                <div
                  key={item.id}
                  className={styles.queueItem}
                  data-draining={isItemDraining ? 'true' : 'false'}
                >
                  <div className={styles.queueItemMain}>
                    <span className={styles.queueIndex}>{index + 1}</span>
                    <div className={styles.queueCopy}>
                      <div className={styles.queueMetaRow}>
                        <span className={styles.queueStatus}>{renderQueuedDraftStatus(index)}</span>
                        {!!item.files.length && (
                          <span className={styles.queueAttachmentCount}>
                            {t('chat.composerQueueAttachmentCount', {
                              count: item.files.length,
                            })}
                          </span>
                        )}
                      </div>
                      {isEditing ? (
                        <Textarea
                          variant="bare"
                          value={queuedDraftEditValue}
                          rows={2}
                          className={styles.queueEditTextarea}
                          onChange={(event) => setQueuedDraftEditValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                              event.preventDefault()
                              cancelEditingQueuedDraft()
                              return
                            }

                            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                              event.preventDefault()
                              saveEditingQueuedDraft(item.id)
                            }
                          }}
                        />
                      ) : (
                        <p className={styles.queueText} title={displayText}>
                          {displayText}
                        </p>
                      )}
                    </div>
                  </div>

                  {hasQueuedDraftActions && (
                    <div className={styles.queueActions}>
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            className={styles.queueActionButton}
                            title={t('chat.composerQueueSaveEdit')}
                            aria-label={t('chat.composerQueueSaveEdit')}
                            onClick={() => saveEditingQueuedDraft(item.id)}
                          >
                            <CheckIcon size={13} weight="bold" />
                          </button>
                          <button
                            type="button"
                            className={styles.queueActionButton}
                            title={t('chat.composerQueueCancelEdit')}
                            aria-label={t('chat.composerQueueCancelEdit')}
                            onClick={cancelEditingQueuedDraft}
                          >
                            <XIcon size={13} />
                          </button>
                        </>
                      ) : (
                        <>
                          {onQueuedDraftRunNow && !isStreaming && (
                            <button
                              type="button"
                              className={styles.queueActionButton}
                              title={t('chat.composerQueueRunNow')}
                              aria-label={t('chat.composerQueueRunNow')}
                              disabled={isItemDraining}
                              onClick={() => {
                                void onQueuedDraftRunNow(item.id)
                              }}
                            >
                              <PaperPlaneRightIcon size={13} weight="fill" />
                            </button>
                          )}
                          {onQueuedDraftMove && (
                            <>
                              <button
                                type="button"
                                className={styles.queueActionButton}
                                title={t('chat.composerQueueMoveUp')}
                                aria-label={t('chat.composerQueueMoveUp')}
                                disabled={isFirst || isItemDraining}
                                onClick={() => onQueuedDraftMove(item.id, 'up')}
                              >
                                <ArrowUpIcon size={13} weight="bold" />
                              </button>
                              <button
                                type="button"
                                className={styles.queueActionButton}
                                title={t('chat.composerQueueMoveDown')}
                                aria-label={t('chat.composerQueueMoveDown')}
                                disabled={isLast || isItemDraining}
                                onClick={() => onQueuedDraftMove(item.id, 'down')}
                              >
                                <ArrowDownIcon size={13} weight="bold" />
                              </button>
                            </>
                          )}
                          {onQueuedDraftUpdate && (
                            <button
                              type="button"
                              className={styles.queueActionButton}
                              title={t('chat.composerQueueEdit')}
                              aria-label={t('chat.composerQueueEdit')}
                              disabled={isItemDraining}
                              onClick={() => startEditingQueuedDraft(item)}
                            >
                              <PencilSimpleIcon size={13} />
                            </button>
                          )}
                          {onQueuedDraftReturnToInput && (
                            <button
                              type="button"
                              className={styles.queueActionButton}
                              title={t('chat.composerQueueReturnToInput')}
                              aria-label={t('chat.composerQueueReturnToInput')}
                              disabled={isItemDraining}
                              onClick={() => onQueuedDraftReturnToInput(item.id)}
                            >
                              <ArrowBendDownLeftIcon size={13} />
                            </button>
                          )}
                          {onQueuedDraftRemove && (
                            <button
                              type="button"
                              className={cx('queueActionButton', 'queueActionDanger')}
                              title={t('chat.composerQueueRemove')}
                              aria-label={t('chat.composerQueueRemove')}
                              disabled={isItemDraining}
                              onClick={() => onQueuedDraftRemove(item.id)}
                            >
                              <TrashIcon size={13} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {!!files.length && (
        <Stack className={styles.filePreview} gap="none">
          <Inline className={styles.fileList} gap="sm" wrap="wrap" align="end">
            {imageFiles.map(({ file, index }) => (
              <ChatInputImageThumb
                key={`${file.name}-${index}`}
                file={file}
                previewLabel={t('chat.openImagePreview')}
                onPreview={() => setPreviewOpenIndex(index)}
                onRemove={() => handleRemoveFile(index)}
                disabled={disabled}
                removeLabel={t('chat.removeFile')}
              />
            ))}
            {otherFiles.map(({ file, index }) => (
              <Inline key={`${file.name}-${index}`} className={styles.fileChip} gap="sm">
                <FileTypeIcon
                  fileName={file.name}
                  mediaType={file.type}
                  size={14}
                  className={styles.fileChipIcon}
                />
                <div className={styles.fileChipMeta}>
                  <div className={styles.fileChipName} title={file.name}>
                    {file.name}
                  </div>
                  <div className={styles.fileChipSize}>{formatChatInputFileSize(file.size)}</div>
                </div>
                <IconButton
                  label={t('chat.removeFile')}
                  size="icon-sm"
                  onClick={() => handleRemoveFile(index)}
                  disabled={disabled}
                  className={styles.fileChipRemove}
                >
                  <XIcon size={12} />
                </IconButton>
              </Inline>
            ))}
          </Inline>
        </Stack>
      )}

      {/* textarea */}
      <div className={styles.textareaWrapper}>
        {(!!activePluginOptions.length || !!activeSkillOptions.length) && (
          <Inline className={styles.activePluginBar} gap="sm" wrap="wrap">
            {activePluginOptions.map((option) => {
              const Icon = option.icon

              return (
                <div
                  key={option.id}
                  className={styles.activePluginChip}
                  data-plugin-id={option.id}
                  title={t(option.labelKey)}
                >
                  <span className={styles.activePluginIcon}>
                    <Icon size={12} weight="fill" />
                  </span>
                  <span className={styles.activePluginLabel}>{t(option.labelKey)}</span>
                  <button
                    type="button"
                    className={styles.activePluginRemoveButton}
                    onClick={() => updatePromptFeatureGroup(option, false)}
                    disabled={disabled}
                    aria-label={t(option.labelKey)}
                  >
                    <XIcon size={10} className={styles.activePluginRemove} />
                  </button>
                </div>
              )
            })}
            {activeSkillOptions.map((skill) => (
              <div
                key={skill.id}
                className={cx('activePluginChip', 'activeSkillChip')}
                data-skill-id={skill.id}
                title={skill.description || skill.label}
              >
                <span className={styles.activePluginIcon}>
                  <FileCodeIcon size={12} weight="fill" />
                </span>
                <span className={styles.activePluginLabel}>{skill.label}</span>
                <button
                  type="button"
                  className={styles.activePluginRemoveButton}
                  onClick={() => updateSelectedSkill(skill.id, false)}
                  disabled={disabled}
                  aria-label={skill.label}
                >
                  <XIcon size={10} className={styles.activePluginRemove} />
                </button>
              </div>
            ))}
          </Inline>
        )}
        <Textarea
          ref={textareaRef}
          variant="bare"
          value={value}
          onChange={(event) => {
            const nextValue = event.target.value
            valueRef.current = nextValue
            if (!isVoiceListening) {
              voiceBaseValueRef.current = nextValue
            }
            onValueChange(nextValue)
          }}
          onPaste={(event) => {
            if (!canAcceptFiles) {
              return
            }

            const pastedFiles = Array.from(event.clipboardData.items)
              .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
              .filter((file): file is File => file !== null)

            if (!pastedFiles.length) {
              return
            }

            event.preventDefault()
            appendFiles(pastedFiles)

            const pastedText = event.clipboardData.getData('text/plain')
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
          disabled={disabled}
          rows={isCompact ? 1 : 2}
          className={styles.textarea}
        />
      </div>

      <Inline className={styles.toolbar} justify="between">
        <Inline className={styles.toolbarLeft} gap="sm">
          {onFilesChange && (
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={(event) => {
                handleFileSelect(event.target.files)
                event.target.value = ''
              }}
              className={styles.fileInputHidden}
              disabled={disabled}
            />
          )}
          {canShowComposerMenu ? (
            <CascadingMenu
              open={composerMenuOpen}
              onOpenChange={setComposerMenuOpenState}
              activeSubmenuId={composerSubmenuId}
              onActiveSubmenuChange={(submenuId) => {
                const nextSubmenuId =
                  submenuId === 'plugins' || submenuId === 'skills' || submenuId === 'tests'
                    ? submenuId
                    : null
                setComposerSubmenuId(nextSubmenuId)
                if (nextSubmenuId !== 'plugins') {
                  setComposerOfficeDetailOpen(false)
                }
              }}
              onCloseSubmenus={closeComposerSubmenus}
              anchorClassName={styles.composerMenuAnchor}
              className={styles.composerMenuContent}
              side="top"
              align="start"
              sideOffset={8}
              submenuAlign="bottom"
              anchor={({ getAnchorProps }) => (
                <IconButton
                  {...getAnchorProps<HTMLButtonElement>({
                    disabled,
                  })}
                  label={t('chat.composerAddMenu')}
                  size="icon"
                  disabled={disabled}
                  className={styles.attachButton}
                >
                  <PlusIcon size={14} weight="bold" />
                </IconButton>
              )}
            >
              {(menu) => (
                <>
                  <div {...menu.getPrimaryPanelProps()}>
                    {onFilesChange && (
                      <button
                        type="button"
                        {...menu.getLeafItemProps<HTMLButtonElement>({
                          className: menu.classes.item,
                        })}
                        onClick={handleSelectFiles}
                        disabled={disabled}
                      >
                        <PaperclipIcon size={14} />
                        <span className={menu.classes.itemLabel}>{t('chat.composerAddFiles')}</span>
                      </button>
                    )}
                    {onPromptFeaturesChange && (
                      <div
                        {...menu.getLeafItemProps<HTMLDivElement>({
                          className: menu.classes.item,
                        })}
                        data-selected={selectedPromptFeatures.has('plan') ? 'true' : undefined}
                      >
                        <ListChecksIcon size={14} />
                        <span className={menu.classes.itemLabel}>{t('chat.composerPlanMode')}</span>
                        <Switch
                          size="sm"
                          tone="neutral"
                          checked={selectedPromptFeatures.has('plan')}
                          disabled={disabled}
                          onCheckedChange={(checked) => updatePromptFeature('plan', checked)}
                          className={styles.composerMenuSwitch}
                        />
                      </div>
                    )}
                    {onPromptFeaturesChange && (
                      <button
                        type="button"
                        {...menu.getSubmenuTriggerProps<HTMLButtonElement>('plugins', {
                          className: menu.classes.item,
                        })}
                        disabled={disabled}
                      >
                        <PuzzlePieceIcon size={14} />
                        <span className={menu.classes.itemLabel}>{t('chat.composerPlugins')}</span>
                        <CaretRightIcon size={12} className={menu.classes.disclosure} />
                      </button>
                    )}
                    {onSelectedSkillIdsChange && !!availableSkills.length && (
                      <button
                        type="button"
                        {...menu.getSubmenuTriggerProps<HTMLButtonElement>('skills', {
                          className: menu.classes.item,
                        })}
                        disabled={disabled}
                      >
                        <FileCodeIcon size={14} />
                        <span className={menu.classes.itemLabel}>{t('chat.composerSkills')}</span>
                        <CaretRightIcon size={12} className={menu.classes.disclosure} />
                      </button>
                    )}
                    {!!manualTestPrompts.length && (
                      <button
                        type="button"
                        {...menu.getSubmenuTriggerProps<HTMLButtonElement>('tests', {
                          className: menu.classes.item,
                        })}
                        disabled={disabled}
                      >
                        <FlaskIcon size={14} />
                        <span className={menu.classes.itemLabel}>{t('chat.composerTests')}</span>
                        <CaretRightIcon size={12} className={menu.classes.disclosure} />
                      </button>
                    )}
                  </div>

                  {composerSubmenuId === 'tests' && !!manualTestPrompts.length && (
                    <div
                      {...menu.getSubmenuPanelProps({
                        style: {
                          '--cascading-menu-submenu-width': '18rem',
                        } as React.CSSProperties,
                      })}
                    >
                      <div className={menu.classes.header}>
                        {t('chat.composerTestCount', { count: manualTestPrompts.length })}
                      </div>
                      <div className={menu.classes.sectionList}>
                        {manualTestPrompts.map((option) => (
                          <button
                            type="button"
                            key={option.id}
                            className={menu.classes.item}
                            title={option.description || option.title}
                            onClick={() => handleSelectManualTestPrompt(option)}
                            disabled={disabled}
                          >
                            <span className={menu.classes.icon}>
                              {getManualTestPromptIcon(option.id)}
                            </span>
                            <span className={menu.classes.itemLabel}>{option.title}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {onSelectedSkillIdsChange && composerSubmenuId === 'skills' && (
                    <div
                      {...menu.getSubmenuPanelProps({
                        style: {
                          '--cascading-menu-submenu-width': 'var(--chat-input-menu-skill-width)',
                        } as React.CSSProperties,
                      })}
                    >
                      <div className={menu.classes.header}>
                        {t('chat.composerSkillCount', { count: availableSkills.length })}
                      </div>
                      <div className={menu.classes.sectionList}>
                        {availableSkills.map((skill) => {
                          const selected = selectedSkillIdSet.has(skill.id)

                          return (
                            <button
                              type="button"
                              key={skill.id}
                              className={menu.classes.item}
                              data-skill-item="true"
                              data-selected={selected ? 'true' : undefined}
                              title={skill.description || skill.label}
                              onClick={() => updateSelectedSkill(skill.id, !selected)}
                              disabled={disabled}
                            >
                              <span className={menu.classes.icon}>
                                <FileCodeIcon size={13} weight="fill" />
                              </span>
                              <span className={menu.classes.itemLabel}>{skill.label}</span>
                              {selected && <CheckIcon size={10} className={menu.classes.check} />}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {onPromptFeaturesChange && composerSubmenuId === 'plugins' && (
                    <div
                      {...menu.getSubmenuPanelProps({
                        className: composerOfficeDetailOpen
                          ? menu.classes.allowOverflowPanel
                          : undefined,
                      })}
                    >
                      <div className={menu.classes.header}>{t('chat.composerPluginCount')}</div>
                      {ChatPromptFeatureOptions.map((option) => {
                        const Icon = option.icon
                        const selected =
                          option.id === 'office'
                            ? hasOfficeFeatureSelected
                            : selectedPromptFeatures.has(option.id)

                        return (
                          <button
                            type="button"
                            key={option.id}
                            className={menu.classes.item}
                            data-plugin-id={option.id}
                            data-selected={selected ? 'true' : undefined}
                            onPointerEnter={() =>
                              setComposerOfficeDetailOpen(option.id === 'office')
                            }
                            onClick={() => handleTogglePluginFeature(option.id)}
                            disabled={disabled}
                          >
                            <span className={menu.classes.icon}>
                              <Icon size={14} weight="fill" />
                            </span>
                            <span className={menu.classes.itemLabel}>{t(option.labelKey)}</span>
                            {selected && <CheckIcon size={11} className={menu.classes.check} />}
                            {option.id === 'office' && (
                              <CaretRightIcon size={12} className={menu.classes.disclosure} />
                            )}
                          </button>
                        )
                      })}
                      {composerOfficeDetailOpen && (
                        <div
                          {...menu.getSubmenuPanelProps({
                            className: menu.classes.nestedSubmenuPanel,
                            style: {
                              '--cascading-menu-submenu-width': '11rem',
                            } as React.CSSProperties,
                          })}
                        >
                          <div className={menu.classes.header}>
                            {t('chat.composerPluginOfficeIncludes')}
                          </div>
                          <div className={menu.classes.sectionList}>
                            {OfficePromptFeatureOptions.map((option) => {
                              const Icon = option.icon
                              const selected = option.featureIds.some((featureId) =>
                                selectedPromptFeatures.has(featureId)
                              )
                              const selectedViaAll = selectedPromptFeatures.has('office')
                              const active = selected || selectedViaAll

                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  className={menu.classes.item}
                                  data-plugin-id={option.id}
                                  data-selected={active ? 'true' : undefined}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    updatePromptFeatureGroup(option, selectedViaAll || !selected)
                                  }}
                                  disabled={disabled}
                                >
                                  <span className={menu.classes.icon}>
                                    <Icon size={13} weight="fill" />
                                  </span>
                                  <span className={menu.classes.itemLabel}>
                                    {t(option.labelKey)}
                                  </span>
                                  {active && <CheckIcon size={10} className={menu.classes.check} />}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </CascadingMenu>
          ) : onFilesChange ? (
            <IconButton
              label={t('chat.attachFile')}
              size="icon"
              onClick={handleSelectFiles}
              disabled={disabled}
              className={styles.attachButton}
            >
              <PlusIcon size={16} weight="bold" />
            </IconButton>
          ) : null}
          {leftActions}
          {bottomSlot}
        </Inline>

        <Inline className={styles.toolbarRight} gap="sm">
          {rightActions}
          {showVoiceInput && (
            <IconButton
              label={voiceInputLabel}
              title={voiceInputTitle}
              size="icon"
              onClick={handleToggleVoiceInput}
              disabled={voiceInputDisabled}
              aria-pressed={isVoiceListening}
              className={cx('voiceButton', isVoiceListening && 'listening')}
            >
              {voiceInputSupported ? (
                <MicrophoneIcon size={17} weight={isVoiceListening ? 'fill' : 'regular'} />
              ) : (
                <MicrophoneSlashIcon size={17} />
              )}
            </IconButton>
          )}
          {!hideSubmit && !isStreaming && (
            <Button
              type="button"
              size="icon"
              title={sendButtonTitle}
              aria-label={sendButtonTitle}
              onClick={() => {
                void requestSend()
              }}
              disabled={!canSend}
              className={cx(
                'sendButton',
                isSubmitting ? 'submitting' : canSend ? 'active' : 'disabled'
              )}
            >
              {isSubmitting ? (
                <SpinnerGapIcon size={16} className={styles.spinIcon} />
              ) : value.isBlank && !files.length ? (
                <PaperPlaneRightIcon size={16} weight="fill" />
              ) : (
                <ArrowUpIcon size={16} weight="bold" />
              )}
            </Button>
          )}
          {!hideSubmit && isStreaming && onStop && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={onStop}
              className={styles.stopButton}
            >
              <StopIcon size={16} weight="fill" />
            </Button>
          )}
        </Inline>
      </Inline>

      <ImagePreviewDialog
        items={previewItems}
        openIndex={previewOpenIndex}
        onOpenIndexChange={setPreviewOpenIndex}
      />
    </Stack>
  )
}
