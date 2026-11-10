// 用途：真实工作区入口和持久化链，只控制资源 IPC 与账号事件。
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import { startPersonWork } from '@/features/people/personWork'
import { WorkspaceStartSurface } from '@/features/workspace/WorkspaceLauncher'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { createFolder } from '@/hooks/chat/state/session/chatSessionFactories'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import '@velaros-ai/ui/styles/components/index.css'
import '@velaros-ai/ui/styles/components/product.css'

const writes = []
const listeners = new Map()
const pending = []
const unhandled = []
let holdDirectory = false
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
setChatState({ folders: [], sessions: [], activeFolderId: '' })
setChatDiskSessionHydrated(true)
const person = {
  id: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad',
  name: 'Lin',
  templateId: 'engineering',
  templateVersion: 1,
  createdAt: 1,
  configuration: {
    instructions: 'Implement the task.',
    preferences: { language: 'auto', responseStyle: 'concise' },
    capabilities: [],
    tools: ['velaros:project'],
  },
}
window.workspaceProof = {
  invoke(kind, ...args) {
    if (kind === 'directory') {
      if (holdDirectory) return new Promise((resolve) => pending.push(resolve))
      return Promise.resolve(Result.ok('/work/project'))
    }
    if (kind === 'project')
      return Promise.resolve(
        Result.ok({
          projectRoots: [{ path: args[1] }],
          activeProjectRoot: args[1],
          browserSiteContext: null,
        })
      )
    if (kind === 'browser')
      return Promise.resolve(
        Result.ok({
          projectRoots: [],
          activeProjectRoot: null,
          browserSiteContext: { url: args[1], workspaceRoot: '/work/browser' },
        })
      )
    if (kind === 'session' || kind === 'registry') {
      writes.push({ kind, snapshot: structuredClone(args[0].snapshot) })
      return Result.ok(undefined)
    }
    throw new Error(`Unexpected IPC: ${kind}`)
  },
  subscribe(kind, callback) {
    const callbacks = listeners.get(kind) ?? new Set()
    listeners.set(kind, callbacks)
    callbacks.add(callback)
    return () => callbacks.delete(callback)
  },
  holdDirectory() {
    holdDirectory = true
  },
  releaseDirectory() {
    holdDirectory = false
    pending.shift()?.(Result.ok('/work/stale'))
  },
  invalidateAccount() {
    for (const callback of listeners.get('account') ?? []) callback()
  },
  switchGroup() {
    const group = createFolder()
    setChatState((state) => ({
      ...state,
      folders: [group, ...state.folders],
      activeFolderId: group.id,
    }))
  },
  addPerson() {
    return startPersonWork(person, getChatState().activeFolderId)
  },
  snapshot() {
    const state = getChatState()
    return {
      groups: structuredClone(state.folders),
      sessions: state.sessions.map(({ id, personId, space, rootPath, browserSiteUrl }) => ({
        id,
        personId,
        space,
        rootPath,
        browserSiteUrl,
      })),
      writes,
      pending: pending.length,
      unhandled,
    }
  },
}
function Fixture() {
  const location = useLocation()
  return (
    <>
      <WorkspaceStartSurface />
      <output data-route>{location.pathname}</output>
    </>
  )
}
createRoot(document.getElementById('root')).render(
  <MemoryRouter>
    <Fixture />
  </MemoryRouter>
)
