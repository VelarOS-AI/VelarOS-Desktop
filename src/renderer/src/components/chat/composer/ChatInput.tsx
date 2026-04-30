import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpIcon,
  ImageIcon,
  PaperPlaneRightIcon,
  PlusIcon,
  SpinnerGapIcon,
  StopIcon,
  XIcon,
} from '@phosphor-icons/react'
import {
  Button,
  FileTypeIcon,
  IconButton,
  ImagePreviewDialog,
  Inline,
  Stack,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n'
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
  onValueChange: (value: string) => void
  onFilesChange?: (files: File[]) => void
  onSend: () => void | Promise<void>
  onStop?: () => void
}

interface ChatInputProps {
  control: ChatInputControl
}

const cx = StyleUtils.bindCx(styles)
const InsertDraftEventName = 'velaros:insert-chat-draft'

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
export function ChatInput({ control }: ChatInputProps): React.ReactElement {
  const { t } = useI18n()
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
    onValueChange,
    onFilesChange,
    onSend,
    onStop,
  } = control
  const isComposing = useRef(false)
  const dragDepthRef = useRef(0)
  const textareaRef = useAutoResize(value)
  useAutoFocus(textareaRef)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragActive, setIsDragActive] = useState(false)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<number | null>(null)
  const canAcceptFiles = !!onFilesChange && !disabled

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

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (isComposing.current) return
    if (!hideSubmit && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!disabled && !isStreaming && (!value.isBlank || !!files.length)) void onSend()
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

  const canSend = !hideSubmit && !disabled && !isStreaming && (!value.isBlank || !!files.length)
  const imageSourceFiles = useMemo(
    () => files.filter((file) => file.type.startsWith('image/')),
    [files]
  )
  const indexedFiles = files.map((file, index) => ({ file, index }))
  const imageFiles = indexedFiles.filter(({ file }) => file.type.startsWith('image/'))
  const otherFiles = indexedFiles.filter(({ file }) => !file.type.startsWith('image/'))
  const [imagePreviewUrls, setImagePreviewUrls] = useState<string[]>([])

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
      className={cx('root', isDragActive && 'dragActive')}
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
          rows={2}
          className={styles.textarea}
        />
      </div>

      <Inline className={styles.toolbar} justify="between">
        <Inline className={styles.toolbarLeft} gap="sm">
          {onFilesChange && (
            <>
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
              <IconButton
                label={t('chat.attachFile')}
                size="icon"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled}
                className={styles.attachButton}
              >
                <PlusIcon size={18} weight="bold" />
              </IconButton>
            </>
          )}
          {leftActions}
          {bottomSlot}
        </Inline>

        <Inline className={styles.toolbarRight} gap="sm">
          {rightActions}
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
