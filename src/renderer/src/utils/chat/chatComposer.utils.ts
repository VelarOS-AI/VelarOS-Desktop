import type {
  AppLocale,
  ChatAttachmentMeta,
  SerializedImageAttachment,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isPresent, optionalWhen, truncate } from '@velaros-ai/core'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import { mergeChatInputFiles, normalizeIncomingFile } from '@velaros-ai/ui/conversation/composer'

import type { ChatComposerSubmission, ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n'

import {
  type ChatVirtualPasteReference,
  formatVirtualPasteReferencesForMessage,
} from './chatVirtualPasteReferences'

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

export function getChatMessageComposerDraftText(message: ChatMessage | undefined): string {
  if (!message || !isConversationTurnInputMessage(message)) return ''

  const textBlocks: string[] = []

  for (const block of message.blocks) {
    if (block.type !== 'text') continue

    const text = block.text.trimEnd()
    if (isBlank(text)) continue

    textBlocks.push(text)
  }

  return textBlocks.join('\n\n').trim()
}

export function getChatMessageComposerRestorableAttachments(
  message: ChatMessage | undefined
): ChatMessageComposerRestorableAttachment[] {
  if (!message || !isConversationTurnInputMessage(message)) return []

  const serializedImages = message.serialized?.imageAttachments ?? []
  const serializedImageById = new Map(serializedImages.map((image) => [image.id, image]))
  const matchedImageIds = new Set<string>()
  const restorable = (message.attachments ?? []).flatMap((attachment) => {
    const serializedImage =
      serializedImageById.get(attachment.id) ??
      serializedImages.find(
        (image) =>
          image.filename === attachment.name &&
          image.mediaType === attachment.mediaType &&
          image.size === attachment.size
      )

    if (serializedImage) matchedImageIds.add(serializedImage.id)
    if (!attachment.path?.trim() && !serializedImage) return []

    return [{ attachment, serializedImage }]
  })

  for (const image of serializedImages) {
    if (matchedImageIds.has(image.id)) continue
    restorable.push({
      attachment: {
        id: image.id,
        kind: 'image',
        name: image.filename,
        mediaType: image.mediaType,
        size: image.size,
      },
      serializedImage: image,
    })
  }

  return restorable
}

interface ChatMessageComposerRestorableAttachment {
  attachment: ChatAttachmentMeta
  serializedImage?: SerializedImageAttachment
}

function defineRestoredFilePath(file: File, path: LooseOptional<string>): void {
  const normalizedPath = path?.trim()
  if (!normalizedPath) return

  Object.defineProperty(file, 'path', {
    configurable: true,
    value: normalizedPath,
  })
}

/**
 * 非图片附件在模型请求里只使用名称、类型、大小与本地路径，不需要把原文件整份读进 renderer。
 * 回退时恢复一个轻量引用 File，避免几百 MB 的安装包/视频把 UI 进程内存打满。
 */
export function createChatComposerAttachmentReferenceFile(attachment: ChatAttachmentMeta): File {
  const file = new File([], attachment.name, {
    type: attachment.mediaType,
    lastModified: attachment.lastModified,
  })
  Object.defineProperty(file, 'size', {
    configurable: true,
    value: attachment.size,
  })
  defineRestoredFilePath(file, attachment.path)
  return file
}

function decodeBase64Bytes(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/** 图片原始字节已经随 user serialized payload 持久化，回退优先直接使用这份载荷。 */
export function createChatComposerEmbeddedImageFile(
  attachment: ChatAttachmentMeta,
  image: SerializedImageAttachment
): File {
  const bytes = decodeBase64Bytes(image.data)
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  const file = new File([buffer], image.filename || attachment.name, {
    type: image.mediaType || attachment.mediaType,
    lastModified: attachment.lastModified,
  })
  defineRestoredFilePath(file, attachment.path)
  return file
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
  } catch {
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
  const attachmentPathByIndex = attachments.map((attachment) => attachment.path ?? null)
  const imageAttachments = await buildSerializedImageAttachments(files, attachments)

  let messageText = normalizedInput

  if (!isEmpty(files)) {
    const segments = [translateMessage(locale, 'composer.attachmentsLabel')]
    for (const [index, file] of files.entries()) {
      segments.push(buildAttachmentSection(file, locale, attachmentPathByIndex[index] ?? null))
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
