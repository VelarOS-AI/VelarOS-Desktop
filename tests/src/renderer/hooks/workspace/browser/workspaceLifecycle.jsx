import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'

import { useWorkspaceFilesChangedRefresh } from '@/hooks/workspace/useWorkspaceFilesChangedRefresh'
import { useWorkspaceSessionControlViewModel } from '@/hooks/workspace/useWorkspaceSessionControlViewModel'

const lifecycle = {
  current: null,
  calls: [],
  leaves: [],
  watches: [],
  browserSiteContext: { url: 'https://example.org/', workspaceRoot: '/browser' },
  ipc: {
    project: {
      onProjectFilesChanged: () => () => {},
      setProjectFileWatch: (request) => {
        const pending = Promise.withResolvers()
        lifecycle.watches.push({ request, ...pending })
        return pending.promise
      },
    },
  },
  workspace(sessionId) {
    return {
      overview: {
        projectRoots: [],
        activeProjectRoot: null,
        browserSiteContext: lifecycle.browserSiteContext,
      },
      persistedWorkspace: { roots: [], browserSiteUrls: [] },
      isLoading: false,
      isMutating: false,
      error: null,
      pickAndAddRoot: async () => null,
      setSystemWorkspaceActive: async () => {},
      enterBrowserSite: async () => {},
      leaveBrowserSite: () => {
        const pending = Promise.withResolvers()
        lifecycle.leaves.push({ sessionId, ...pending })
        return pending.promise
      },
      setActiveRoot: async (path) => {
        lifecycle.calls.push({ sessionId, path })
      },
    }
  },
}
window.workspaceLifecycle = lifecycle
let root
function Capture({ sessionId, space, watch }) {
  const model = useWorkspaceSessionControlViewModel({ sessionId, activeWorkspaceSpace: space })
  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: '/project',
    enabled: watch,
    onChanged: () => {},
  })
  useLayoutEffect(() => {
    lifecycle.current = { sessionId, ...model }
  })
  return <div data-session={sessionId} />
}
lifecycle.render = (sessionId, space = 'browser', watch = false) => {
  root ??= createRoot(document.getElementById('root'))
  root.render(<Capture sessionId={sessionId} space={space} watch={watch} />)
}
lifecycle.unmount = () => {
  root?.unmount()
  root = null
  lifecycle.current = null
}
