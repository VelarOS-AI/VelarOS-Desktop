/**
 * 思考过程翻译关注点：根据点击状态在「显示原文 / 显示缓存译文 / 调用模型翻译」之间切换，
 * 并把结果写回会话与磁盘。从 ChatProvider 抽出，使 Provider 退化为装配层。
 */
import type { MutableRefObject } from 'react'

import type { AppLocale, ThinkingBlock, ThinkingDepth } from '@velaros/core/types'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { resolveThinkingTranslationClick } from '@utils/chat/thinkingTranslation.utils'
import { rendererIpc } from '@/ipc'

import { saveSessionToDisk } from '../../../state/session/chatSessionDiskIO'
import { getActiveSession } from '../../../state/session/chatSessionState'

/** 在会话中就地替换指定助手消息内某个 thinking 块。 */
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

/** 解析翻译请求使用的思考深度（当前直接采用默认运行策略）。 */
function deriveSessionRunStrategy(
  _session: ChatSession,
  defaultRunStrategy: ThinkingDepth
): ThinkingDepth {
  return defaultRunStrategy
}

export interface UseChatThinkingTranslationParams {
  locale: AppLocale
  defaultRunStrategy: ThinkingDepth
  stateRef: MutableRefObject<ChatState>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export interface UseChatThinkingTranslationResult {
  translateThinkingBlock: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}

/** 思考过程翻译的内聚单元：暴露翻译动作，内部完成点击状态解析、IPC 调用与落盘。 */
export function useChatThinkingTranslation({
  locale,
  defaultRunStrategy,
  stateRef,
  updateSession,
}: UseChatThinkingTranslationParams): UseChatThinkingTranslationResult {
  const translateThinkingBlock = useMemoizedFn(
    async ({
      messageId,
      blockIndex,
      text,
    }: {
      messageId: string
      blockIndex: number
      text: string
    }): Promise<void> => {
      const session = getActiveSession(stateRef.current)
      const message = session.messages.find((item) => item.id === messageId)
      const block = message?.blocks[blockIndex]
      if (!message || message.role !== 'assistant' || block?.type !== 'thinking') {
        throw new RendererError('未找到要翻译的思考过程。')
      }

      const sourceText = block.text.trim() || text.trim()
      if (sourceText.isBlank) {
        throw new RendererError('没有可翻译的思考过程。')
      }

      const clickResolution = resolveThinkingTranslationClick(block, locale)
      if (clickResolution.kind === 'noop') return

      if (clickResolution.kind === 'show-original' || clickResolution.kind === 'show-cached') {
        let nextSessionForDisk: Nullable<ChatSession> = null
        updateSession(session.id, (current) => {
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
          saveSessionToDisk(nextSessionForDisk, {
            activeSessionId: stateRef.current.activeSessionId,
          })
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
      if (translatedText.isBlank) {
        throw new RendererError('模型没有返回翻译结果。')
      }

      let nextSessionForDisk: Nullable<ChatSession> = null
      updateSession(session.id, (current) => {
        const nextSession = updateThinkingBlockInSession(
          current,
          messageId,
          blockIndex,
          (entry) => ({
            ...entry,
            text: entry.text.trim().isBlank ? sourceText : entry.text,
            translatedText,
            translatedLocale: locale,
            translationVisible: true,
          })
        )
        nextSessionForDisk = nextSession
        return nextSession
      })

      if (nextSessionForDisk) {
        saveSessionToDisk(nextSessionForDisk, { activeSessionId: stateRef.current.activeSessionId })
      }
    }
  )

  return { translateThinkingBlock }
}
