/**
 * 思考过程翻译控制器（从 useChat Provider 拆出）：
 * 点击语义解析（显示原文/缓存/发起翻译）→ IPC 翻译 → 写回块级翻译字段并持久化。
 */
import type { AppLocale, ThinkingBlock, ThinkingDepth } from '@velaros-ai/agent/protocol'
import { isBlank } from '@velaros-ai/core'
import { resolveThinkingTranslationClick } from '@velaros-ai/ui/conversation'

import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { persistChatSessionToDiskNow } from '../useChatPersistence'

import { findThinkingTranslationTarget } from './thinkingTranslationTarget.pure'

function updateThinkingBlockInSession(
  session: ChatSession,
  messageId: string,
  blockIndex: number,
  updateBlock: (block: ThinkingBlock) => ThinkingBlock
): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    messages: session.messages.map((item) => {
      if (item.id !== messageId || item.role !== 'assistant') return item

      return {
        ...item,
        blocks: item.blocks.map((entry, index) =>
          index === blockIndex && entry.type === 'thinking' ? updateBlock(entry) : entry
        ),
      }
    }),
  }
}

function deriveSessionRunStrategy(
  _session: ChatSession,
  defaultRunStrategy: ThinkingDepth
): ThinkingDepth {
  return defaultRunStrategy
}

interface UseChatThinkingTranslationOptions {
  locale: AppLocale
  defaultRunStrategy: ThinkingDepth
}

export type TranslateThinkingBlockAction = (request: {
  messageId: string
  blockIndex: number
  text: string
}) => Promise<void>

export function useChatThinkingTranslation({
  locale,
  defaultRunStrategy,
}: UseChatThinkingTranslationOptions): TranslateThinkingBlockAction {
  return useMemoizedFn(
    async ({
      messageId,
      blockIndex,
      text,
    }: {
      messageId: string
      blockIndex: number
      text: string
    }): Promise<void> => {
      const target = findThinkingTranslationTarget(getChatState().sessions, messageId, blockIndex)
      if (!target) {
        throw new RendererError('未找到要翻译的思考过程。')
      }
      const { session, block } = target

      const sourceText = block.text.trim() || text.trim()
      if (isBlank(sourceText)) {
        throw new RendererError('没有可翻译的思考过程。')
      }

      const clickResolution = resolveThinkingTranslationClick(block, locale)
      if (clickResolution.kind === 'noop') return

      if (clickResolution.kind === 'show-original' || clickResolution.kind === 'show-cached') {
        let nextSessionForDisk: Nullable<ChatSession> = null
        updateChatSession(session.id, (current) => {
          const nextSession = updateThinkingBlockInSession(
            current,
            messageId,
            blockIndex,
            (entry) => ({
              ...entry,
              translationVisible: clickResolution.kind === 'show-cached',
            })
          )
          nextSessionForDisk = nextSession
          return nextSession
        })

        if (nextSessionForDisk) {
          persistChatSessionToDiskNow(nextSessionForDisk)
        }
        return
      }

      const translationRequest: Parameters<typeof rendererIpc.chat.translateThinking>[0] = {
        sessionId: session.id,
        messageId,
        blockIndex,
        text: clickResolution.sourceText,
        locale,
        thinkingDepth: deriveSessionRunStrategy(session, defaultRunStrategy),
      }
      if (session.selectedProvider) {
        translationRequest.provider = session.selectedProvider
      }
      if (session.selectedModel) {
        translationRequest.model = session.selectedModel
      }

      const result = await rendererIpc.chat.translateThinking(translationRequest)
      if (!result.ok) {
        throw new RendererError(result.error.message)
      }

      const translatedText = result.data.text.trim()
      if (isBlank(translatedText)) {
        throw new RendererError('模型没有返回翻译结果。')
      }

      let nextSessionForDisk: Nullable<ChatSession> = null
      updateChatSession(session.id, (current) => {
        const nextSession = updateThinkingBlockInSession(
          current,
          messageId,
          blockIndex,
          (entry) => ({
            ...entry,
            text: isBlank(entry.text.trim()) ? sourceText : entry.text,
            translatedText,
            translatedLocale: locale,
            translationVisible: true,
          })
        )
        nextSessionForDisk = nextSession
        return nextSession
      })

      if (nextSessionForDisk) {
        persistChatSessionToDiskNow(nextSessionForDisk)
      }
    }
  )
}
