// 用途：真实 Sidebar/Row、列表投影与最终重命名动作，只替换外壳与 Main/消息端口。
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import '@velaros-ai/ui/styles/components/index.css'

import { useLayout } from '@/hooks/app/navigation/useLayout'
import { deriveSessionTitle } from '@/hooks/chat/state/session/chatSessionMessageState'
import { createPageRegistry } from '@/pages/registry/pageRegistry'
import { Sidebar } from '@/components/shell/Sidebar'
import {
  toVisibleChatSessionListItems,
  toSidebarFolderGroups,
} from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import { chatStore, getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const registry = createPageRegistry([], false)
const renames = []
const moves = []
const keydowns = []
const backgroundReads = []
const backgroundListeners = new Set()
const notices = []
const unexpectedCalls = []
const unhandled = []
let root
let actions
let versionBumps = 0
let sidebarToggles = 0

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
window.addEventListener('keydown', (event) => {
  keydowns.push({ event, documentFocused: document.hasFocus() })
})

function unexpected(method) {
  unexpectedCalls.push(method)
  throw new Error(`Unexpected fixture call: ${method}`)
}

function initialState(withRootSessions) {
  const folder = {
    ...createFolder({ id: 'folder', title: 'Mixed workspaces', createdAt: 1 }),
    memberSessionIds: ['A', 'B', 'C'],
  }
  return {
    activeSessionId: 'A',
    folders: withRootSessions
      ? [folder, createFolder({ id: 'empty', title: 'Empty folder', createdAt: 2 })]
      : [folder],
    sessions: [
      createSession({
        id: 'A',
        folderId: folder.id,
        title: 'Project A',
        createdAt: 1,
      }),
      createSession({
        id: 'B',
        folderId: folder.id,
        title: 'System B',
        createdAt: 1,
      }),
      createSession({
        id: 'C',
        folderId: folder.id,
        title: 'Browser C',
        createdAt: 1,
      }),
      ...(withRootSessions
        ? [
            createSession({
              id: 'R1',
              title: 'A long conversation title that stays visible throughout every scrolling loop',
              createdAt: 6,
            }),
            createSession({ id: 'R2', title: 'Root two', createdAt: 5 }),
            createSession({ id: 'R3', title: 'Root three', createdAt: 4 }),
          ]
        : []),
    ],
  }
}

function useSessionList() {
  const state = useSyncExternalStore(chatStore.subscribe, getChatState, getChatState)
  actions = useChatSessionActions({
    locale: 'en-US',
    flushSessionCache: () => unexpected('flushSessionCache'),
    bumpConversationVersion: () => {
      versionBumps += 1
    },
  })
  return {
    ...actions,
    sessions: toVisibleChatSessionListItems(state.sessions, state.folders),
    folderGroups: toSidebarFolderGroups(
      state.sessions,
      state.folders.filter((folder) => folder.archivedAt === null)
    ),
    activeSessionId: state.activeSessionId,
    isStreaming: false,
    renameSession: (id, title) => {
      const accepted = actions.renameSession(id, title)
      renames.push({ id, title, accepted })
      return accepted
    },
    moveSidebarFolderMember: (request) => {
      moves.push(request)
      actions.moveSidebarFolderMember(request)
    },
  }
}

function SidebarFixture() {
  const { sidebarCollapsed: collapsed, toggleSidebar } = useLayout()
  return (
    <>
      <Sidebar
        registry={registry}
        control={{
          activePageId: 'chat',
          collapsed,
          onNavigate: () => unexpected('navigate'),
          onToggleSidebar: () => {
            sidebarToggles += 1
            toggleSidebar()
          },
        }}
      />
      <button type="button" data-testid="outside-sidebar">
        Outside sidebar
      </button>
    </>
  )
}

window.sidebarRenameProof = {
  useSessionList,
  unexpected,
  message: { open: (notice) => notices.push(notice), error: (notice) => notices.push(notice) },
  mount(withRootSessions = false) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => {
      setChatState(initialState(withRootSessions))
      root.render(<SidebarFixture />)
    })
  },
  setFirstInput({ text, manual }) {
    const messages = [
      {
        id: 'turn',
        role: 'user',
        conversationKind: 'turn-input',
        blocks: [{ type: 'text', text }],
        timestamp: 1,
      },
    ]
    setChatState((chat) => ({
      ...chat,
      sessions: chat.sessions.map((session) =>
        session.id === 'R2'
          ? {
              ...session,
              messages,
              title: deriveSessionTitle(messages),
              titleManuallyEdited: manual,
            }
          : session
      ),
    }))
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
      sessions: state.sessions.map(({ id, title, folderId, isMemberPinned }) => ({
        id,
        title,
        folderId,
        isMemberPinned,
      })),
      aggregateMemberIds: toVisibleChatSessionListItems(state.sessions, state.folders).map(
        (session) => session.id
      ),
      visibleMemberIds: toSidebarFolderGroups(state.sessions, state.folders).flatMap((group) =>
        group.members.map((member) => member.id)
      ),
      activeMemberId: state.activeSessionId,
      archivedFolderTitles: state.folders
        .filter((folder) => folder.archivedAt !== null)
        .map((folder) => folder.title),
      renames,
      moves,
      keydowns: keydowns.map(({ event, documentFocused }) => ({
        key: event.key,
        prevented: event.defaultPrevented,
        altKey: event.altKey,
        repeat: event.repeat,
        documentFocused,
        targetTag: event.target instanceof Element ? event.target.tagName : null,
      })),
      versionBumps,
      sidebarToggles,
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
