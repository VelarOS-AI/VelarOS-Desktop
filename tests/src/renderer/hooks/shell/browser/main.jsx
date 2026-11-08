// 用途：真实 React、搜索对话框和选择 owner，仅把 Main IPC 与翻译端口替换为可控边界。
import { useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { SidebarSessionSearchDialog } from '@/components/shell/sidebar/SidebarSessionSearchDialog'
import {
  aggregateFolderListItems,
  toSidebarFolderGroups,
} from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import { chatStore, getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const requests = []
const selections = []
const io = []
const flushed = []
let bumps = 0
let navigations = 0
let root
let actions
let setOpen

function initialState(missingB) {
  const folder = {
    ...createFolder({ id: 'folder', title: 'Conversation', createdAt: 1 }),
    memberSessionIds: ['A', 'B'],
    activeMemberSessionId: 'A',
  }
  return {
    activeFolderId: 'folder',
    folders: [folder, createFolder({ id: 'other', title: 'Other', createdAt: 1 })],
    sessions: (missingB ? ['A'] : ['A', 'B']).map((id) =>
      createSession({ id, folderId: 'folder', title: `Member ${id}`, createdAt: 1 })
    ),
  }
}

function Search() {
  const state = useSyncExternalStore(chatStore.subscribe, getChatState, getChatState)
  const [open, updateOpen] = useState(true)
  setOpen = updateOpen
  actions = useChatSessionActions({
    locale: 'en-US',
    flushSessionCache: (id) => flushed.push(id),
    bumpConversationVersion: () => {
      bumps++
    },
  })
  const members = toSidebarFolderGroups(state.sessions, state.folders)
    .filter((folder) => folder.archivedAt == null)
    .flatMap((folder) => folder.members)
  const active = state.folders.find((folder) => folder.id === state.activeFolderId)
  return (
    <SidebarSessionSearchDialog
      open={open}
      sessions={aggregateFolderListItems(state.sessions, state.folders)}
      members={members}
      activeSessionId={state.activeFolderId}
      activeMemberSessionId={active?.activeMemberSessionId ?? ''}
      onOpenChange={updateOpen}
      onNavigateChat={() => {
        navigations++
      }}
      onSelectSession={(folder, member) => {
        selections.push([folder, member])
        actions.selectSession(folder, member)
      }}
    />
  )
}

const proof = {
  mount({ missingB = false } = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => {
      root.render(null)
    })
    flushSync(() => {
      setChatState(initialState(missingB))
      root.render(<Search />)
    })
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  open(value) {
    flushSync(() => setOpen(value))
  },
  addB() {
    flushSync(() =>
      setChatState((state) => ({
        ...state,
        sessions: [
          ...state.sessions,
          createSession({ id: 'B', folderId: 'folder', title: 'Member B', createdAt: 1 }),
        ],
      }))
    )
  },
  moveB() {
    flushSync(() =>
      setChatState((state) => ({
        ...state,
        folders: state.folders.map((folder) =>
          folder.id === 'folder'
            ? { ...folder, memberSessionIds: ['A'], activeMemberSessionId: 'A' }
            : { ...folder, memberSessionIds: ['B'], activeMemberSessionId: 'B' }
        ),
        sessions: state.sessions.map((session) =>
          session.id === 'B' ? { ...session, folderId: 'other' } : session
        ),
      }))
    )
  },
  select(folder, member) {
    flushSync(() => actions.selectSession(folder, member))
  },
  request(input) {
    return new Promise((resolve, reject) => {
      requests.push({ input, resolve, reject, settled: false })
    })
  },
  complete(index, { groups = [], failure, reject } = {}) {
    const request = requests[index]
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else request.resolve(Result.ok({ query: request.input.query, groups }))
  },
  workspace(member) {
    io.push(member)
    return Promise.resolve(Result.ok({ projectRoots: [], browserSiteContext: null }))
  },
  snapshot() {
    const state = getChatState()
    return {
      requests: requests.map(({ input, settled }) => ({ input, settled })),
      selections,
      io,
      flushed,
      bumps,
      navigations,
      activeFolderId: state.activeFolderId,
      activeMember: state.folders.find((folder) => folder.id === state.activeFolderId)
        ?.activeMemberSessionId,
    }
  },
}
window.sidebarSearchProof = proof
