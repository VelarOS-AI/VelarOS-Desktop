import { createRoot } from 'react-dom/client'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { ChatWorkspaceStageChrome } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'

import '@/styles/index.css'

window.stageLayoutFixture = { failures: [] }
const root = createRoot(document.getElementById('root'))
root.render(
  <div className="stage-layout-fixture">
    <header className="stage-layout-header">
      <div id={ChatWorkspaceStageTopBarControlsId} />
    </header>
    <div className="stage-layout-host">
      <ChatWorkspaceStageChrome
        activeWorkspaceSpace={WorkspaceSpaceKind.System}
        debugOpen={false}
        isSystemWorkspaceActive
        messages={[]}
        sessionId="layout-session"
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
window.stageLayoutFixture.unmount = () => root.unmount()
