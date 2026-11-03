import type {
  AppLocale,
  ChatAttachmentMeta,
  SerializedImageAttachment,
  SerializedMessage,
} from '@velaros/ipc/protocol'

import {
  isBlank,
  isEmpty,
  isPresent,
  Log,
  optionalWhen,
  toNullable,
  truncate,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'
import { mergeChatInputFiles, normalizeIncomingFile } from '@velaros-ai/ui/conversation/composer'

import type { ChatComposerSubmission } from '@/hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n/core/i18n.shared'

import {
  type ChatVirtualPasteReference,
  formatVirtualPasteReferencesForMessage,
} from './chatVirtualPasteReferences'

const log = Log.tag('chat-composer-utils')

/** 与 ChatInput 的文件选择/粘贴入口保持同一套标准化、顺序与去重语义。 */
export function mergeChatComposerFiles(
  currentFiles: File[],
  incomingFiles: Iterable<File>
): File[] {
  const normalizedFiles = Array.from(incomingFiles, (file, index) =>
    normalizeIncomingFile(file, index)
  )
  return mergeChatInputFiles(currentFiles, normalizedFiles)
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/')
}

function getLocalFilePath(file: File, resolveFilePath?: (file: File) => string): Nullable<string> {
  const legacyPath = readStringScalar((file as File & { path?: unknown }).path)
  if (legacyPath) return legacyPath
  if (!resolveFilePath) return null

  try {
    return readStringScalar(resolveFilePath(file))
  } catch (error) {
    log.warn('读取附件本地路径失败，按没有本地路径处理', {
      fileName: file.name,
      error: AppError.getMessage(error),
    })
    return null
  }
}

function getAttachmentId(file: File, index: number): string {
  const randomId =
    crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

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

function buildAttachmentMetaText(file: File, path: Nullable<string>): string {
  const parts = [file.type || 'unknown', formatFileSize(file.size)]
  if (path) {
    parts.push(`path: ${path}`)
  }

  return `${file.name} (${parts.join(', ')})`
}

function buildAttachmentSection(file: File, locale: AppLocale, path: Nullable<string>): string {
  return translateMessage(locale, 'composer.fileLabel', {
    meta: buildAttachmentMetaText(file, path),
  })
}

async function buildSerializedImageAttachments(
  files: File[],
  metas: ChatAttachmentMeta[]
): Promise<SerializedImageAttachment[]> {
  const imageMetaByName = new Map<string, ChatAttachmentMeta>()
  for (const meta of metas) {
    imageMetaByName.set(meta.name, meta)
  }
  const imageAttachmentTasks: Array<Promise<SerializedImageAttachment>> = []

  for (const file of files) {
    if (!isImageFile(file)) continue

    imageAttachmentTasks.push(
      (async () => {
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
      })()
    )
  }

  return Promise.all(imageAttachmentTasks)
}

function buildAttachmentMetas(
  files: File[],
  resolveFilePath?: (file: File) => string
): ChatAttachmentMeta[] {
  return files.map((file, index) => {
    const entry: ChatAttachmentMeta = {
      id: getAttachmentId(file, index),
      kind: isImageFile(file) ? 'image' : 'file',
      name: file.name,
      mediaType: file.type || 'application/octet-stream',
      size: file.size,
      lastModified: optionalWhen(Number.isFinite(file.lastModified), file.lastModified),
    }
    const path = getLocalFilePath(file, resolveFilePath)
    if (isPresent(path)) {
      entry.path = path
    }
    return entry
  })
}

function buildSummary(input: string, attachments: ChatAttachmentMeta[]): string {
  if (!isBlank(input)) return truncate(input, 160)

  if (isEmpty(attachments)) return ''

  let summary = ''
  for (const attachment of attachments) {
    summary = summary ? `${summary}, ${attachment.name}` : attachment.name
  }

  return truncate(summary, 160)
}

export async function buildComposerMessage(
  input: string,
  files: File[],
  locale: AppLocale,
  virtualPasteReferences: readonly ChatVirtualPasteReference[] = [],
  options: { resolveFilePath?: (file: File) => string } = {}
): Promise<ChatComposerSubmission> {
  const normalizedInput = formatVirtualPasteReferencesForMessage({
    text: input,
    references: virtualPasteReferences,
    locale,
  }).trim()
  const attachments = buildAttachmentMetas(files, options.resolveFilePath)
  const attachmentPathByIndex = attachments.map((attachment) => toNullable(attachment.path))
  const imageAttachments = await buildSerializedImageAttachments(files, attachments)

  let messageText = normalizedInput

  if (!isEmpty(files)) {
    const segments = [translateMessage(locale, 'composer.attachmentsLabel')]
    for (const [index, file] of files.entries()) {
      segments.push(buildAttachmentSection(file, locale, toNullable(attachmentPathByIndex[index])))
    }

    if (!isBlank(normalizedInput)) {
      segments.push(translateMessage(locale, 'composer.userNoteLabel', { input: normalizedInput }))
    }

    messageText = segments.join('\n\n')
  }

  return {
    displayText: normalizedInput,
    summary: buildSummary(normalizedInput, attachments),
    attachments,
    serialized: {
      role: 'user',
      textBlocks: isBlank(messageText) ? [] : [messageText],
      imageAttachments,
      toolCalls: [],
    } satisfies SerializedMessage,
  }
}
