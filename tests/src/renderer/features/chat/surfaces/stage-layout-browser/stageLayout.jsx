import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { ChatWorkspaceStageChrome } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'

import '@/styles/index.css'

window.stageLayoutFixture = { failures: [], browserMounts: 0, browserUnmounts: 0 }
const root = createRoot(document.getElementById('root'))
function BrowserModule() {
  useEffect(() => {
    window.stageLayoutFixture.browserMounts++
    return () => {
      window.stageLayoutFixture.browserUnmounts++
    }
  }, [])
  return (
    <section>
      <input aria-label="Browser draft" defaultValue="Browser text" />
    </section>
  )
}

function Fixture() {
  const [browserActive, setBrowserActive] = useState(false)
  const [browserActivated, setBrowserActivated] = useState(false)
  return (
    <div className="stage-layout-fixture">
      <header className="stage-layout-header">
        <div id={ChatWorkspaceStageTopBarControlsId} />
        <button
          onClick={() => {
            setBrowserActivated(true)
            setBrowserActive(true)
          }}
        >
          Browser module
        </button>
        <button onClick={() => setBrowserActive(false)}>Files module</button>
      </header>
      <div className="stage-layout-host">
        <ChatWorkspaceStageChrome
          activeWorkspaceSpace={WorkspaceSpaceKind.System}
          debugOpen={false}
          isSystemWorkspaceActive
          messages={[]}
          sessionId="layout-session"
          resourceModule={
            browserActivated
              ? {
                  id: 'browser',
                  label: 'Browser',
                  active: browserActive,
                  content: <BrowserModule />,
                }
              : null
          }
        >
          <section
            data-chat-content
            style={{ display: 'flex', flex: 1, minHeight: 0, minWidth: 0, padding: 16 }}
          >
            <input aria-label="Chat draft" defaultValue="Chat text" />
          </section>
        </ChatWorkspaceStageChrome>
      </div>
    </div>
  )
}
root.render(<Fixture />)
window.stageLayoutFixture.unmount = () => root.unmount()
