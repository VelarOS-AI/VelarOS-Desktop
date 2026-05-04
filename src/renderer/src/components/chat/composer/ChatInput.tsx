import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpIcon,
  BrowserIcon,
  CaretRightIcon,
  ChartBarIcon,
  CheckIcon,
  FileCodeIcon,
  FileDocIcon,
  FilePdfIcon,
  FilePptIcon,
  FileXlsIcon,
  ImageIcon,
  ListChecksIcon,
  MicrophoneIcon,
  MicrophoneSlashIcon,
  PaperclipIcon,
  PaperPlaneRightIcon,
  PlusIcon,
  PuzzlePieceIcon,
  SpinnerGapIcon,
  StopIcon,
  XIcon,
} from '@phosphor-icons/react'
import { Result } from '@shared/result'
import type { ChatPromptFeatureId } from '@shared/types'
import {
  Button,
  FileTypeIcon,
  IconButton,
  ImagePreviewDialog,
  Inline,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Stack,
  Switch,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useAutoResize } from '@/hooks/ui/useAutoResize'
import { useAutoFocus } from '@/hooks/ui/useAutoFocus'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ChatInput.module.css'

export interface ChatInputControl {
  value: string
  files: File[]
  placeholder?: string
  disabled?: boolean
  isStreaming?: boolean
  hideSubmit?: boolean
  leftActions?: React.ReactNode
  rightActions?: React.ReactNode
  bottomSlot?: React.ReactNode
  promptFeatures?: ChatPromptFeatureId[]
  availableSkills?: ChatInputSkillOption[]
  selectedSkillIds?: string[]
  onValueChange: (value: string) => void
  onFilesChange?: (files: File[]) => void
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
  onSelectedSkillIdsChange?: (skillIds: string[]) => void
  onSend: (draft?: ChatInputSendDraft) => void | Promise<void>
  onStop?: () => void
}

interface ChatInputProps {
  control: ChatInputControl
  density?: 'default' | 'compact'
}

export interface ChatInputSendDraft {
  value?: string
  files?: File[]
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

export interface ChatInputSkillOption {
  id: string
  label: string
  description?: string
}

const cx = StyleUtils.bindCx(styles)
const InsertDraftEventName = 'velaros:insert-chat-draft'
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
const ComposerPluginCloseDelayMs = 220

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
  const {
    value,
    files,
    placeholder = t('chat.placeholder'),
    disabled = false,
    isStreaming = false,
    hideSubmit = false,
    leftActions,
    rightActions,
    bottomSlot,
    promptFeatures = [],
    availableSkills = [],
    selectedSkillIds = [],
    onValueChange,
    onFilesChange,
    onPromptFeaturesChange,
    onSelectedSkillIdsChange,
    onSend,
    onStop,
  } = control
  const isComposing = useRef(false)
  const dragDepthRef = useRef(0)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const valueRef = useRef(value)
  const filesRef = useRef(files)
  const onValueChangeRef = useRef(onValueChange)
  const onSendRef = useRef(onSend)
  const disabledRef = useRef(disabled)
  const isStreamingRef = useRef(isStreaming)
  const hideSubmitRef = useRef(hideSubmit)
  const voiceBaseValueRef = useRef(value)
  const isCompact = density === 'compact'
  const textareaRef = useAutoResize(value, { maxHeight: isCompact ? 104 : undefined })
  useAutoFocus(textareaRef)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const composerMenuAnchorRef = useRef<HTMLSpanElement>(null)
  const composerPluginCloseTimerRef = useRef<number | null>(null)
  const [isDragActive, setIsDragActive] = useState(false)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<number | null>(null)
  const [composerMenuOpen, setComposerMenuOpen] = useState(false)
  const [composerPluginMenuOpen, setComposerPluginMenuOpen] = useState(false)
  const [composerOfficeDetailOpen, setComposerOfficeDetailOpen] = useState(false)
  const [composerSkillMenuOpen, setComposerSkillMenuOpen] = useState(false)
  const [isVoiceListening, setIsVoiceListening] = useState(false)
  const [voiceInputError, setVoiceInputError] = useState<string | null>(null)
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

    onFilesChange(mergeChatInputFiles(files, normalizedFiles))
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

