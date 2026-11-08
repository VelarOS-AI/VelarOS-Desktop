import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { ChatSpaceSwitcher } from '@/features/chat/surfaces/ChatSpaceSwitcher'

const root = createRoot(document.getElementById('root'))
const targetRoot = '/workspace/new-project'
const targetSite = 'https://target.example.org/'
let renderKey = 0
let options = {}
let calls = []

function io(member, method, ...args) {
  calls.push({ kind: 'io', member, method, args })
  return Promise.resolve()
}

function workspace(member) {
  const browser = options.space === 'browser'
  return {
    overview: {
      projectRoots: browser
        ? [{ path: targetRoot, active: false, exists: true }]
        : [
            { path: '/workspace/current-a', active: true, exists: true },
            { path: targetRoot, active: false, exists: true },
          ],
      browserSiteContext: browser
        ? { url: 'https://current-a.example.org/', workspaceRoot: '/browser-a' }
        : null,
    },
    persistedWorkspace: { roots: [], browserSiteUrls: options.emptyBrowser ? [] : [targetSite] },
    isLoading: false,
    isMutating: false,
    error: null,
    pickAndAddRoot: async () => {
      await io(member, 'pickAndAddRoot')
      return null
    },
    setActiveRoot: (path) => io(member, 'setActiveRoot', path),
    setSystemWorkspaceActive: () => io(member, 'setSystemWorkspaceActive'),
    enterBrowserSite: (url) => io(member, 'enterBrowserSite', url),
    leaveBrowserSite: () => io(member, 'leaveBrowserSite'),
  }
}

function render(next = {}) {
  options = {
    space: 'project',
    variant: 'topbar',
    members: false,
    genericSelection: false,
    accepted: true,
    ...next,
  }
  calls = []
  const current = {
    id: 'A',
    space: options.space,
    title: 'Current A',
    rootPath: options.space === 'project' ? '/workspace/current-a' : null,
    browserSiteUrl: options.space === 'browser' ? 'https://current-a.example.org/' : null,
  }
  const members = [current]
  if (options.members)
    members.push(
      { id: 'system-B', space: 'system', title: 'System B', rootPath: null, browserSiteUrl: null },
      {
        id: 'project-B',
        space: 'project',
        title: 'Project B',
        rootPath: targetRoot,
        browserSiteUrl: null,
      },
      {
        id: 'browser-B',
        space: 'browser',
        title: 'Browser B',
        rootPath: null,
        browserSiteUrl: options.emptyBrowser ? null : targetSite,
      }
    )
  // 选择只记目标，故意不更新成员props：组件内的旧render仍属于A。
  const record = (selection) => {
    calls.push({ kind: 'selection', ...selection })
    return options.accepted
  }
  flushSync(() =>
    root.render(
      <section key={++renderKey} data-current-member="A">
        <ChatSpaceSwitcher
          currentSession={{
            id: 'A',
            space: options.space,
            projectRef: current.rootPath,
            workspaceContexts: members,
          }}
          variant={options.variant}
          readOnly={options.readOnly}
          onSelectSystemWorkspaceContext={() => record({ space: 'system' })}
          onSelectProjectWorkspaceContext={(path) => record({ space: 'project', path })}
          onSelectBrowserWorkspaceContext={(url, contextId) =>
            record({ space: 'browser', url: url ?? null, contextId: contextId ?? null })
          }
          onSelectWorkspaceContext={
            options.genericSelection
              ? (contextId) => record({ space: 'member', contextId })
              : undefined
          }
          onAddWorkspace={(space) => calls.push({ kind: 'add', space })}
          onOpenBrowserStartPage={() => calls.push({ kind: 'ui', action: 'open-start-page' })}
        />
      </section>
    )
  )
}

Object.assign(window, { spaceSwitcherProof: { render, workspace, calls: () => calls } })
render()
