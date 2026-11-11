// 用途：真实 ChatProvider、chatStore 与工作区副作用，只替换无关运行服务和 Main 端口。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { ChatProvider } from '@/hooks/chat/runtime/hooks/useChat'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const requests = []
const fileListeners = new Set()
let root

window.workspaceSyncProof = {
  mount() {
    const session = createSession({
      id: 'person-work',
      personId: 'c3a63d3c-a32f-4bc2-a995-d6678947bb64',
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
      workspaceVersion: getChatState().sessions[0].workspaceVersion,
    }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
