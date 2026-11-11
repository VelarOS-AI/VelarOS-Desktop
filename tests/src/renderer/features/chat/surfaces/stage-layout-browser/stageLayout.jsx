import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { ChatWorkspaceStageChrome } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import '@/styles/index.css'

window.stageLayoutFixture = { failures: [], mounts: 0, unmounts: 0 }
const root = createRoot(document.getElementById('root'))
const noop = () => {}
function Fixture() {
  const [open, setOpen] = useState(false)
  return (
    <div className="stage-layout-fixture">
      <header className="stage-layout-header">
        <button onClick={() => setOpen(true)}>Show files</button>
      </header>
      <div className="stage-layout-host">
        <ChatWorkspaceStageChrome
          sessionId="layout-session"
          debugOpen={false}
          open={open}
          onOpenChange={setOpen}
          projectRoots={[]}
          projectRoot={null}
          requestedPath={null}
          onRequestedPathConsumed={noop}
          workerThreads={[]}
          selectedWorkerThreadId={null}
          workerThreadOpenRequestKey={0}
          onSelectedWorkerThreadIdChange={noop}
          onOpenBrowserLink={async () => {}}
        >
          {() => (
            <section
              data-chat-content
              style={{ display: 'flex', flex: 1, minHeight: 0, minWidth: 0, padding: 16 }}
            >
              <input aria-label="Chat draft" defaultValue="Chat text" />
            </section>
          )}
        </ChatWorkspaceStageChrome>
      </div>
    </div>
  )
}
root.render(<Fixture />)
window.stageLayoutFixture.unmount = () => root.unmount()
