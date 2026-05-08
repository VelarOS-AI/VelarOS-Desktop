import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import {
  createSession,
  getMostRecentSessionByKind,
  loadInitialState,
  persistState,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import type {
  ChatState,
  PersistedChatState,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'

class MemoryLocalStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}

const storageKey = 'velaros-desktop.chat.sessions.v2'
const hotStorageKey = 'velaros-desktop.chat.sessions.hot.v2'

function installWindowStorage(
  storage: MemoryLocalStorage,
  sessionStorage: MemoryLocalStorage = new MemoryLocalStorage()
): void {
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: storage,
      sessionStorage,
    },
    configurable: true,
  })
}

test('chat sessions keep chat and dev kinds separate', () => {
  const chatSession = createSession('chat-1', 100, 'balanced', '', 'chat')
  const devSession = createSession('dev-1', 200, 'deep', '', 'dev')
  const state: ChatState = {
    sessions: [devSession, chatSession],
    activeSessionId: devSession.id,
  }

  assert.equal(chatSession.kind, 'chat')
  assert.equal(devSession.kind, 'dev')
  assert.equal(getMostRecentSessionByKind(state, 'chat')?.id, 'chat-1')
  assert.equal(getMostRecentSessionByKind(state, 'dev')?.id, 'dev-1')
})

test('persisted legacy sessions without a kind restore as normal chat sessions', () => {
  const storage = new MemoryLocalStorage()
  installWindowStorage(storage)

  const legacySession = createSession('legacy-1', 100, 'balanced')
  const {
    kind: _kind,
    turnContexts: _turnContexts,
    executionGraph: _executionGraph,
    ...stored
  } = legacySession
  storage.setItem(
    storageKey,
    JSON.stringify({
      version: 2,
      activeSessionId: legacySession.id,
      sessions: [stored],
    })
  )

  const restored = loadInitialState('balanced')

  assert.equal(restored.activeSessionId, 'legacy-1')
  assert.equal(restored.sessions[0].kind, 'chat')
})

test('persisted dev sessions round-trip with their kind marker', () => {
  const storage = new MemoryLocalStorage()
  installWindowStorage(storage)

  const devSession = createSession('dev-1', 100, 'deep', '', 'dev')
  const state: ChatState = {
    sessions: [devSession],
    activeSessionId: devSession.id,
  }

  persistState(state)

  const raw = storage.getItem(storageKey)
  assert.ok(raw)
  const persisted = JSON.parse(raw) as PersistedChatState
  assert.equal(persisted.sessions[0].kind, 'dev')

  const restored = loadInitialState('balanced')
  assert.equal(restored.sessions[0].kind, 'dev')
  assert.equal(restored.activeSessionId, 'dev-1')
})

test('hot-restored active sessions clear stale streaming runtime state', () => {
  const storage = new MemoryLocalStorage()
  const sessionStorage = new MemoryLocalStorage()
  installWindowStorage(storage, sessionStorage)

  const runningSession = createSession('stuck-1', 100, 'balanced')
  const stuckState: ChatState = {
    sessions: [
      {
        ...runningSession,
        isStreaming: true,
        runtime: {
          ...runningSession.runtime,
          status: 'awaiting-confirmation',
          activeTurn: 2,
          awaitingConfirmationExecutionId: 'execution-1',
          awaitingConfirmationMessage: 'Approve?',
        },
      },
    ],
    activeSessionId: runningSession.id,
  }

  sessionStorage.setItem(
    hotStorageKey,
    JSON.stringify({
      version: 2,
      savedAt: Date.now(),
      state: stuckState,
    })
  )

  const importMetaEnv = import.meta.env as Record<string, unknown>
  const previousDev = importMetaEnv.DEV
  importMetaEnv.DEV = true

  try {
    const restored = loadInitialState('balanced')
    const session = restored.sessions[0]

    assert.equal(restored.activeSessionId, 'stuck-1')
    assert.equal(session.isStreaming, false)
    assert.equal(session.runtime.status, 'idle')
    assert.equal(session.runtime.activeTurn, null)
    assert.equal(session.runtime.awaitingConfirmationExecutionId, null)
    assert.equal(session.runtime.awaitingConfirmationMessage, null)
  } finally {
    if (previousDev === undefined) {
      delete importMetaEnv.DEV
    } else {
      importMetaEnv.DEV = previousDev
    }
  }
})
