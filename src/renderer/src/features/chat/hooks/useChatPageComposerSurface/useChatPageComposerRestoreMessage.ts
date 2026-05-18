import { Result } from '@shared/result'
import type { ChatAttachmentMeta, ChatMessage } from '@shared/types'
import { useMemoizedFn } from '@hooks/generic'
import type { UseMonotonicAsyncRequestResult } from '@hooks/useMonotonicAsyncRequest'
import {
  getChatMessageComposerDraftText,
  getChatMessageComposerRestorableAttachments,
} from '@utils/chat/chatComposer.utils'
import { rendererIpc } from '@/ipc'

const log = Log.tag('chat-page-composer-restore-message')

async function restoreComposerAttachmentFile(
  sessionId: string,
  attachment: ChatAttachmentMeta
): Promise<Nullable<File>> {
  const path = attachment.path?.trim()

  if (!path) {
    return null
  }

  try {
    const result = Result.unwrap(
      await rendererIpc.chat.readLocalAttachmentFile({
        sessionId,
        path,
        name: attachment.name,
        mediaType: attachment.mediaType,
        expectedSize: attachment.size,
        expectedLastModified: attachment.lastModified,
      })
    )

    const fileBuffer = new ArrayBuffer(result.data.byteLength)
    new Uint8Array(fileBuffer).set(result.data)

    const file = new File([fileBuffer], result.name, {
      type: result.mediaType,
      lastModified: Math.round(result.lastModified),
    })

    Object.defineProperty(file, 'path', {
      configurable: true,
      value: result.path,
    })

    return file
  } catch (error) {
    log.debug('恢复消息附件文件失败，跳过该附件', {
      sessionId,
      path,
      error: String(error),
    })
    return null
  }
}

interface ComposerDraftLike {
  replaceWithPrompt: (text: string) => void
  setFiles: (files: File[]) => void
}

interface UseChatPageComposerRestoreMessageParams {
  sessionId: string
  composerDraftLatest: { current: ComposerDraftLike }
  monotonic: Pick<UseMonotonicAsyncRequestResult, 'start' | 'completeIfActive' | 'isActive'>
}

export function useChatPageComposerRestoreMessage({
  sessionId,
  composerDraftLatest,
  monotonic,
}: UseChatPageComposerRestoreMessageParams): (message: Nullable<ChatMessage>) => Promise<void> {
  const { start, completeIfActive, isActive } = monotonic

  return useMemoizedFn(async (message: Nullable<ChatMessage>): Promise<void> => {
    const generation = start()

    try {
      if (!message || message.role !== 'user') {
        return
      }

      const text = getChatMessageComposerDraftText(message)
      const restorableAttachments = getChatMessageComposerRestorableAttachments(message)
      composerDraftLatest.current.replaceWithPrompt(text)

      if (!restorableAttachments.length) {
        return
      }

      const restoredFiles = (
        await Promise.all(
          restorableAttachments.map((attachment) =>
            restoreComposerAttachmentFile(sessionId, attachment)
          )
        )
      ).filter((file): file is File => !!file)

      if (restoredFiles.isEmpty || !isActive(generation)) {
        return
      }

      composerDraftLatest.current.setFiles(restoredFiles)
    } finally {
      completeIfActive(generation)
    }
  })
}
