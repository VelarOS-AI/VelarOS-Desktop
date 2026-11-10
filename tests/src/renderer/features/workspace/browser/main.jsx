// 用途：真实启动页、项目创建表单与会话动作；只替换资源与持久化端口。
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Result } from '@velaros-ai/velaros/core/result'

import { ChatEmptyPlaceholder } from '@/features/chat/surfaces/ChatEmptyPlaceholder'
import { ProjectWorkspaceSetupPlaceholder } from '@/features/project/ProjectWorkspaceSetupPlaceholder'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import { getSelectedChatSession } from '@/hooks/chat/state/session/chatSessionSelection.pure'
import { rendererIpc } from '@/ipc'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import '@velaros-ai/ui/styles/components/index.css'
import '@velaros-ai/ui/styles/components/product.css'

const writes = []
const roots = new Map()
let createdName = null
setChatState({ folders: [], sessions: [], activeFolderId: '' })
setChatDiskSessionHydrated(true)
window.workspaceProof = {
  invoke(kind, ...args) {
    if (kind === 'directory') return Promise.resolve(Result.ok('/work/opened-project'))
    if (kind === 'create') {
      createdName = args[0]
      return Promise.resolve(Result.ok('/work/' + args[0]))
    }
    if (kind === 'project') roots.set(args[0], args[1])
    if (kind === 'session' || kind === 'registry') {
      writes.push({ kind, snapshot: structuredClone(args[0].snapshot) })
      return Result.ok(undefined)
    }
    const root = roots.get(args[0]) ?? null
    return Promise.resolve(
      Result.ok({
        projectRoots: root ? [{ path: root, active: true }] : [],
        activeProjectRoot: root,
        browserSiteContext: null,
      })
    )
  },
  snapshot() {
    return { state: structuredClone(getChatState()), writes, createdName }
  },
}
function Fixture() {
  const [, refresh] = useState(0)
  const actions = useChatSessionActions({
    locale: 'zh-CN',
    flushSessionCache() {},
    bumpConversationVersion() {
      refresh((value) => value + 1)
    },
  })
  const active = useChatStore((state) => getSelectedChatSession(state.chat))
  const state = useChatStore((state) => state.chat)
  const launch = async (space) => {
    if (space === 'system') {
      actions.startNewChat()
      return
    }
    await actions.addWorkspaceToFolder(actions.startNewFolder(), space, {
      deferProjectBinding: true,
      forceNew: true,
    })
  }
  const bind = async (path) => {
    await actions.addWorkspaceToFolder(state.activeFolderId, 'project', { projectRef: path })
  }
  if (!active) return <ChatEmptyPlaceholder onLaunchWorkspace={launch} />
  if (active.space === 'project' && !active.rootPath)
    return (
      <ProjectWorkspaceSetupPlaceholder
        onOpenFolder={async () => {
          const path = Result.unwrap(await rendererIpc.system.pickDirectory())
          if (path) await bind(path)
        }}
        onCreateFolder={async (name) =>
          bind(Result.unwrap(await rendererIpc.project.createProjectDirectory(name)))
        }
        onOpenRecentProject={bind}
      />
    )
  return (
    <main data-workspace={active.space}>
      <output data-root>{active.rootPath ?? ''}</output>
      <button onClick={() => actions.clearActiveSessionSelection()}>home</button>
      <button
        onClick={() =>
          actions.addWorkspaceToFolder(state.activeFolderId, 'browser', { forceNew: true })
        }
      >
        add browser
      </button>
    </main>
  )
}
createRoot(document.getElementById('root')).render(<Fixture />)
