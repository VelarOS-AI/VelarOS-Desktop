import { UserImageLimits } from '@velaros-ai/velaros/kernel'

import { type MessageKey } from '@/i18n/messages/index'

const ChatComposerInputMaxChars = 60_000
export const ChatComposerInlineFileMaxBytes = (UserImageLimits.imageBytes / 4) * 3

type ChatComposerLimitViolation =
  | {
      kind: 'input'
      actualChars: number
      maxChars: number
    }
  | {
      kind: 'image-file'
      fileName: string
      actualBytes: number
      maxBytes: number
    }
  | {
      kind: 'image-count'
      max: number
    }
  | {
      kind: 'image-total'
      actualBytes: number
      maxBytes: number
    }

interface ChatComposerDraftLimitInput {
  input: string
  files: readonly File[]
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function clampChatComposerInput(input: string): {
  value: string
  truncated: boolean
} {
  if (input.length <= ChatComposerInputMaxChars) return { value: input, truncated: false }

  return {
    value: input.slice(0, ChatComposerInputMaxChars),
    truncated: true,
  }
}

function isChatComposerImageFile(file: File): boolean {
  return file.type.startsWith('image/')
}

function getImageAttachmentLimitViolation(
  files: readonly File[]
): Nullable<ChatComposerLimitViolation> {
  let totalBytes = 0
  let count = 0
  for (const file of files) {
    if (!isChatComposerImageFile(file)) {
      continue
    }

    if (file.size > ChatComposerInlineFileMaxBytes)
      return {
        kind: 'image-file',
        fileName: file.name,
        actualBytes: file.size,
        maxBytes: ChatComposerInlineFileMaxBytes,
      }

    if (++count > UserImageLimits.count) return { kind: 'image-count', max: UserImageLimits.count }
    totalBytes += Math.ceil(file.size / 3) * 4

    if (totalBytes > UserImageLimits.totalBytes)
      return {
        kind: 'image-total',
        actualBytes: totalBytes,
        maxBytes: UserImageLimits.totalBytes,
      }
  }

  return null
}

export function getChatComposerDraftLimitViolation({
  input,
  files,
}: ChatComposerDraftLimitInput): Nullable<ChatComposerLimitViolation> {
  const normalizedInput = input.trim()

  if (normalizedInput.length > ChatComposerInputMaxChars)
    return {
      kind: 'input',
      actualChars: normalizedInput.length,
      maxChars: ChatComposerInputMaxChars,
    }

  const attachmentViolation = getImageAttachmentLimitViolation(files)
  if (attachmentViolation) return attachmentViolation

  return null
}

export function formatChatComposerLimitViolation(
  violation: ChatComposerLimitViolation,
  t: Translate
): string {
  switch (violation.kind) {
    case 'input':
      return t('chat.composerInputTooLong', {
        count: violation.actualChars,
        max: violation.maxChars,
      })
    case 'image-file':
      return t('chat.composerImageTooLarge', {
        name: violation.fileName,
        size: formatByteSize(violation.actualBytes),
        max: formatByteSize(violation.maxBytes),
      })
    case 'image-total':
      return t('chat.composerImagesTooLarge', {
        size: formatByteSize(violation.actualBytes),
        max: formatByteSize(violation.maxBytes),
      })
    case 'image-count':
      return t('chat.composerImageCountLimit', { max: violation.max })
  }
}
