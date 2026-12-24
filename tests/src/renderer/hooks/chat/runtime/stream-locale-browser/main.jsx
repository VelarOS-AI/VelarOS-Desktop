// 用途：真实流装配随 React 切语言，冻结帧期间仅替换 Main IPC。
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { userFacingError } from '@shared/UserFacingError'
import {
  ConversationScriptNotice,
  ConversationTextNotice,
} from '@velaros-ai/host-runtime/ConversationContracts'
import {
  isConversationScriptProjection,
  isConversationTextProjection,
} from '@velaros-ai/host-runtime/ConversationGuards'
import { useChatStreaming } from '@/hooks/chat/runtime/hooks/useChatStreaming'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { getChatStreamProjectionCheckpoint } from '@/hooks/chat/runtime/models/chatStreamingStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import { I18nContext, useI18n } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const root = createRoot(document.getElementById('root'))
const listeners = new Set()
const unhandled = []
let api
let setLocale
let sessionId
let runId
let sequence = 0
let mountId = 0
let subscriptions = 0
let unsubscriptions = 0

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function Probe() {
  api = useChatStreaming({ locale: useI18n().locale })
  return null
}

function Fixture() {
  const [locale, updateLocale] = useState('zh-CN')
  setLocale = updateLocale
  return (
    <I18nContext.Provider
      value={{
        locale,
        t: (key, params) => translateMessage(locale, key, params),
        setLocale: async (next) => updateLocale(next),
      }}
    >
      <Probe />
    </I18nContext.Provider>
  )
}

function emit(event) {
  const envelope = { sourceSessionId: sessionId, event, sequence: ++sequence }
  flushSync(() => {
    for (const listener of listeners) listener(envelope)
  })
}

window.streamLocaleProof = {
  ipc: {
    onStreamEvent(listener) {
      listeners.add(listener)
      subscriptions++
      return () => {
        listeners.delete(listener)
        unsubscriptions++
      }
    },
    getChatStreamSnapshots: async () => [],
  },
  mount() {
    flushSync(() => root.render(null))
    sessionId = `locale-member-${++mountId}`
    runId = `locale-run-${mountId}`
    sequence = 0
    const session = createSession({
      id: sessionId,
      personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f',
      folderId: 'locale-folder',
      space: 'system',
    })
    session.messages = [
      {
        id: `input-${mountId}`,
        role: 'user',
        conversationKind: 'turn-input',
        runId,
        turnId: runId,
        timestamp: 1,
        blocks: [{ type: 'text', text: 'Run the task' }],
      },
    ]
    session.isStreaming = true
    session.runtime = { ...session.runtime, status: 'running', lastRunStartedAt: 1 }
    const folder = {
      ...createFolder({ id: session.folderId }),
      memberSessionIds: [session.id],
      activeMemberSessionId: session.id,
    }
    flushSync(() => {
      setChatState({ folders: [folder], sessions: [session], activeSessionId: session.id })
      setChatDiskSessionHydrated(true)
      root.render(<Fixture />)
    })
    api.prepareSessionStreamStart(sessionId)
    api.markSessionStreaming(sessionId, true)
  },
  setLocale(next) {
    flushSync(() => setLocale(next))
  },
  text(text) {
    const payload = {
      id: `conversation:text:${runId}`,
      runId,
      turnId: runId,
      phase: 'accepted',
      text,
    }
    if (!isConversationTextProjection(payload)) throw new Error('Invalid fixture text projection')
    emit({
      type: 'notice',
      kind: ConversationTextNotice,
      payload,
    })
  },
  finish() {
    const payload = {
      id: `conversation:script:${runId}:${runId}:0`,
      kind: 'execute',
      runId,
      turnId: runId,
      status: 'writing',
      source: '',
      sourceTruncated: false,
      error: null,
      calls: [],
      durationMs: null,
    }
    if (!isConversationScriptProjection(payload))
      throw new Error('Invalid fixture script projection')
    emit({
      type: 'notice',
      kind: ConversationScriptNotice,
      payload,
    })
    emit({ type: 'state', payload: { kind: 'done', message: 'Done' } })
    emit({ type: 'end' })
  },
  fail() {
    emit({
      type: 'error',
      payload: JSON.parse(
        JSON.stringify(
          userFacingError('UNAVAILABLE', 'Fixture is preparing.', {
            key: 'errors.conversation.sessionPreparing',
          })
        )
      ),
    })
  },
  flush() {
    flushSync(() => api.flushAllPendingEvents())
  },
  snapshot() {
    const session = getChatState().sessions.find((entry) => entry.id === sessionId)
    const persisted = serializeSessionForDiskSnapshot(session)
    return {
      blocks: session.messages
        .filter((message) => message.role === 'assistant')
        .flatMap((message) => message.blocks),
      status: session.runtime.status,
      lastError: session.runtime.lastError,
      isStreaming: session.isStreaming,
      checkpoint: getChatStreamProjectionCheckpoint(sessionId).snapshot(),
      persistedCheckpoint: persisted.session.streamRecoveryCheckpoint,
      frames: window.pausedStreamFrames.count(),
      listeners: listeners.size,
      subscriptions,
      unsubscriptions,
      unhandled,
    }
  },
  unmount() {
    flushSync(() => root.render(null))
  },
}
