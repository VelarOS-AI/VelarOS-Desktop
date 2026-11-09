// 用途：真实 Sidebar/Row、列表投影与最终重命名动作，只替换外壳与 Main/消息端口。
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { Sidebar } from '@/components/shell/Sidebar'
import {
  aggregateFolderListItems,
  toSidebarFolderGroups,
} from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import { chatStore, getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const renames = []
const backgroundReads = []
const backgroundListeners = new Set()
const notices = []
const unexpectedCalls = []
const unhandled = []
let root
let actions

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function unexpected(method) {
  unexpectedCalls.push(method)
  throw new Error(`Unexpected fixture call: ${method}`)
}

function initialState() {
  const folder = {
    ...createFolder({ id: 'folder', title: 'Mixed workspaces', createdAt: 1 }),
    memberSessionIds: ['A', 'B', 'C'],
    activeMemberSessionId: 'A',
  }
  return {
    activeFolderId: folder.id,
    folders: [folder],
    sessions: [
      createSession({
        id: 'A',
        folderId: folder.id,
        title: 'Project A',
        space: 'project',
        projectRef: '/work/ProjectA',
        createdAt: 1,
      }),
      createSession({
        id: 'B',
        folderId: folder.id,
        title: 'System B',
        space: 'system',
        createdAt: 1,
      }),
      createSession({
        id: 'C',
        folderId: folder.id,
        title: 'Browser C',
        space: 'browser',
        browserSiteUrl: 'https://example.com',
        createdAt: 1,
      }),
    ],
  }
}

function useSessionList() {
  const state = useSyncExternalStore(chatStore.subscribe, getChatState, getChatState)
  actions = useChatSessionActions({
    locale: 'en-US',
    flushSessionCache: () => unexpected('flushSessionCache'),
    bumpConversationVersion: () => unexpected('bumpConversationVersion'),
  })
  return {
    ...actions,
    sessions: aggregateFolderListItems(state.sessions, state.folders),
    folderGroups: toSidebarFolderGroups(state.sessions, state.folders),
    activeSessionId: state.activeFolderId,
    activeMemberSessionId: state.folders[0].activeMemberSessionId,
    isStreaming: false,
    renameSession: (id, title) => {
      const accepted = actions.renameSession(id, title)
      renames.push({ id, title, accepted })
      return accepted
    },
  }
}

window.sidebarRenameProof = {
  useSessionList,
  unexpected,
  message: { open: (notice) => notices.push(notice), error: (notice) => notices.push(notice) },
  mount() {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => {
      setChatState(initialState())
      root.render(
        <Sidebar
          control={{
            activePageId: 'chat',
            collapsed: false,
            onNavigate: () => unexpected('navigate'),
            onToggleSidebar: () => unexpected('toggleSidebar'),
          }}
        />
      )
    })
  },
  renameDirect({ id, title }) {
    return actions.renameSession(id, title)
  },
  listBackgroundTasks(ids, options) {
    backgroundReads.push({ ids, options })
    return Promise.resolve(Result.ok([]))
  },
  subscribeBackgroundTasks(listener) {
    backgroundListeners.add(listener)
    return () => backgroundListeners.delete(listener)
  },
  snapshot() {
    const state = getChatState()
    return {
      sessions: state.sessions.map(({ id, title, space }) => ({ id, title, space })),
      aggregateMemberIds: aggregateFolderListItems(state.sessions, state.folders).map(
        (session) => session.memberSessionId
      ),
      visibleMemberIds: toSidebarFolderGroups(state.sessions, state.folders).flatMap((group) =>
        group.members.map((member) => member.memberSessionId)
      ),
      activeMemberId: state.folders[0].activeMemberSessionId,
      renames,
      backgroundReads,
      notices,
      unexpectedCalls,
      unhandled,
    }
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
}
