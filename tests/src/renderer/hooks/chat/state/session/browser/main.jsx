// 用途：真实 hydrate/detail、chatStore 与 composer，只控制 Main/i18n/message 外围。
import { useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import {
  ConversationBlockHooksProvider,
  ConversationLocalizationProvider,
  ConversationRenderSlotsProvider,
  createConversationRenderSlots,
} from '@velaros-ai/ui/conversation'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkerThreadEditorPanel } from '@/components/chat/conversation/worker-threads/WorkerThreadEditorPanel'
import { useWorkerThreadDetail } from '@/features/agentSurface/hooks/useWorkerThreadDetail'
import { queuedComposerDraftStore } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import {
  discardComposerDraft,
  snapshotComposerDraft,
} from '@/hooks/chat/composer/useChatComposerDraftState'
import { useChatMessageActionViewModel } from '@/hooks/chat/messages/useChatMessageActionViewModel'
import { useChatDiskHydrateEffect } from '@/hooks/chat/runtime/hooks/useChat/useChatDiskHydrate'
import {
  chatStore,
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { useScriptLiveOutput } from '@/runtime/conversation/scriptLiveOutput'

import { createChatSessionDiskEntry } from '../../../../../fixtures/chatSessionSnapshot'

const requests = []
const notices = []
const unhandled = []
const unexpectedMainCalls = []
const snapshots = new Map()
const localization = { locale: 'en-US', setLocale: async () => {}, t: (key) => key }
const renderSlots = createConversationRenderSlots()
const blockHooks = {
  useMessageActionView: useChatMessageActionViewModel,
  useAutoTranslateThinkingEnabled: () => false,
  useScriptLiveOutput,
}
let root
let props
let detail
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function message(id, text) {
  return {
    id,
    role: 'assistant',
    timestamp: 1,
    blocks: [{ type: 'text', text }],
    serialized: { role: 'assistant', textBlocks: [text], toolCalls: [] },
  }
}
function makeSnapshot({ id, messageId = 'constructor', awaitingInteraction = false }) {
  const session = createSession({ id, folderId: `folder-${id}`, space: 'system' })
  const main = message(messageId, `main payload ${id} 😀`)
  if (awaitingInteraction) {
    main.blocks.push({
      type: 'interaction',
      id: 'question',
      kind: 'input',
      message: 'Pending input',
      status: 'pending',
    })
    session.runtime = {
      ...session.runtime,
      status: 'awaiting-input',
      awaitingInputExecutionId: 'execution',
      awaitingInputQuestion: 'Pending input',
    }
  }
  session.messages = [main]
  session.workerThreads = [
    {
      threadId: 'same-thread',
      agentId: 'agent',
      title: `Worker ${id}`,
      agentName: null,
      phase: null,
      status: null,
      subagentType: null,
      model: null,
      startedAt: 1,
      updatedAt: 2,
      input: null,
      output: null,
      error: null,
      messages: [
        message(messageId === '__proto__' ? 'constructor' : '__proto__', `worker payload ${id} 😀`),
      ],
    },
  ]
  const snapshot = serializeSessionForDiskSnapshot(session)
  snapshot.session.composer = {
    draft: {
      input: `draft ${id}`,
      files: [],
      features: [],
      browserElementSelections: [],
      thinkingDepth: 'medium',
      showThinkingProcess: true,
      goalMode: false,
      planMode: false,
      selection: null,
      virtualPasteReferences: [],
    },
    queue: {
      drafts: [
        {
          id: `queued-${id}`,
          value: `queued draft ${id}`,
          createdAt: 1,
          files: [],
          features: [],
          browserElementSelections: [],
          thinkingDepth: 'medium',
          goalMode: false,
          planMode: false,
          virtualPasteReferences: [],
        },
      ],
      drainingId: null,
      blockedId: null,
      errorMessage: null,
    },
  }
  snapshots.set(id, snapshot)
  return snapshot
}
function Hydrate() {
  const hydrated = useChatDiskHydrateEffect()
  const sessions = useChatStore((state) => state.chat.sessions)
  return (
    <output id="hydrated">
      {JSON.stringify({ hydrated, sessions: sessions.map((session) => session.id) })}
    </output>
  )
}
function liveThread({ sessionId, liveText, threadId = 'same-thread' }) {
  const raw = snapshots.get(sessionId).workerThreads[0]
  return projectConversationWorkerThreadForUi({
    ...raw,
    threadId,
    messages: liveText ? [message('live', liveText)] : [],
  })
}
function Detail(options) {
  const live = liveThread(options)
  const sessionId = options.sessionId
  const value = useWorkerThreadDetail(sessionId, live)
  useLayoutEffect(() => {
    detail = value
  }, [value])
  return <output id="detail">{JSON.stringify(value)}</output>
}

function view() {
  if (props.mode === 'worker')
    return (
      <ConversationLocalizationProvider value={localization}>
        <ConversationRenderSlotsProvider slots={renderSlots}>
          <ConversationBlockHooksProvider value={blockHooks}>
            <WorkerThreadEditorPanel sessionId={props.sessionId} thread={liveThread(props)} />
          </ConversationBlockHooksProvider>
        </ConversationRenderSlotsProvider>
      </ConversationLocalizationProvider>
    )
  if (props.mode === 'detail') return <Detail {...props} />
  return <Hydrate />
}

window.sessionPayloadProof = {
  message: { error: (notice) => notices.push(notice), open: (notice) => notices.push(notice) },
  unexpectedMain(method) {
    unexpectedMainCalls.push(method)
    throw new Error(`Unexpected Main IPC call: ${method}`)
  },
  entry(options) {
    return createChatSessionDiskEntry(makeSnapshot(options))
  },
  workerResponse(input) {
    const { id, threadId = 'same-thread' } = typeof input === 'string' ? { id: input } : input
    const snapshot = snapshots.get(id)
    const workerThread = { ...snapshot.workerThreads[0], threadId }
    const ids = new Set(workerThread.messages.map((message) => message.id))
    return {
      workerThread,
      payloads: Object.fromEntries(Object.entries(snapshot.payloads).filter(([id]) => ids.has(id))),
    }
  },
  mount(options = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    detail = null
    for (const id of snapshots.keys()) {
      discardComposerDraft(id)
      queuedComposerDraftStore.discardScope(id)
    }
    flushSync(() => {
      setChatState({ sessions: [], folders: [], activeFolderId: '' })
      setChatDiskSessionHydrated(false)
    })
    props = { mode: 'hydrate', ...options }
    flushSync(() => root.render(view()))
  },
  render(patch) {
    props = { ...props, ...patch }
    flushSync(() => root.render(view()))
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
    detail = null
  },
  request(method, input) {
    return new Promise((resolve, reject) =>
      requests.push({ method, input, resolve, reject, settled: false })
    )
  },
  complete(index, { data, failure, reject }) {
    const request = requests[index]
    if (request.settled) throw new Error('Boundary receipt was already delivered')
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else request.resolve(Result.ok(data))
  },
  snapshot() {
    return {
      requests: requests.map(({ method, input, settled }) => ({ method, input, settled })),
      hydrated: chatStore.getState().diskSessionHydrated,
      sessions: getChatState().sessions.map((session) => ({
        id: session.id,
        messages: session.messages,
        workers: session.workerThreads.map((thread) => ({
          threadId: thread.threadId,
          messages: thread.messages,
        })),
      })),
      drafts: Object.fromEntries(
        [...snapshots.keys()].map((id) => [id, snapshotComposerDraft(id)])
      ),
      queues: Object.fromEntries(
        [...snapshots.keys()].map((id) => [id, queuedComposerDraftStore.serialize(id)])
      ),
      notices,
      unhandled,
      unexpectedMainCalls,
      detail: detail
        ? { messages: detail.thread.messages, loading: detail.loading, failed: detail.failed }
        : null,
    }
  },
}