  function sendVoiceDraft(nextValue: string): void {
    if (disabledRef.current || isStreamingRef.current || hideSubmitRef.current) {
      return
    }

    const nextFiles = filesRef.current

    if (nextValue.trim().isBlank && !nextFiles.length) {
      return
    }

    void onSendRef.current({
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

  async function handleOpenMicrophoneSettings(): Promise<void> {
    try {
      Result.unwrap(await window.api.openMicrophoneSettings())
    } catch (error) {
      globalMessage.error({
        title: t('chat.voiceInputSettingsOpenFailed'),
        description: error instanceof Error ? error.message : undefined,
      })
    }
  }

  function showVoiceInputError(message: string, canOpenSettings = false): void {
    setVoiceInputError(message)
    globalMessage.error({
      title: message,
      duration: canOpenSettings ? 10_000 : undefined,
      actionLabel: canOpenSettings ? t('chat.voiceInputOpenMicrophoneSettings') : undefined,
      onAction: canOpenSettings
        ? () => {
            void handleOpenMicrophoneSettings()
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
    if (!hideSubmit && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!disabled && (!value.isBlank || !!files.length)) void onSend()
    }
  }

  function handleFileSelect(fileList: FileList | null): void {
    if (!fileList || !onFilesChange) return
    appendFiles(Array.from(fileList))
  }

  function handleRemoveFile(index: number): void {
    if (!onFilesChange) return
    onFilesChange(files.filter((_, i) => i !== index))
  }

  function handleSelectFiles(): void {
    fileInputRef.current?.click()
    setComposerMenuOpenState(false)
  }

  function setComposerMenuOpenState(open: boolean): void {
    if (!open) {
      clearComposerPluginCloseTimer()
    }

    setComposerMenuOpen(open)

    if (!open) {
      setComposerPluginMenuOpen(false)
      setComposerOfficeDetailOpen(false)
      setComposerSkillMenuOpen(false)
    }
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

  function clearComposerPluginCloseTimer(): void {
    if (composerPluginCloseTimerRef.current === null) {
      return
    }

    window.clearTimeout(composerPluginCloseTimerRef.current)
    composerPluginCloseTimerRef.current = null
  }

  function scheduleComposerPluginClose(): void {
    clearComposerPluginCloseTimer()
    composerPluginCloseTimerRef.current = window.setTimeout(() => {
      setComposerPluginMenuOpen(false)
      setComposerOfficeDetailOpen(false)
      setComposerSkillMenuOpen(false)
      composerPluginCloseTimerRef.current = null
    }, ComposerPluginCloseDelayMs)
  }

  function handleComposerPrimaryPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    const target = event.target

    if (
      target instanceof Element &&
      (target.closest('[data-composer-plugin-trigger="true"]') ||
        target.closest('[data-composer-skill-trigger="true"]'))
    ) {
      clearComposerPluginCloseTimer()
      return
    }

    scheduleComposerPluginClose()
  }

  function handleComposerMenuPointerLeave(event: React.PointerEvent<HTMLDivElement>): void {
    const nextTarget = event.relatedTarget

    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
      clearComposerPluginCloseTimer()
      return
    }

    scheduleComposerPluginClose()
  }

  function isComposerMenuAnchorTarget(target: EventTarget | null): boolean {
    return target instanceof Node && !!composerMenuAnchorRef.current?.contains(target)
  }

  const canSend = !hideSubmit && !disabled && !isStreaming && (!value.isBlank || !!files.length)
  const canShowComposerMenu =
    !!onFilesChange ||
    !!onPromptFeaturesChange ||
    (!!onSelectedSkillIdsChange && !!availableSkills.length)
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
      clearComposerPluginCloseTimer()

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
      const detail = (event as CustomEvent<{ text?: unknown }>).detail
      const text = typeof detail?.text === 'string' ? detail.text : ''

      if (text.isBlank) {
        return
      }

      onValueChange(value.isBlank ? text : `${value.trimEnd()}\n\n${text}`)
      requestAnimationFrame(() => {
        textareaRef.current?.focus()
      })
    }

    window.addEventListener(InsertDraftEventName, handleInsertDraft)
    return () => window.removeEventListener(InsertDraftEventName, handleInsertDraft)
  }, [onValueChange, textareaRef, value])

  useEffect(() => {
    if (previewOpenIndex === null) {
      return
    }

    if (previewOpenIndex >= imageSourceFiles.length) {
      setPreviewOpenIndex(imageSourceFiles.length ? imageSourceFiles.length - 1 : null)
    }
  }, [imageSourceFiles.length, previewOpenIndex])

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
          onChange={(e) => onValueChange(e.target.value)}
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
            <Popover open={composerMenuOpen} onOpenChange={setComposerMenuOpenState}>
              <PopoverAnchor asChild>
                <span ref={composerMenuAnchorRef} className={styles.composerMenuAnchor}>
                  <IconButton
                    label={t('chat.composerAddMenu')}
                    size="icon"
                    disabled={disabled}
                    className={styles.attachButton}
                    onPointerDown={(event) => {
                      if (event.button !== 0) {
                        return
                      }

                      event.preventDefault()
                      setComposerMenuOpenState(!composerMenuOpen)
                    }}
                    onClick={(event) => {
                      event.preventDefault()

                      if (event.detail === 0) {
                        setComposerMenuOpenState(!composerMenuOpen)
                      }
                    }}
                  >
                    <PlusIcon size={14} weight="bold" />
                  </IconButton>
                </span>
              </PopoverAnchor>
              <PopoverContent
                className={styles.composerMenuContent}
                side="top"
                align="start"
                sideOffset={8}
                onInteractOutside={(event) => {
                  if (isComposerMenuAnchorTarget(event.target)) {
                    event.preventDefault()
                  }
                }}
                onPointerLeave={handleComposerMenuPointerLeave}
                onPointerEnter={clearComposerPluginCloseTimer}
              >
                <div
                  className={styles.composerMenuGrid}
                  onBlur={(event) => {
                    const nextFocusedElement = event.relatedTarget

                    if (
                      nextFocusedElement instanceof Node &&
                      event.currentTarget.contains(nextFocusedElement)
                    ) {
                      return
                    }

                    scheduleComposerPluginClose()
                  }}
                >
                  <div
                    className={styles.composerPrimaryMenu}
                    onPointerMove={handleComposerPrimaryPointerMove}
                  >
                    {onFilesChange && (
                      <button
                        type="button"
                        className={styles.composerMenuItem}
                        onPointerEnter={scheduleComposerPluginClose}
                        onClick={handleSelectFiles}
                        disabled={disabled}
                      >
                        <PaperclipIcon size={14} />
                        <span>{t('chat.composerAddFiles')}</span>
                      </button>
                    )}
                    {onPromptFeaturesChange && (
                      <div
                        className={cx(
                          'composerMenuItem',
                          selectedPromptFeatures.has('plan') && 'composerMenuItemSelected'
                        )}
                        onPointerEnter={scheduleComposerPluginClose}
                      >
                        <ListChecksIcon size={14} />
                        <span>{t('chat.composerPlanMode')}</span>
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
                        className={cx(
                          'composerMenuItem',
                          composerPluginMenuOpen && 'composerMenuItemActive'
                        )}
                        onPointerEnter={() => {
                          clearComposerPluginCloseTimer()
                          setComposerPluginMenuOpen(true)
                          setComposerSkillMenuOpen(false)
                        }}
                        data-composer-plugin-trigger="true"
                        disabled={disabled}
                      >
                        <PuzzlePieceIcon size={14} />
                        <span>{t('chat.composerPlugins')}</span>
                        <CaretRightIcon size={12} className={styles.composerMenuCaret} />
                      </button>
                    )}
                    {onSelectedSkillIdsChange && !!availableSkills.length && (
                      <button
                        type="button"
                        className={cx(
                          'composerMenuItem',
                          composerSkillMenuOpen && 'composerMenuItemActive'
                        )}
                        onPointerEnter={() => {
                          clearComposerPluginCloseTimer()
                          setComposerPluginMenuOpen(false)
                          setComposerOfficeDetailOpen(false)
                          setComposerSkillMenuOpen(true)
                        }}
                        data-composer-skill-trigger="true"
                        disabled={disabled}
                      >
                        <FileCodeIcon size={14} />
                        <span>{t('chat.composerSkills')}</span>
                        <CaretRightIcon size={12} className={styles.composerMenuCaret} />
                      </button>
                    )}
                  </div>

                  {onSelectedSkillIdsChange && composerSkillMenuOpen && (
                    <div
                      className={styles.composerSkillMenu}
                      onPointerEnter={clearComposerPluginCloseTimer}
                    >
                      <div className={styles.composerPluginHeader}>
                        {t('chat.composerSkillCount', { count: availableSkills.length })}
                      </div>
                      <div className={styles.composerSkillList}>
                        {availableSkills.map((skill) => {
                          const selected = selectedSkillIdSet.has(skill.id)

                          return (
                            <button
                              type="button"
                              key={skill.id}
                              className={styles.composerSkillItem}
                              data-selected={selected ? 'true' : undefined}
                              title={skill.description || skill.label}
                              onClick={() => updateSelectedSkill(skill.id, !selected)}
                              disabled={disabled}
                            >
                              <span className={styles.composerSkillIcon}>
                                <FileCodeIcon size={13} weight="fill" />
                              </span>
                              <span className={styles.composerSkillLabel}>{skill.label}</span>
                              {selected && (
                                <CheckIcon size={10} className={styles.composerSkillCheck} />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {onPromptFeaturesChange && composerPluginMenuOpen && (
                    <div
                      className={styles.composerPluginMenu}
                      onPointerEnter={clearComposerPluginCloseTimer}
                    >
                      <div className={styles.composerPluginHeader}>
                        {t('chat.composerPluginCount')}
                      </div>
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
                            className={cx('composerPluginItem', selected && 'selected')}
                            data-plugin-id={option.id}
                            onPointerEnter={() =>
                              setComposerOfficeDetailOpen(option.id === 'office')
                            }
                            onClick={() => handleTogglePluginFeature(option.id)}
                            disabled={disabled}
                          >
                            <span className={styles.composerPluginIcon}>
                              <Icon size={14} weight="fill" />
                            </span>
                            <span>{t(option.labelKey)}</span>
                            {selected && (
                              <CheckIcon size={11} className={styles.composerPluginCheck} />
                            )}
                            {option.id === 'office' && (
                              <CaretRightIcon
                                size={12}
                                className={styles.composerPluginDisclosure}
                              />
                            )}
                          </button>
                        )
                      })}
                      {composerOfficeDetailOpen && (
                        <div
                          className={styles.composerOfficeDetailMenu}
                          onPointerEnter={clearComposerPluginCloseTimer}
                        >
                          <div className={styles.composerPluginHeader}>
                            {t('chat.composerPluginOfficeIncludes')}
                          </div>
                          <div className={styles.composerOfficeDetailList}>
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
                                  className={styles.composerOfficeDetailItem}
                                  data-plugin-id={option.id}
                                  data-selected={active ? 'true' : undefined}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    updatePromptFeatureGroup(option, selectedViaAll || !selected)
                                  }}
                                  disabled={disabled}
                                >
                                  <span className={styles.composerOfficeDetailIcon}>
                                    <Icon size={13} weight="fill" />
                                  </span>
                                  <span className={styles.composerOfficeDetailLabel}>
                                    {t(option.labelKey)}
                                  </span>
                                  {active && (
                                    <CheckIcon
                                      size={10}
                                      className={styles.composerOfficeDetailCheck}
                                    />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </PopoverContent>
            </Popover>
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
          {!hideSubmit &&
            (isStreaming && onStop ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={onStop}
                className={styles.stopButton}
              >
                <StopIcon size={16} weight="fill" />
              </Button>
            ) : (
              <Button
                type="button"
                size="icon"
                onClick={() => {
                  void onSend()
                }}
                disabled={!canSend}
                className={cx('sendButton', canSend ? 'active' : 'disabled')}
              >
                {isStreaming ? (
                  <SpinnerGapIcon size={16} className={styles.spinIcon} />
                ) : value.isBlank && !files.length ? (
                  <PaperPlaneRightIcon size={16} weight="fill" />
                ) : (
                  <ArrowUpIcon size={16} weight="bold" />
                )}
              </Button>
            ))}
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
