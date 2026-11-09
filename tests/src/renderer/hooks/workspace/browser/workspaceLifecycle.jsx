import { createRoot } from 'react-dom/client'

import { useWorkspaceFilesChangedRefresh } from '@/hooks/workspace/useWorkspaceFilesChangedRefresh'

const lifecycle = {
  watches: [],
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
}
window.workspaceLifecycle = lifecycle
let root
function Capture({ sessionId, watch }) {
  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: '/project',
    enabled: watch,
    onChanged: () => {},
  })
  return <div data-session={sessionId} />
}
lifecycle.render = (sessionId, watch = false) => {
  root ??= createRoot(document.getElementById('root'))
  root.render(<Capture sessionId={sessionId} watch={watch} />)
}
lifecycle.unmount = () => {
  root?.unmount()
  root = null
}
