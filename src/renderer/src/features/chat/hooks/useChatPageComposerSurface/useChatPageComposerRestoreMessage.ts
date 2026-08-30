import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isEmpty, Log } from '@velaros-ai/core'

import { readLocalAttachmentFile } from '@hooks/chat/runtime/ipc/chatAttachmentIpcEffects'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import type { UseMonotonicAsyncRequestResult } from '@hooks/useMonotonicAsyncRequest'
import {
  createChatComposerAttachmentReferenceFile,
  createChatComposerEmbeddedImageFile,
  getChatMessageComposerDraftText,
  getChatMessageComposerRestorableAttachments,
} from '@utils/chat/chatComposer.utils'

const log = Log.tag('chat-page-composer-restore-message')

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
      if (!message || !isConversationTurnInputMessage(message)) return

      const text = getChatMessageComposerDraftText(message)
      const restorableAttachments = getChatMessageComposerRestorableAttachments(message)
      composerDraftLatest.current.replaceWithPrompt(text)

      if (!restorableAttachments.length) return

      const restoredFiles = (
        await Promise.all(
          restorableAttachments.map(async ({ attachment, serializedImage }) => {
            if (serializedImage) {
              return createChatComposerEmbeddedImageFile(attachment, serializedImage)
            }
            if (attachment.kind !== 'image') {
              return createChatComposerAttachmentReferenceFile(attachment)
            }

            try {
              const restored = await readLocalAttachmentFile(sessionId, attachment)
              return restored?.file ?? null
            } catch (error) {
              log.debug('恢复消息附件文件失败，跳过该附件', {
                sessionId,
                path: attachment.path,
                error: String(error),
              })
              return null
            }
          })
        )
      ).filter((file): file is File => !!file)

      if (isEmpty(restoredFiles) || !isActive(generation)) return

      composerDraftLatest.current.setFiles(restoredFiles)
    } finally {
      completeIfActive(generation)
    }
  })
}
