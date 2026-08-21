import type {
  AppLocale,
  ChatAttachmentMeta,
  SerializedImageAttachment,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty,isPresent, optionalWhen, truncate } from '@velaros-ai/core'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'

import type {
  ChatComposerSubmission,
  ChatMessage,
} from '@hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n'

import {
  type ChatVirtualPasteReference,
  formatVirtualPasteReferencesForMessage,
} from './chatVirtualPasteReferences'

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
): ChatAttachmentMeta[] {
  if (!message || !isConversationTurnInputMessage(message)) return []

  return (message.attachments ?? []).filter((attachment) => !!attachment.path?.trim())
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/')
}

function getLocalFilePath(file: File): Nullable<string> {
  return readStringScalar((file as File & { path?: unknown }).path)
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

function buildAttachmentMetaText(file: File): string {
  const path = getLocalFilePath(file)
  const parts = [file.type || 'unknown', formatFileSize(file.size)]
  if (path) {
    parts.push(`path: ${path}`)
  }

  return `${file.name} (${parts.join(', ')})`
}

function buildAttachmentSection(file: File, locale: AppLocale): string {
  return translateMessage(locale, 'composer.fileLabel', {
    meta: buildAttachmentMetaText(file),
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

function buildAttachmentMetas(files: File[]): ChatAttachmentMeta[] {
  return files.map((file, index) => {
    const entry: ChatAttachmentMeta = {
      id: getAttachmentId(file, index),
      kind: isImageFile(file) ? 'image' : 'file',
      name: file.name,
      mediaType: file.type || 'application/octet-stream',
      size: file.size,
      lastModified: optionalWhen(Number.isFinite(file.lastModified), file.lastModified),
    }
    const path = getLocalFilePath(file)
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
  virtualPasteReferences: readonly ChatVirtualPasteReference[] = []
): Promise<ChatComposerSubmission> {
  const normalizedInput = formatVirtualPasteReferencesForMessage({
    text: input,
    references: virtualPasteReferences,
    locale,
  }).trim()
  const attachments = buildAttachmentMetas(files)
  const imageAttachments = await buildSerializedImageAttachments(files, attachments)

  let messageText = normalizedInput

  if (!isEmpty(files)) {
    const segments = [translateMessage(locale, 'composer.attachmentsLabel')]
    for (const file of files) {
      segments.push(buildAttachmentSection(file, locale))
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
