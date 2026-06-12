import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ThinkingDepth } from '@velaros/core/types'

import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'

import { createInitialState } from '../../../state/session/chatSessionState'

export interface ChatProviderHmrSnapshot {
  state: ChatState
  conversationVersion: number
  diskSessionHydrated: boolean
}

interface ChatProviderHmrHotData {
  chatProviderSnapshot?: Partial<ChatProviderHmrSnapshot>
}

function hasUsableChatState(candidate: unknown): candidate is ChatState {
  if (!isObject(candidate)) return false

  const state = candidate as Partial<ChatState>
  if (!isArray(state.sessions) || !isString(state.activeSessionId)) return false

  return state.sessions.some((session) => session?.id === state.activeSessionId)
}

function normalizeConversationVersion(value: unknown): number {
  return isFiniteNumber(value) && value >= 0 ? value : 0
}

export function normalizeChatProviderHmrSnapshot(
  candidate?: LooseOptional<Partial<ChatProviderHmrSnapshot>>,
  defaultRunStrategy: ThinkingDepth = DefaultSystemConfig.thinkingDepth
): ChatProviderHmrSnapshot {
  if (!candidate || !hasUsableChatState(candidate.state)) return {
      state: createInitialState(defaultRunStrategy),
      conversationVersion: 0,
      diskSessionHydrated: false,
    }

  return {
    state: candidate.state,
    conversationVersion: normalizeConversationVersion(candidate.conversationVersion),
    diskSessionHydrated: isTrue(candidate.diskSessionHydrated),
  }
}

const chatProviderHotData = import.meta.hot?.data as LooseOptional<ChatProviderHmrHotData>

export function readChatProviderHmrSnapshot(
  defaultRunStrategy: ThinkingDepth
): ChatProviderHmrSnapshot {
  return normalizeChatProviderHmrSnapshot(
    chatProviderHotData?.chatProviderSnapshot,
    defaultRunStrategy
  )
}

export function publishChatProviderHmrSnapshot(snapshot: ChatProviderHmrSnapshot): void {
  if (!import.meta.hot) return

  const hotData = import.meta.hot.data as ChatProviderHmrHotData
  hotData.chatProviderSnapshot = snapshot
}
