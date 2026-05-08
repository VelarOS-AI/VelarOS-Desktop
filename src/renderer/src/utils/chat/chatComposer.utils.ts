import type {
  AppLocale,
  ChatAttachmentMeta,
  ChatMessage,
  ContentBlock,
  SerializedImageAttachment,
  SerializedMessage,
} from '@shared/types'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import type { ChatComposerSubmission } from '@/hooks/chat/runtime/models/chatTypes'

const TEXT_MIME_PREFIXES = ['text/']
const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'js',
  'jsx',
  'ts',
  'tsx',
  'css',
  'html',
  'xml',
  'yml',
  'yaml',
  'csv',
  'log',
  'py',
  'java',
  'go',
  'rs',
  'sh',
  'sql',
])

const MAX_ATTACHMENT_CHARS = 8000

export function getChatMessageComposerDraftText(message: ChatMessage | null | undefined): string {
  if (!message || message.role !== 'user') {
    return ''
  }

  return message.blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text.trimEnd())
    .filter((text) => !text.isBlank)
    .join('\n\n')
    .trim()
}

export function getChatMessageComposerRestorableAttachments(
  message: ChatMessage | null | undefined
): ChatAttachmentMeta[] {
  if (!message || message.role !== 'user') {
    return []
  }

  return (message.attachments ?? []).filter((attachment) => !!attachment.path?.trim())
}

function translate(
  locale: AppLocale,
  key: Parameters<typeof readMessage>[1],
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isTextFile(file: File): boolean {
  if (TEXT_MIME_PREFIXES.some((prefix) => file.type.startsWith(prefix))) {
    return true
  }

  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  return TEXT_EXTENSIONS.has(extension)
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/')
}

function getLocalFilePath(file: File): string | null {
  const path = (file as { path?: unknown }).path
  return typeof path === 'string' && !path.trim().isBlank ? path.trim() : null
}

function getAttachmentId(file: File, index: number): string {
  const randomId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

  return `${index}-${randomId}-${file.name}`
}

async function fileToBase64(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer()
  const bytes = new Uint8Array(arrayBuffer)
  let binary = ''

  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })

  return btoa(binary)
}

async function buildAttachmentSection(file: File, locale: AppLocale): Promise<string> {
  const meta = `${file.name} (${file.type || 'unknown'}, ${formatFileSize(file.size)})`

  if (!isTextFile(file)) {
    return translate(locale, 'composer.fileLabel', { meta })
  }

  const text = await file.text()
  const trimmed = text.slice(0, MAX_ATTACHMENT_CHARS)
  const suffix = text.length > MAX_ATTACHMENT_CHARS ? '\n…' : ''

  return [
    translate(locale, 'composer.fileLabel', { meta }),
    '```text',
    `${trimmed}${suffix}`,
    '```',
  ].join('\n')
}

async function buildSerializedImageAttachments(
  files: File[],
  metas: ChatAttachmentMeta[]
): Promise<SerializedImageAttachment[]> {
  const imageMetaByName = new Map(metas.map((meta) => [meta.name, meta]))

  return Promise.all(
    files.filter(isImageFile).map(async (file) => {
      const meta =
        metas.find(
          (item) =>
            item.name === file.name &&
            item.size === file.size &&
            item.mediaType === file.type &&
            item.kind === 'image'
        ) ?? imageMetaByName.get(file.name)

      return {
        id: meta?.id ?? getAttachmentId(file, 0),
        kind: 'image' as const,
        filename: file.name,
        mediaType: file.type || 'image/png',
        data: await fileToBase64(file),
        size: file.size,
      }
    })
  )
}

function buildAttachmentMetas(files: File[]): ChatAttachmentMeta[] {
  return files.map((file, index) => ({
    id: getAttachmentId(file, index),
    kind: isImageFile(file) ? 'image' : 'file',
    name: file.name,
    mediaType: file.type || 'application/octet-stream',
    size: file.size,
    path: getLocalFilePath(file) ?? undefined,
    lastModified: Number.isFinite(file.lastModified) ? file.lastModified : undefined,
  }))
}

function buildSummary(input: string, attachments: ChatAttachmentMeta[]): string {
  if (!input.isBlank) {
    return input.truncate(160)
  }

  if (!attachments.length) {
    return ''
  }

  return attachments
    .map((attachment) => attachment.name)
    .join(', ')
    .truncate(160)
}

export async function buildComposerMessage(
  input: string,
  files: File[],
  locale: AppLocale
): Promise<ChatComposerSubmission> {
  const normalizedInput = input.trim()
  const attachments = buildAttachmentMetas(files)
  const imageAttachments = await buildSerializedImageAttachments(files, attachments)

  let messageText = normalizedInput

  if (files.length) {
    const attachmentSections = await Promise.all(
      files.map((file) => buildAttachmentSection(file, locale))
    )
    const segments = [translate(locale, 'composer.attachmentsLabel'), ...attachmentSections]

    if (!normalizedInput.isBlank) {
      segments.push(translate(locale, 'composer.userNoteLabel', { input: normalizedInput }))
    }

    messageText = segments.join('\n\n')
  }

  return {
    displayText: normalizedInput,
    summary: buildSummary(normalizedInput, attachments),
    attachments,
    serialized: {
      role: 'user',
      textBlocks: messageText.isBlank ? [] : [messageText],
      imageAttachments,
      toolCalls: [],
    } satisfies SerializedMessage,
  }
}
