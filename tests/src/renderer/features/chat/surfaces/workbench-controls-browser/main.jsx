import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { IpcChannel } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import '@/errors'
import { ChatTopBarControls } from '@/features/chat/surfaces/ChatTopBarControls'
import { ChatWorkspaceStageChrome } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import '@/features/workbench/ProjectFileStage'
import { useExecutionResources } from '@/features/people/useExecutionResources'
import { useChatPersistence } from '@/hooks/chat/runtime/hooks/useChatPersistence'
import {
  getDisplayedChatSession,
  setChatDiskSessionHydrated,
} from '@/hooks/chat/runtime/models/chatStore'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const calls = []
const notices = []
const unhandled = []
const listeners = new Map()
const overview = { projectRoots: [], activeProjectRoot: null, browserSiteContext: null }
const people = [
  { id: '6e5d4d34-7329-417c-bfaf-7eb09428e356', name: '程墨', specialty: '项目统筹' },
  { id: '4fc74129-7db7-4b1b-944a-b27af0255748', name: '林乔', specialty: '前端开发' },
]
const projectPath = 'D:/项目/网站项目'
const recentProjects = ['D:/项目/桌面项目', 'D:/项目/历史项目']
const emitOverview = (sessionId) => {
  for (const listener of listeners.get(IpcChannel.Project_RootsChanged) ?? [])
    listener({ sessionId, overview: structuredClone(overview) })
}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
window.controlsProof = {
  notices,
  editorMounts: 0,
  editorUnmounts: 0,
  subscribe(channel, listener) {
    const set = listeners.get(channel) ?? new Set()
    listeners.set(channel, set)
    set.add(listener)
    return () => set.delete(listener)
  },
  invoke(channel, ...args) {
    calls.push({ channel, args: structuredClone(args) })
    const request = args[0]
    if (channel === IpcChannel.People_List) return Result.ok(people)
    if (channel === IpcChannel.Desktop_GetSpaceOverview) return Result.ok(structuredClone(overview))
    if (channel === IpcChannel.System_PickDirectory) return Result.ok(projectPath)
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
    if (channel === IpcChannel.Browser_ShowSessionWindow) {
      if (args.length !== 1 || typeof request.sessionId !== 'string' || !request.sessionId)
        throw Error('Browser request lost its product session identity')
      return Result.ok({
        site: null,
        url: '',
        title: '',
        visible: true,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: null,
      })
    }
    if (channel === IpcChannel.Project_ListDirectory)
      return Result.ok({ entries: [{ name: 'README.md', path: 'README.md', type: 'file' }] })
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
const noop = () => {}
setChatDiskSessionHydrated(true)
function Fixture() {
  useChatPersistence()
  const resources = useExecutionResources()
  const [open, setOpen] = useState(false)
  const session = getDisplayedChatSession()
  return (
    <div className="controls-fixture">
      <header className="controls-toolbar">
        <ChatTopBarControls
          resources={resources}
          filesOpen={open}
          onFilesOpenChange={setOpen}
          debugOpen={false}
          onToggleDebugPane={noop}
        />
      </header>
      <div className="controls-body">
        <ChatWorkspaceStageChrome
          sessionId={session.id}
          open={open}
          onOpenChange={setOpen}
          debugOpen={false}
          projectRoots={resources.overview?.projectRoots ?? []}
          projectRoot={resources.overview?.activeProjectRoot ?? null}
          workerThreads={[]}
          selectedWorkerThreadId={null}
          workerThreadOpenRequestKey={0}
          onSelectedWorkerThreadIdChange={noop}
          onOpenBrowserLink={async () => {}}
        >
          {({ onOpenProjectPath }) => (
            <section className="controls-chat">
              <h1>今天想完成什么？</h1>
              <input aria-label="消息草稿" defaultValue="未发送的需求" />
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
    <MemoryRouter>
      <Fixture />
    </MemoryRouter>
  </I18nContext.Provider>
)
