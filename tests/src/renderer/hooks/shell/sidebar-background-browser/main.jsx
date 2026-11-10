// 用途：真实侧栏任务 hook/List/Row 及成员投影，只有 Main 回执和外围消息端口受控。
import { startTransition, StrictMode, Suspense, useLayoutEffect, useMemo } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import '@velaros-ai/ui/styles/components/index.css'

import { SidebarSessionList } from '@/components/shell/sidebar/SidebarSessionList'
import {
  aggregateFolderListItems,
  toSidebarFolderGroups,
} from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { terminateSessionBackgroundTasks } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { useSidebarSessionBackgroundTasks } from '@/hooks/shell/useSidebarSessionBackgroundTasks'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const requests = []
const listeners = new Set()
const capturedListeners = []
const notices = []
const unhandled = []
const unexpectedCalls = []
const suspended = []
const suspension = new Promise(() => {})
const localization = {
  locale: 'en-US',
  setLocale: async () => {},
  t: (key, params) => translateMessage('en-US', key, params),
}
let root
let props
let committedProps
let controller

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function unexpected(method) {
  unexpectedCalls.push(method)
  throw new Error(`Unexpected sidebar fixture call: ${method}`)
}

function Probe({ ids, collapsed }) {
  const model = useSidebarSessionBackgroundTasks(ids, { enabled: !collapsed })
  useLayoutEffect(() => {
    controller = model
  }, [model])
  return (
    <output id="background-state">
      {JSON.stringify({
        running: [...model.runningSessionIds],
        error: model.error?.message ?? null,
      })}
    </output>
  )
}

function ScopeSuspender({ ids, suspend }) {
  if (suspend) {
    suspended.push(ids)
    throw suspension
  }
  return null
}

function Scene(options) {
  const members = useMemo(() => {
    const sessions = options.ids.map((id) =>
      createSession({
        id,
        personId: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad',
        folderId: 'folder',
        title: `Member ${id}${options.titleSuffix}`,
        space: 'system',
        createdAt: 1,
      })
    )
    const folder = {
      ...createFolder({ id: 'folder', title: 'Workspaces', createdAt: 1 }),
      memberSessionIds: options.ids,
      activeMemberSessionId: options.ids[0] ?? '',
    }
    return { sessions, folders: [folder] }
  }, [options.ids, options.titleSuffix])
  const folderGroups = useMemo(
    () => toSidebarFolderGroups(members.sessions, members.folders),
    [members]
  )
  const sessions = useMemo(
    () => aggregateFolderListItems(members.sessions, members.folders),
    [members]
  )
  useLayoutEffect(() => {
    committedProps = options
  }, [options])
  return (
    <I18nContext.Provider value={localization}>
      {options.mode === 'list' ? (
        <SidebarSessionList
          control={{
            collapsed: options.collapsed,
            sessions,
            folderGroups,
            activeSessionId: 'folder',
            activeMemberSessionId: options.ids[0] ?? '',
            activeSessionVisible: true,
            isDeleteDisabled: false,
            deletingSessionId: null,
            state: { editingTitle: '' },
            onToggleSidebar: () => unexpected('toggleSidebar'),
            actions: {
              onNavigateChat: () => unexpected('navigate'),
              onStartNewFolder: () => unexpected('startNewFolder'),
              onAddPersonToFolder: () => unexpected('addPerson'),
              onAddWorkspaceToFolder: () => unexpected('addWorkspace'),
              onReorderFolders: () => unexpected('reorderFolders'),
              onMoveSession: () => unexpected('moveSession'),
              onSetFolderPinned: () => unexpected('pinFolder'),
              onSetSessionPinned: () => unexpected('pinSession'),
              onSelectSession: () => unexpected('selectSession'),
              onArchiveFolder: () => unexpected('archiveFolder'),
              onArchiveWorkspace: () => unexpected('archiveWorkspace'),
              onTerminateSessionBackgroundTasks: terminateSessionBackgroundTasks,
              onBeginRename: () => unexpected('beginRename'),
              onCommitRename: () => unexpected('commitRename'),
              onCancelRename: () => unexpected('cancelRename'),
              onEditingTitleChange: () => unexpected('editTitle'),
            },
          }}
        />
      ) : (
        <Probe {...options} />
      )}
      <ScopeSuspender {...options} />
    </I18nContext.Provider>
  )
}

function view() {
  const content = (
    <Suspense fallback={<p>Uncommitted sidebar scope</p>}>
      <Scene {...props} />
    </Suspense>
  )
  return props.strict ? <StrictMode>{content}</StrictMode> : content
}

window.sidebarBackgroundProof = {
  message: { open: (notice) => notices.push(notice), error: (notice) => notices.push(notice) },
  mount(options = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    controller = null
    props = {
      ids: ['A'],
      collapsed: false,
      mode: 'probe',
      strict: false,
      suspend: false,
      titleSuffix: '',
      ...options,
    }
    flushSync(() => root.render(view()))
  },
  render(patch) {
    props = { ...props, ...patch }
    flushSync(() => root.render(view()))
  },
  transition(patch) {
    props = { ...props, ...patch }
    startTransition(() => root.render(view()))
  },
  recover() {
    props = committedProps
    flushSync(() => root.render(view()))
  },
  refresh() {
    void controller.refresh()
  },
  request(method, input) {
    return new Promise((resolve, reject) =>
      requests.push({ method, input, resolve, reject, settled: false })
    )
  },
  complete(index, { data, failure, reject }) {
    const request = requests[index]
    if (request.settled) throw new Error('Receipt was already delivered')
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IPC', failure)))
    else request.resolve(Result.ok(data))
  },
  subscribe(listener) {
    listeners.add(listener)
    capturedListeners.push(listener)
    return () => listeners.delete(listener)
  },
  emit(event) {
    for (const listener of listeners) listener(event)
  },
  emitCaptured({ index, event }) {
    capturedListeners[index](event)
  },
  snapshot() {
    return {
      requests: requests.map(({ method, input, settled }) => ({ method, input, settled })),
      listeners: listeners.size,
      capturedListeners: capturedListeners.length,
      state: document.getElementById('background-state')
        ? JSON.parse(document.getElementById('background-state').textContent)
        : null,
      notices,
      unhandled,
      unexpectedCalls,
      suspended,
    }
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
    controller = null
  },
}
