// 用途：真实 ChatPage、消息动作、选择与工作区同步，只控制 Main 与重展示/消息边界。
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

import { AppError, createAbortError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { userFacingError } from '@shared/UserFacingError'
import { useChatMessageActionViewModel } from '@/hooks/chat/messages/useChatMessageActionViewModel'
import { useExecutionResources } from '@/features/people/useExecutionResources'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatWorkspaceSessionSyncEffect } from '@/hooks/chat/runtime/hooks/useChat/useChatWorkspaceSessionSync'
import {
  chatStore,
  getChatState,
  getDisplayedChatSession,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import ChatPage from '@/pages/ChatPage'

const CandidateContext = createContext(null)
const never = new Promise(() => {})
const requests = []
const writes = []
const os = []
const notices = []
const unhandled = []
const unexpected = []
const stageIntents = []
const overviews = new Map()
const held = new Set()
const replies = []
let root
let actions
let setCandidate
let setLocale
let attemptedCandidate = null
let overrideMode = null

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function makeState() {
  const sessions = [
    createSession({
      id: 'A',
      personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f',
      folderId: 'folder',
      space: 'project',
      projectRef: '/work/A',
      createdAt: 1,
    }),
    createSession({
      id: 'B',
      personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f',
      folderId: 'folder',
      space: 'project',
      projectRef: '/work/B',
      createdAt: 1,
    }),
    createSession({
      id: 'C',
      personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f',
      folderId: 'folder',
      space: 'system',
      createdAt: 1,
    }),
    createSession({
      id: 'BrowserA',
      personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f',
      folderId: 'folder',
      space: 'browser',
      browserSiteUrl: 'https://a.example/',
      createdAt: 1,
    }),
    createSession({
      id: 'BrowserB',
      personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f',
      folderId: 'folder',
      space: 'browser',
      browserSiteUrl: 'https://b.example/',
      createdAt: 1,
    }),
  ]
  return {
    activeFolderId: 'folder',
    folders: [
      {
        ...createFolder({ id: 'folder', title: 'Files', createdAt: 1 }),
        memberSessionIds: sessions.map((session) => session.id),
        activeMemberSessionId: 'A',
      },
    ],
    sessions,
  }
}

function makeOverview(session) {
  const browser = session.space === 'browser'
  return {
    projectRoots:
      session.space === 'project'
        ? ['/work/A', '/work/B'].map((path) => ({
            path,
            active: path === session.rootPath,
            exists: true,
          }))
        : [],
    activeProjectRoot: session.rootPath,
    browserSiteContext: browser
      ? { url: session.browserSiteUrl, workspaceRoot: `/browser/${session.id}` }
      : null,
  }
}

function readRequest(kind, input) {
  return new Promise((resolve, reject) =>
    requests.push({ kind, input, resolve, reject, settled: false })
  )
}

function reply(kind, id) {
  if (!held.has(id)) return Promise.resolve(Result.ok(overviews.get(id)))
  return new Promise((resolve) => replies.push({ kind, id, resolve }))
}

function invoke(namespace, method, args) {
  const [id, value] = args
  if (
    (namespace === 'project' && method === 'onProjectRootsChanged') ||
    (namespace === 'browser' && method === 'onBrowserSiteChanged')
  )
    return () => {}
  if (namespace === 'desktop' && method === 'getDesktopSpaceOverview') return reply('overview', id)
  if (
    namespace === 'project' &&
    (method === 'setActiveProjectRoot' || method === 'addProjectRoot')
  ) {
    writes.push({ id, path: value, method })
    const overview = overviews.get(id)
    if (!overview) throw new Error(`Unknown fixture member ${id}`)
    overviews.set(id, {
      ...overview,
      activeProjectRoot: value,
      projectRoots: overview.projectRoots.map((root) => ({ ...root, active: root.path === value })),
    })
    return reply('root', id)
  }
  if (namespace === 'system' && method === 'setSystemWorkspaceActive') return reply('system', id)
  if (namespace === 'browser' && method === 'enterBrowserSite') {
    overviews.set(id, {
      ...overviews.get(id),
      browserSiteContext: { url: value, workspaceRoot: `/browser/${id}` },
    })
    return reply('browser', id)
  }
  if (namespace === 'browser' && method === 'setBrowserWorkspaceVisibility')
    return Promise.resolve(Result.ok(undefined))
  if (namespace === 'project' && method === 'readProjectFile') return readRequest('project', id)
  if (namespace === 'project' && method === 'listProjectDirectory')
    return readRequest('directory', id)
  if (namespace === 'chat' && method === 'readLocalAttachmentFile') return readRequest('system', id)
  if (namespace === 'browser' && method === 'readBrowserWorkspaceFile')
    return readRequest('browser', { sessionId: id, ...value })
  if (namespace === 'system' && (method === 'openPath' || method === 'revealPath')) {
    os.push({ method, id, path: value, directoryOnly: args[2] ?? false })
    if (overrideMode === 'held-os') return readRequest('os', { sessionId: id, path: value, method })
    return Promise.resolve(Result.ok({ opened: true, revealed: true }))
  }
  unexpected.push({ namespace, method, args })
  throw new Error(`Unexpected navigation fixture IO: ${namespace}.${method}`)
}

function useChatContext() {
  const state = useSyncExternalStore(chatStore.subscribe, getChatState, getChatState)
  const candidate = useContext(CandidateContext)
  const currentSession = candidate
    ? state.sessions.find((session) => session.id === candidate)
    : getDisplayedChatSession()
  if (candidate) attemptedCandidate = candidate
  actions = useChatSessionActions({
    locale: 'en-US',
    flushSessionCache: () => {},
    bumpConversationVersion: () => {},
  })
  useChatWorkspaceSessionSyncEffect({
    enabled: true,
    sessionId: currentSession.id,
    workspaceVersion: currentSession.workspaceVersion,
    activeWorkspaceContextRootPath: currentSession.rootPath,
    activeWorkspaceContextBrowserSiteUrl: currentSession.browserSiteUrl,
    activeWorkspaceContextSpace: currentSession.space,
    spaceSelectionApi: proof.ipc,
  })
  return {
    workspaceRefreshKey: 0,
    chatRuntime: {
      ...actions,
      currentSession,
    },
  }
}

function sessionVm({ chat }) {
  return {
    chrome: {},
    composer: {
      control: { input: {} },
      attachFiles: () => {
        throw new Error('Unexpected screenshot')
      },
    },
    conversation: {
      conversationState: { activeMemberSessionId: chat.chatRuntime.currentSession.id },
      isLanding: false,
    },
  }
}

function Pane({ sessionId, onOpenProjectPath, onOpenBrowserLink }) {
  const resources = useExecutionResources(sessionId)
  const [path, setPath] = useState('/work/B/file.txt')
  const host =
    overrideMode === 'absent' || overrideMode === 'held-os'
      ? undefined
      : overrideMode
        ? async () => {
            if (overrideMode === 'held-host')
              return Result.unwrap(await readRequest('host', { sessionId, path }))
            if (overrideMode === 'cancel') throw createAbortError()
            if (overrideMode === 'reject') throw new AppError('IO', 'Real host failure')
            if (overrideMode === 'false') return false
          }
        : onOpenProjectPath
  const view = useChatMessageActionViewModel({
    sessionId,
    activeProjectRoot: null,
    projectRoots: [],
    onOpenProjectPath: host,
    message: {
      id: 'action',
      role: 'assistant',
      blocks: [
        {
          type: 'tool-call',
          toolCallId: 'file',
          toolName: 'open_path',
          args: {},
          result: { path },
          isRunning: false,
        },
      ],
      timestamp: 1,
    },
  })
  const row = view.actionRows[0]
  return (
    <section data-current-member={sessionId}>
      <input
        aria-label="File path"
        value={path}
        onChange={(event) => setPath(event.target.value)}
      />
      <button
        onClick={() => {
          void view.openPathInLight(path)
        }}
      >
        Body link
      </button>
      <button onClick={() => row.onClick(row.item)}>File action</button>
      <button onClick={() => row.onReveal(row.item)}>Reveal action</button>
      <button onClick={() => void onOpenBrowserLink('https://preview.example/target')}>
        Web link
      </button>
      <button onClick={resources.showFiles}>Show files</button>
    </section>
  )
}

function rememberIntent(sessionId, path, consume) {
  if (path && !stageIntents.some((intent) => intent.consume === consume))
    stageIntents.push({ sessionId, path, consume })
}

function WorkspaceChrome(props) {
  const path = props.requestedWorkspacePath ?? props.requestedSystemWorkspacePath
  const consume = props.requestedWorkspacePath
    ? props.onRequestedWorkspacePathConsumed
    : props.onRequestedSystemWorkspacePathConsumed
  useLayoutEffect(
    () => rememberIntent(props.sessionId, path, consume),
    [consume, path, props.sessionId]
  )
  return (
    <section
      data-stage={props.resourceModule?.active ? undefined : props.sessionId}
      data-root-ready={props.isSystemWorkspaceActive || !!props.workspaceRootPath}
      data-preview-root={props.workspaceRootPath ?? ''}
      data-preview-space={props.activeWorkspaceSpace}
    >
      {!props.resourceModule?.active && <output aria-label="Opened file">{path ?? ''}</output>}
      {props.children({})}
      {props.resourceModule?.active && props.resourceModule.content}
    </section>
  )
}

function BrowserStage(props) {
  useLayoutEffect(
    () =>
      rememberIntent(
        props.sessionId,
        props.requestedBrowserWorkspacePath,
        props.onRequestedBrowserWorkspacePathConsumed
      ),
    [
      props.onRequestedBrowserWorkspacePathConsumed,
      props.requestedBrowserWorkspacePath,
      props.sessionId,
    ]
  )
  return (
    <section
      data-stage={props.sessionId}
      data-root-ready={!!props.browserContext}
      data-resource-view="browser"
      data-page-url={props.browserContext?.url ?? ''}
    >
      <output aria-label="Browser URL">{props.browserContext?.url ?? 'Browser start page'}</output>
      <output aria-label="Opened file">{props.requestedBrowserWorkspacePath ?? ''}</output>
    </section>
  )
}

function CandidateGate() {
  if (useContext(CandidateContext)) throw never
  return null
}

function Fixture() {
  const [candidate, updateCandidate] = useState(null)
  setCandidate = updateCandidate
  return (
    <Suspense fallback={<p>Candidate pending</p>}>
      <CandidateContext.Provider value={candidate}>
        <ChatPage conversationRefreshKey={0} />
        <CandidateGate />
      </CandidateContext.Provider>
    </Suspense>
  )
}

function LocalizedFixture() {
  const [locale, updateLocale] = useState('en-US')
  setLocale = updateLocale
  return (
    <I18nContext.Provider
      value={{
        locale,
        t: (key, params) => translateMessage(locale, key, params),
        setLocale: async (next) => updateLocale(next),
      }}
    >
      <Fixture />
    </I18nContext.Provider>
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
  useChatContext,
  sessionVm,
  Pane,
  WorkspaceChrome,
  BrowserStage,
  message: { open: (notice) => notices.push(notice), error: (notice) => notices.push(notice) },
  mount({ member = 'A', host = null } = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    localStorage.clear()
    requests.length =
      writes.length =
      os.length =
      notices.length =
      unhandled.length =
      unexpected.length =
      stageIntents.length =
      replies.length =
        0
    held.clear()
    overviews.clear()
    overrideMode = host
    attemptedCandidate = null
    const state = makeState()
    state.folders[0].activeMemberSessionId = member
    for (const session of state.sessions) overviews.set(session.id, makeOverview(session))
    flushSync(() => {
      setChatState(state)
      root.render(<LocalizedFixture />)
    })
  },
  select(member) {
    flushSync(() => actions.selectSession('folder', member))
  },
  setLocale(next) {
    flushSync(() => setLocale(next))
  },
  completeLocalized(index) {
    const request = requests[index]
    request.settled = true
    request.resolve(
      JSON.parse(
        JSON.stringify(
          Result.fail(
            userFacingError('UNAVAILABLE', 'Fixture is preparing.', {
              key: 'errors.conversation.sessionPreparing',
            })
          )
        )
      )
    )
  },
  hold(member) {
    held.add(member)
  },
  release(member) {
    held.delete(member)
    for (const pending of replies.filter((reply) => reply.id === member))
      pending.resolve(Result.ok(overviews.get(member)))
  },
  complete(index, { failure, reject } = {}) {
    const request = requests[index]
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else
      request.resolve(
        Result.ok({ path: request.input.path, content: 'file', truncated: false, entries: [] })
      )
  },
  consume(index) {
    flushSync(() => stageIntents[index].consume())
  },
  attempt(member) {
    startTransition(() => setCandidate(member))
  },
  abandon() {
    flushSync(() => setCandidate(null))
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  snapshot() {
    const session = getDisplayedChatSession()
    return {
      member: session.id,
      resourceView: session.resourceView,
      execution: {
        personId: session.personId,
        rootPath: session.rootPath,
        space: session.space,
        workspaceVersion: session.workspaceVersion,
      },
      mainActiveProjectRoot: overviews.get(session.id)?.activeProjectRoot ?? null,
      attemptedCandidate,
      requests: requests.map(({ kind, input, settled }) => ({ kind, input, settled })),
      writes,
      os,
      notices,
      unexpected,
      unhandled,
      intents: stageIntents.map(({ sessionId, path }) => ({ sessionId, path })),
    }
  },
}
window.fileNavigationProof = proof
