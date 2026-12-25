// 用途：真实 ChatProvider、chatStore 与工作区副作用，只替换无关运行服务和 Main 端口。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { useWorkspaceFilesChangedRefresh } from '@/hooks/workspace/useWorkspaceFilesChangedRefresh'
import { ChatProvider } from '@/hooks/chat/runtime/hooks/useChat'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const requests = []
const fileListeners = new Set()
const peopleListeners = new Set()
const personId = 'c3a63d3c-a32f-4bc2-a995-d6678947bb64'
const otherId = '23f9343d-b831-486c-a85c-58b4dbd4b03a'
let root
let fileRefreshes = 0

function FilesView() {
  useWorkspaceFilesChangedRefresh({
    sessionId: 'person-work',
    onChanged: () => {
      fileRefreshes++
    },
  })
  return null
}

window.workspaceSyncProof = {
  mount() {
    const session = createSession({
      id: 'person-work',
      personId,
      folderId: 'team',
    })
    setChatState({
      activeSessionId: null,
      folders: [
        {
          ...createFolder({ id: 'team' }),
          memberSessionIds: [session.id],
          activeMemberSessionId: session.id,
        },
        createFolder({ id: 'empty-team' }),
      ],
      sessions: [session],
    })
    setChatDiskSessionHydrated(false)
    root = createRoot(document.getElementById('root'))
    flushSync(() =>
      root.render(
        <ChatProvider>
          <p>People workspace fixture</p>
        </ChatProvider>
      )
    )
  },
  openFiles() {
    flushSync(() =>
      root.render(
        <ChatProvider>
          <FilesView />
        </ChatProvider>
      )
    )
  },
  setHydrated(value) {
    flushSync(() => setChatDiskSessionHydrated(value))
  },
  select(sessionId) {
    flushSync(() => setChatState((state) => ({ ...state, activeSessionId: sessionId })))
  },
  request(method, sessionId) {
    requests.push({ method, sessionId })
    return {
      ok: true,
      data: { projectRoots: [], activeProjectRoot: null, browserSiteContext: null },
    }
  },
  subscribePeople(listener) {
    peopleListeners.add(listener)
    return () => peopleListeners.delete(listener)
  },
  members() {
    return { ok: true, data: [{ id: personId }, { id: otherId }] }
  },
  prepareBindings() {
    flushSync(() =>
      setChatState((state) => ({
        ...state,
        activeSessionId: 'person-work',
        sessions: [
          { ...state.sessions[0], isStreaming: true, messages: [{ id: 'visible-message' }] },
          { ...createSession({ id: 'archived', personId }), archivedAt: 10 },
          createSession({ id: 'other', personId: otherId }),
          createSession({ id: 'missed', personId: '484d0cce-c2a5-42c5-8a1e-99170c7b27ce' }),
        ],
      }))
    )
  },
  removePerson() {
    flushSync(() => {
      for (const listener of peopleListeners) listener({ removedPersonId: personId })
    })
  },
  bindings() {
    const { activeSessionId, sessions } = getChatState()
    return { activeSessionId, sessions, subscriptions: peopleListeners.size }
  },
  subscribeFiles(listener) {
    fileListeners.add(listener)
    return () => fileListeners.delete(listener)
  },
  changeFiles() {
    flushSync(() => {
      for (const listener of fileListeners)
        listener({
          kind: 'velaros.projectFilesChanged',
          source: 'file-change-transaction',
          rootPath: '/project',
          paths: ['note.txt'],
          sessionIds: ['person-work'],
          changedAt: 1,
        })
    })
  },
  snapshot() {
    return {
      requests: [...requests],
      fileSubscriptions: fileListeners.size,
      fileRefreshes,
    }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
