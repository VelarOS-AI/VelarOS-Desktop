// 用途：真实 workspace hook、浏览器动作面和 ChatPage，只控制 Main 与重展示/反馈边界。
import {
  createContext,
  startTransition,
  Suspense,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createMemoryTransport } from '@velaros-ai/velaros/core/logger'
import { Result } from '@velaros-ai/velaros/core/result'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { userFacingError } from '@shared/UserFacingError'
import { ChatBrowserStageSurface } from '@/features/browser/ChatBrowserStageSurface'
import { useChatBrowserWorkspaceSurface } from '@/features/browser/hooks/useChatBrowserWorkspaceSurface/index'
import {
  chatStore,
  getChatState,
  getDisplayedChatSession,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { selectFolderMemberSession } from '@/hooks/chat/state/session/chatFolderState'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { readMessage } from '@/i18n/core/i18n.shared'
import ChatPage from '@/pages/ChatPage'

const CandidateContext = createContext(null)
const never = new Promise(() => {})
const requests = []
const reads = []
const notices = []
const outcomes = []
const unhandled = []
const unexpected = []
const listeners = []
const overviews = new Map()
const logTransport = createMemoryTransport({ id: 'workspace-io-proof', limit: 2000 })
Log.configure({ level: 'trace', consoleEnabled: false })
Log.addTransport(logTransport)
let root
let settings
let updateFrame
let current
let homeCount = 0
let attempted = null
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function overview(id, url) {
  return {
    projectRoots: [],
    activeProjectRoot: null,
    browserSiteContext: url ? { url, workspaceRoot: `/browser/${id}` } : null,
  }
}

function listen(kind, callback) {
  const listener = { kind, callback, active: true }
  listeners.push(listener)
  return () => {
    listener.active = false
  }
}

function pending(kind, id, value, receipt) {
  return new Promise((resolve, reject) =>
    requests.push({ kind, id, value, receipt, resolve, reject, accepted: false, settled: false })
  )
}

function invoke(namespace, method, args) {
  const [id, value, options] = args
  if (namespace === 'desktop' && method === 'getDesktopSpaceOverview') {
    reads.push(id)
    const receipt = structuredClone(overviews.get(id))
    if (settings.failInitialRead) {
      settings.failInitialRead = false
      return Promise.resolve(
        Result.fail(
          userFacingError('PERMISSION', 'Initial Main overview denied', {
            key: 'errors.workspaceRoots.managedDirectory',
          })
        )
      )
    }
    return settings.holdLoads
      ? pending('read', id, null, receipt)
      : Promise.resolve(Result.ok(receipt))
  }
  if (namespace === 'project' && method === 'onProjectRootsChanged') return listen('project', id)
  if (namespace === 'browser' && method === 'onBrowserSiteChanged') return listen('browser', id)
  if (
    namespace === 'browser' &&
    (method === 'onBrowserViewportChanged' || method === 'onBrowserPageCaptureFreeze')
  )
    return listen(method, id)
  if (
    namespace === 'browser' &&
    (method === 'detachBrowserPage' || method === 'setBrowserWorkspaceVisibility')
  )
    return Promise.resolve(Result.ok(undefined))
  if (namespace === 'browser' && method === 'enterBrowserSite')
    return pending('enter', id, value, overview(id, value))
  if (namespace === 'browser' && method === 'leaveBrowserSite')
    return pending('leave', id, null, overview(id, null))
  if (namespace === 'browser' && method === 'navigateBrowserPage')
    return pending('navigate', id, options.url, {
      url: options.url,
      title: 'Navigated',
      canGoBack: true,
      canGoForward: false,
    })
  unexpected.push({ namespace, method, args })
  throw new Error(`Unexpected workspace fixture IO ${namespace}.${method}`)
}

function mainAccept(index, broadcast = false) {
  const request = requests[index]
  if (request.kind !== 'enter' && request.kind !== 'leave')
    throw new Error('Only Main workspace writes can be accepted')
  request.accepted = true
  overviews.set(request.id, request.receipt)
  if (broadcast) emitBrowser(request.id, request.receipt)
}

function emitBrowser(id, next) {
  overviews.set(id, next)
  for (const listener of listeners.filter(
    (listener) => listener.active && listener.kind === 'browser'
  ))
    listener.callback({ sessionId: id, overview: next })
}

function useCapture(workspace, sessionId) {
  useLayoutEffect(() => {
    current = { workspace, sessionId }
    return () => {
      if (current?.workspace === workspace) current = null
    }
  })
}

function Probe({ sessionId, refreshKey }) {
  const candidate = useContext(CandidateContext)
  if (candidate) attempted = candidate
  const id = candidate ?? sessionId
  const workspace = useSessionWorkspace(id, refreshKey)
  useCapture(workspace, id)
  return <WorkspaceReadout workspace={workspace} sessionId={id} />
}

function WorkspaceReadout({ workspace, sessionId }) {
  return (
    <section data-workspace-member={sessionId} data-workspace-busy={workspace.isMutating}>
      <output aria-label="Workspace URL">
        {workspace.overview?.browserSiteContext?.url ?? ''}
      </output>
      <output aria-label="Overview ready">{workspace.overview ? 'ready' : 'unknown'}</output>
    </section>
  )
}

function SurfaceProbe({ sessionId, refreshKey }) {
  const workspace = useSessionWorkspace(sessionId, refreshKey)
  const persisted = workspace.persistedWorkspace
  const browserSurface = useChatBrowserWorkspaceSurface({
    sessionId,
    browserContext: workspace.overview?.browserSiteContext ?? null,
    enterBrowserSite: workspace.enterBrowserSite,
    leaveBrowserSite: workspace.leaveBrowserSite,
    persistedBrowserSiteUrls: persisted.browserSiteUrls,
    persistedBrowserNavigationHistory: persisted.browserNavigationHistory,
    persistedBrowserNavigationHistoryIndex: persisted.browserNavigationHistoryIndex,
  })
  useCapture(workspace, sessionId)
  return (
    <>
      <WorkspaceReadout workspace={workspace} sessionId={sessionId} />
      <button onClick={() => browserSurface.openBrowserLink('https://same.example/new')}>
        Cold enter
      </button>
      <ChatBrowserStageSurface
        browserSurface={{ ...browserSurface, isBrowserLayoutActive: true }}
        chatPane={<p>Chat</p>}
        fullChatPane={<p>Chat</p>}
        chromeState={{ browserChatPopoutOpen: false }}
        initialBrowserSideChatOpen={false}
        isWorkspaceMutating={workspace.isMutating}
        sessionId={sessionId}
        onOpenBrowserHome={() => {
          homeCount++
        }}
      />
    </>
  )
}

function Header({ onOpenBrowserHome, onNavigateAddress, onSelectBrowserSite }) {
  return (
    <section data-header-ports>
      <button
        onClick={() => {
          void onOpenBrowserHome()
        }}
      >
        Home
      </button>
      <button
        onClick={() => {
          void onNavigateAddress('https://same.example/another')
        }}
      >
        Address
      </button>
      <button onClick={() => onSelectBrowserSite('https://same.example/saved')}>Saved site</button>
    </section>
  )
}

function useChatContext() {
  useSyncExternalStore(chatStore.subscribe, getChatState, getChatState)
  return {
    workspaceRefreshKey: 0,
    chatRuntime: {
      currentSession: getDisplayedChatSession(),
      addWorkspaceToFolder: () => {
        throw new Error('New-member bridge is outside this fixture')
      },
    },
  }
}

function sessionVm({ chat }) {
  return {
    chrome: {},
    composer: { control: { input: {} } },
    conversation: {
      conversationState: { activeMemberSessionId: chat.chatRuntime.currentSession.id },
      isLanding: false,
    },
  }
}

function Pane({ sessionId, onOpenBrowserLink }) {
  return (
    <section data-page-member={sessionId}>
      <button
        onClick={() => {
          void onOpenBrowserLink('https://same.example/new')
        }}
      >
        Page web link
      </button>
    </section>
  )
}

function PageBrowser({ chatPane, sessionId, browserContext }) {
  return (
    <section data-page-ready={browserContext ? sessionId : ''}>
      <output aria-label="Page browser URL">{browserContext?.url ?? ''}</output>
      {chatPane}
    </section>
  )
}

function CandidateGate() {
  if (useContext(CandidateContext)) throw never
  return null
}

function Fixture() {
  const [frame, setFrame] = useState({ sessionId: settings.member, refreshKey: 0, candidate: null })
  updateFrame = setFrame
  return (
    <Suspense fallback={<p>Pending candidate</p>}>
      <CandidateContext.Provider value={frame.candidate}>
        {settings.mode === 'page' ? (
          <ChatPage conversationRefreshKey={0} />
        ) : settings.mode === 'surface' ? (
          <SurfaceProbe {...frame} />
        ) : (
          <Probe {...frame} />
        )}
        <CandidateGate />
      </CandidateContext.Provider>
    </Suspense>
  )
}

const proof = {
  ipc: new Proxy(
    {},
    {
      get: (_, namespace) =>
        new Proxy(
          {},
          {
            get:
              (_, method) =>
              (...args) =>
                invoke(namespace, method, args),
          }
        ),
    }
  ),
  Header,
  useChatContext,
  sessionVm,
  Pane,
  PageBrowser,
  message: { open: (notice) => notices.push(notice), error: (notice) => notices.push(notice) },
  mount(options = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    localStorage.clear()
    requests.length =
      reads.length =
      notices.length =
      outcomes.length =
      unhandled.length =
      unexpected.length =
      listeners.length =
        0
    logTransport.clear()
    homeCount = 0
    attempted = null
    settings = { mode: 'probe', member: 'A', context: true, holdLoads: false, ...options }
    const sessions = ['A', 'B'].map((id) =>
      createSession({
        id,
        folderId: 'folder',
        space: 'browser',
        browserSiteUrl: settings.context ? 'https://same.example/base' : null,
        createdAt: 1,
      })
    )
    overviews.clear()
    for (const session of sessions)
      overviews.set(
        session.id,
        overview(session.id, settings.context ? 'https://same.example/base' : null)
      )
    const folder = {
      ...createFolder({ id: 'folder', title: 'Browser workspaces', createdAt: 1 }),
      memberSessionIds: ['A', 'B'],
      activeMemberSessionId: settings.member,
    }
    flushSync(() => {
      setChatState({ activeFolderId: folder.id, folders: [folder], sessions })
      root.render(<Fixture />)
    })
  },
  switch(member) {
    flushSync(() => {
      setChatState((state) => selectFolderMemberSession(state, member))
      updateFrame((frame) => ({ ...frame, sessionId: member, candidate: null }))
    })
  },
  refresh() {
    flushSync(() => updateFrame((frame) => ({ ...frame, refreshKey: frame.refreshKey + 1 })))
  },
  holdLoads(value) {
    settings.holdLoads = value
  },
  retry(index) {
    notices[index].onAction()
  },
  run(kind, url = 'https://same.example/new') {
    const index = outcomes.length
    const outcome = { kind, settled: false, member: current.sessionId }
    outcomes.push(outcome)
    const promise =
      kind === 'enter'
        ? current.workspace.enterBrowserSite(url)
        : current.workspace.leaveBrowserSite()
    void promise.then(
      () => {
        outcome.settled = true
        outcome.result = 'fulfilled'
      },
      (error) => {
        outcome.settled = true
        outcome.result = 'rejected'
        outcome.name = error.name
        outcome.message = error.message
        outcome.code = error.code
        outcome.context = error.context
      }
    )
    return index
  },
  accept(index, broadcast = false) {
    mainAccept(index, broadcast)
  },
  complete(index, { failure, reject, abort = false } = {}) {
    const request = requests[index]
    request.settled = true
    if (reject) {
      request.reject(new Error(reject))
      return
    }
    if (abort) {
      request.reject(new DOMException('Cancelled Main request', 'AbortError'))
      return
    }
    if (failure) {
      request.resolve(
        Result.fail(
          userFacingError(
            'PERMISSION',
            failure,
            { key: 'errors.workspaceRoots.managedDirectory' },
            { context: { evidence: 'original Main context' } }
          )
        )
      )
      return
    }
    if (!request.accepted && (request.kind === 'enter' || request.kind === 'leave'))
      mainAccept(index)
    request.resolve(Result.ok(request.receipt))
  },
  broadcast(member, url) {
    flushSync(() => emitBrowser(member, overview(member, url)))
  },
  attempt(member) {
    startTransition(() => updateFrame((frame) => ({ ...frame, candidate: member })))
  },
  abandon() {
    flushSync(() => updateFrame((frame) => ({ ...frame, candidate: null })))
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  snapshot() {
    return {
      current: current?.sessionId ?? null,
      attempted,
      homeCount,
      requests: requests.map(({ kind, id, value, settled, accepted }) => ({
        kind,
        id,
        value,
        settled,
        accepted,
      })),
      reads,
      outcomes,
      unexpected,
      unhandled,
      notices: notices.map(({ title, description, actionLabel }) => ({
        title,
        description,
        actionLabel,
      })),
      logs: logTransport.records
        .filter((record) => record.kind === 'message')
        .map((record) => ({
          scope: record.scope,
          message: record.message,
          error: AppError.getMessage(record.error),
        })),
      permissionDescription: readMessage('en-US', 'errors.workspaceRoots.managedDirectory'),
    }
  },
}
window.workspaceIoProof = proof
