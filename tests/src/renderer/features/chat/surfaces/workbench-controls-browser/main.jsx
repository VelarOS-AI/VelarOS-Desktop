import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { IpcChannel } from '@velaros/ipc'

import {
  ConversationBlockHooksProvider,
  ConversationLocalizationProvider,
  ConversationRenderSlotsProvider,
  createConversationRenderSlots,
} from '@velaros-ai/ui/conversation'
import { Result } from '@velaros-ai/velaros/core/result'

import '@/errors'
import { WorkerThreadPanel } from '@/components/chat/conversation/worker-threads/WorkerThreadPanel'
import { TopBar } from '@/components/shell/TopBar'
import { ChatCommandConsoleWindow } from '@/features/chat/surfaces/ChatCommandConsoleWindow'
import { ChatSessionTitle } from '@/features/chat/surfaces/ChatSessionTitle'
import { ChatTopBarControls } from '@/features/chat/surfaces/ChatTopBarControls'
import { ChatTopBarResources } from '@/features/chat/surfaces/ChatTopBarResources'
import { ChatWorkspaceStageChrome } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import {
  setChatCommandConsoleOpen,
  useChatCommandConsoleWindowState,
} from '@/features/chat/surfaces/chatCommandConsoleOpenStore'
import '@/features/workbench/ProjectFileStage'
import { useFeatureEnabled } from '@/features/features/useFeatureCatalog'
import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { createFeatureCatalog } from '/tests/src/renderer/fixtures/featureCatalog.js'
import { useExecutionResources } from '@/features/people/useExecutionResources'
import { useChatPersistence } from '@/hooks/chat/runtime/hooks/useChatPersistence'
import {
  getDisplayedChatSession,
  setChatDiskSessionHydrated,
  setChatState,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import { desktopConversationBlockHooks } from '@/runtime/conversation/desktopConversationBlockHooks'
import { desktopConversationRenderSlots } from '@/runtime/conversation/desktopConversationRenderSlots'
import {
  projectConversationWorkerThreadForUi,
  projectProductConversationMessageForUi,
} from '@/runtime/conversation/projectProductConversationForUi'

const calls = []
const notices = []
let browserVisible = false
const unhandled = []
const listeners = new Map()
const overview = { projectRoots: [], activeProjectRoot: null, browserSiteContext: null }
const people = [
  { id: '6e5d4d34-7329-417c-bfaf-7eb09428e356', name: '程墨', specialty: '项目统筹' },
  {
    id: '4fc74129-7db7-4b1b-944a-b27af0255748',
    name: '林乔',
    specialty: '前端开发',
    portrait:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
  },
  ...Array.from({ length: 8 }, (_, index) => ({
    id: `f2964571-eb71-47d4-8328-${String(index).padStart(12, '0')}`,
    name: `成员 ${index + 1}`,
    specialty: '设计',
  })),
].map((person) => ({
  ...person,
  templateId: person.id,
  tags: [],
  configuration: { capabilities: person.name === '林乔' ? ['ui-review'] : [] },
}))
const projectPath = 'D:/项目/网站项目'
const reviewProjects = [
  { root: projectPath, paths: ['README.md', 'docs/guide.md'] },
  { root: 'D:/项目/桌面项目', paths: ['notes.md'] },
].map(({ root, paths }) => ({
  root,
  files: paths.map((path) => ({
    root,
    path,
    status: 'modified',
    additions: 1,
    deletions: 1,
    binary: false,
    patchOmitted: false,
    patches: [`--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-before\n+after\n`],
    statsOmitted: false,
  })),
  omittedFiles: 0,
  error: null,
}))
const reviewedMessage = projectProductConversationMessageForUi({
  id: 'reviewed',
  role: 'assistant',
  timestamp: 1,
  blocks: [],
  runChanges: {
    capturedAt: 2,
    projects: reviewProjects,
  },
})
const recentProjects = [
  'D:/项目/桌面项目',
  'D:/项目/历史项目',
  ...Array.from({ length: 8 }, (_, index) => `D:/项目/参考目录 ${index + 1}`),
]
const catalog = createFeatureCatalog(['people', '@velaros-ai/skill-project'])
const emitOverview = (sessionId) => {
  for (const listener of listeners.get(IpcChannel.Project_RootsChanged) ?? [])
    listener({ sessionId, overview: structuredClone(overview) })
}
function workerThread(threadId, agentId, agentName, title, startedAt, history = []) {
  return {
    threadId,
    agentId,
    agentName,
    title,
    startedAt,
    updatedAt: startedAt + 10,
    status: 'completed',
    input: `请完成${title}并列出依据。`,
    output: null,
    error: null,
    model: null,
    phase: null,
    subagentType: null,
    messages: [
      ...history,
      {
        id: threadId,
        role: 'assistant',
        timestamp: startedAt + 5,
        blocks: [{ type: 'text', text: `${title}的回答` }],
      },
    ],
  }
}

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
let directoryDialog
window.controlsProof = {
  holdDirectory() {
    directoryDialog = Promise.withResolvers()
  },
  selectDirectory(path) {
    directoryDialog.resolve(Result.ok(path))
    directoryDialog = undefined
  },
  notices,
  editorMounts: 0,
  editorUnmounts: 0,
  addWorkers() {
    const first = workerThread('first', 'agent-a', 'Atlas', '第一项调研', 100)
    const resumed = workerThread('resumed', 'agent-a', 'Atlas', '续做调研', 200, first.messages)
    const other = workerThread('other', 'agent-b', 'Beacon', '独立任务', 150)
    const sessionId = getDisplayedChatSession().id
    setChatState((state) => ({
      ...state,
      sessions: state.sessions.map((session) =>
        session.id === sessionId
          ? { ...session, title: '工作台调研', workerThreads: [first, other, resumed] }
          : session
      ),
    }))
  },
  catalog,
  subscribe(channel, listener) {
    if (channel === IpcChannel.Features_Changed) return catalog.onFeaturesChanged(listener)
    const set = listeners.get(channel) ?? new Set()
    listeners.set(channel, set)
    set.add(listener)
    return () => set.delete(listener)
  },
  invoke(channel, ...args) {
    calls.push({ channel, args: structuredClone(args) })
    const request = args[0]
    if (channel === IpcChannel.Features_List) return catalog.listFeatures()
    if (channel === IpcChannel.People_List) return Result.ok(people)
    if (channel === IpcChannel.Desktop_GetSpaceOverview) return Result.ok(structuredClone(overview))
    if (channel === IpcChannel.System_PickDirectory)
      return directoryDialog?.promise ?? Result.ok(projectPath)
    if (channel === IpcChannel.Project_ListRecent) return Result.ok([...recentProjects])
    if (channel === IpcChannel.Project_AddRoot || channel === IpcChannel.Project_SetActiveRoot) {
      const recentIndex = recentProjects.indexOf(request.path)
      if (recentIndex >= 0) recentProjects.splice(recentIndex, 1)
      recentProjects.unshift(request.path)
      if (!overview.projectRoots.some((entry) => entry.path === request.path))
        overview.projectRoots.push({ path: request.path, active: false, exists: true })
      overview.activeProjectRoot = request.path
      overview.projectRoots.forEach((entry) => {
        entry.active = entry.path === request.path
      })
      emitOverview(request.sessionId)
      return Result.ok(structuredClone(overview))
    }
    if (channel === IpcChannel.Project_RemoveRoot) {
      overview.projectRoots = overview.projectRoots.filter((entry) => entry.path !== request.path)
      if (overview.activeProjectRoot === request.path) overview.activeProjectRoot = null
      emitOverview(request.sessionId)
      return Result.ok(structuredClone(overview))
    }
    if (channel === IpcChannel.Browser_ToggleSessionWindow) {
      if (args.length !== 1 || typeof request.sessionId !== 'string' || !request.sessionId)
        throw Error('Browser request lost its product session identity')
      browserVisible = !browserVisible
      return Result.ok({
        site: null,
        url: '',
        title: '',
        visible: browserVisible,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: null,
      })
    }
    if (channel === IpcChannel.App_FocusCommandConsoleWindow) return true
    if (channel === IpcChannel.Project_ListDirectory) {
      const name = request.projectRoot === projectPath ? 'README.md' : 'notes.md'
      return Result.ok({ entries: [{ name, path: name, type: 'file' }] })
    }
    if (channel === IpcChannel.Project_GetGitStatus) return Result.ok({ entries: [] })
    if (channel === IpcChannel.Project_ReadFile)
      return Result.ok({
        path: request.path,
        content: '项目说明',
        truncated: false,
        revision: null,
      })
    if (channel === IpcChannel.System_ReadLocalAttachmentFile) {
      const data = new TextEncoder().encode(request.path)
      const result = Result.ok({
        path: request.path,
        name: request.path.split('/').at(-1),
        data,
        size: data.length,
        mediaType: 'text/plain',
      })
      if (request.path.endsWith('slow.txt')) {
        return new Promise((resolve) => setTimeout(resolve, 150, result))
      }
      return result
    }
    if (
      [
        IpcChannel.Project_SetFileWatch,
        IpcChannel.Chat_SaveFolderRegistry,
        IpcChannel.Chat_SaveSessionState,
        IpcChannel.Chat_SaveFolderRegistrySync,
        IpcChannel.Chat_SaveSessionStateSync,
      ].includes(channel)
    )
      return Result.ok(undefined)
    throw Error(`Unexpected boundary call: ${channel}`)
  },
  snapshot() {
    return structuredClone({
      calls,
      notices,
      browserVisible,
      unhandled,
      overview,
      editorMounts: this.editorMounts,
      editorUnmounts: this.editorUnmounts,
      personId: getDisplayedChatSession().personId,
    })
  },
}
const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
const renderSlots = createConversationRenderSlots()
setChatDiskSessionHydrated(true)
function Fixture() {
  useChatPersistence()
  const projectsEnabled = useFeatureEnabled(DesktopFeatureIds.project)
  const resources = useExecutionResources(projectsEnabled)
  const consoleWindow = useChatCommandConsoleWindowState()
  const [open, onChange] = useState(false)
  const sidePanel = { open, onChange }
  const [debugOpen, setDebugOpen] = useState(false)
  const session = useChatStore(getDisplayedChatSession)
  return (
    <div className="controls-fixture">
      {consoleWindow.open && (
        <ChatCommandConsoleWindow
          title="控制台"
          activationRequest={consoleWindow.activationRequest}
          onClose={() => setChatCommandConsoleOpen(false)}
        >
          <main>控制台内容</main>
        </ChatCommandConsoleWindow>
      )}
      <div className="controls-toolbar">
        <TopBar
          leftSlot={<ChatTopBarResources resources={resources} />}
          centerSlot={<ChatSessionTitle />}
          rightSlot={
            <ChatTopBarControls
              resources={resources}
              sidePanel={sidePanel}
              debugOpen={debugOpen}
              onToggleDebugPane={setDebugOpen}
            />
          }
        />
      </div>
      <div className="controls-body">
        <ChatWorkspaceStageChrome
          sessionId={session.id}
          sidePanel={sidePanel}
          debugOpen={false}
          projectRoots={resources.overview?.projectRoots ?? []}
          projectRoot={resources.overview?.activeProjectRoot ?? null}
          workerThreads={session.workerThreads}
          onOpenBrowserLink={async () => {}}
          onSelectFileProject={resources.selectProject}
        >
          {({
            onOpenProjectPath,
            onOpenWorkerThread,
            selectedWorkerThreadId,
            onReviewFileChanges,
          }) => (
            <section className="controls-chat">
              <h1>今天想完成什么？</h1>
              <input aria-label="消息草稿" defaultValue="未发送的需求" />
              {resources.overview?.projectRoots.some(({ path }) => path === projectPath) &&
                desktopConversationRenderSlots.messageFileChangeSummary({
                  message: reviewedMessage,
                  onReviewEntries: onReviewFileChanges,
                })}
              <WorkerThreadPanel
                sessionId={session.id}
                threads={session.workerThreads.map(projectConversationWorkerThreadForUi)}
                selectedThreadId={selectedWorkerThreadId}
                onOpenThread={onOpenWorkerThread}
              />
              <button
                type="button"
                onClick={() => {
                  onOpenProjectPath('file:///D:/%E8%BE%93%E5%87%BA/slow.txt')
                  onOpenProjectPath('D:/输出/fast.txt')
                }}
              >
                打开两个附件
              </button>
              <button
                type="button"
                onClick={() => onOpenProjectPath('file://localhost/D:/%E8%BE%93%E5%87%BA/fast.txt')}
              >
                重开同一附件
              </button>
            </section>
          )}
        </ChatWorkspaceStageChrome>
      </div>
    </div>
  )
}
createRoot(document.getElementById('root')).render(
  <I18nContext.Provider value={i18n}>
    <ConversationLocalizationProvider value={i18n}>
      <ConversationRenderSlotsProvider slots={renderSlots}>
        <ConversationBlockHooksProvider value={desktopConversationBlockHooks}>
          <MemoryRouter>
            <Fixture />
          </MemoryRouter>
        </ConversationBlockHooksProvider>
      </ConversationRenderSlotsProvider>
    </ConversationLocalizationProvider>
  </I18nContext.Provider>
)
