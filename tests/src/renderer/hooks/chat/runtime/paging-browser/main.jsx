// 用途：真实 React、分页 hook 与 chatStore，只控制 Main 旧消息回执。
import { startTransition, StrictMode, Suspense, useLayoutEffect, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useChatMessagePaging } from '@/hooks/chat/runtime/hooks/useChatMessagePaging'
import { chatStore, getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const requests = []
const captured = new Map()
const suspendedRenders = []
const suspension = new Promise(() => {})
let root
let props
let current

function message(id) {
  return {
    id,
    role: 'assistant',
    timestamp: 1,
    blocks: [{ type: 'text', text: id, tone: 'default' }],
  }
}
function initialState() {
  const folder = {
    ...createFolder({ id: 'folder' }),
    memberSessionIds: ['A', 'B'],
    activeMemberSessionId: 'A',
  }
  return {
    activeSessionId: session.id,
    folders: [folder],
    sessions: ['A', 'B'].map((id) => ({
      ...createSession({ id, folderId: folder.id }),
      activeBranchId: `branch-${id}`,
      messages: [message(`${id}-current`)],
      messagePaging: { loadedFromIndex: 40, totalCount: 41 },
    })),
  }
}
function Paging({ sessionId, autoLoad, suspend }) {
  const paging = useChatMessagePaging({ sessionId })
  const { loadOlderMessages, isLoading } = paging
  const state = useSyncExternalStore(chatStore.subscribe, getChatState, getChatState)
  useLayoutEffect(() => {
    current = paging
  }, [paging])
  useLayoutEffect(() => {
    if (autoLoad) void loadOlderMessages()
  }, [autoLoad, loadOlderMessages])
  if (suspend) {
    suspendedRenders.push(sessionId)
    throw suspension
  }
  return (
    <section aria-label={sessionId}>
      <button aria-busy={isLoading} onClick={() => void loadOlderMessages()}>
        Load older messages
      </button>
      <output>
        {JSON.stringify(
          state.sessions.map((session) => ({
            id: session.id,
            messages: session.messages.map((message) => message.id),
          }))
        )}
      </output>
    </section>
  )
}
function render() {
  flushSync(() => root.render(view()))
}
function view() {
  return (
    <StrictMode>
      <Suspense fallback={<p>Suspended paging</p>}>
        <Paging {...props} />
      </Suspense>
    </StrictMode>
  )
}
const proof = {
  mount() {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    props = { sessionId: 'A', autoLoad: false, suspend: false }
    flushSync(() => setChatState(initialState()))
    render()
  },
  render(patch) {
    props = { ...props, ...patch }
    flushSync(() =>
      setChatState((state) => ({
        ...state,
        folders: state.folders.map((folder) => ({
          ...folder,
          activeMemberSessionId: props.sessionId,
        })),
      }))
    )
    render()
  },
  transition(patch) {
    props = { ...props, ...patch }
    startTransition(() => root.render(view()))
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  load(count = 1) {
    for (let index = 0; index < count; index++) void current.loadOlderMessages()
  },
  capture(label) {
    captured.set(label, current.loadOlderMessages)
  },
  invoke(label) {
    void captured.get(label)()
  },
  changeSession({ id, branchId, loadedFromIndex }) {
    flushSync(() =>
      setChatState((state) => ({
        ...state,
        sessions: state.sessions.map((session) =>
          session.id !== id
            ? session
            : {
                ...session,
                ...(branchId ? { activeBranchId: branchId } : {}),
                ...(loadedFromIndex == null
                  ? {}
                  : { messagePaging: { loadedFromIndex, totalCount: 41 } }),
              }
        ),
      }))
    )
  },
  request(input) {
    return new Promise((resolve, reject) =>
      requests.push({ input, resolve, reject, settled: false })
    )
  },
  complete(
    index,
    { ids = [], loadedFromIndex = 20, hasMore = true, payloads = {}, failure, reject } = {}
  ) {
    const request = requests[index]
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else
      request.resolve(Result.ok({ messages: ids.map(message), loadedFromIndex, hasMore, payloads }))
  },
  snapshot() {
    return {
      requests: requests.map(({ input, settled }) => ({ input, settled })),
      isLoading: current.isLoading,
      suspendedRenders,
      sessions: getChatState().sessions.map((session) => ({
        id: session.id,
        branchId: session.activeBranchId,
        paging: session.messagePaging,
        messages: session.messages.map((message) => message.id),
        serialized: Object.fromEntries(
          session.messages
            .filter((message) => message.serialized)
            .map((message) => [message.id, message.serialized])
        ),
      })),
    }
  },
}
window.messagePagingProof = proof
