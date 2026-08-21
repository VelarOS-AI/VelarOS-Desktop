import type { ReactNode } from 'react'

import { ChatWindow } from '@/components/chat/ChatWindow'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { WebAgentBridgeModId } from '../identity'

import { GlobalExternalAgentBridgeButton } from './components/GlobalExternalAgentBridgeButton'
import { SidebarRemoteSessions } from './components/SidebarRemoteSessions'
import { RemoteChatSessionPane } from './features/chat/remote-session/RemoteChatSessionPane'
import {
  clearRemoteSessionSelection,
  useSelectedRemoteSessionId,
} from './features/chat/remote-session/remoteSessionSelectionStore'
import { useExternalAgentRemoteSessions } from './features/chat/remote-session/useExternalAgentRemoteSessions'

function WebAgentBridgeChatSessionBoundary({
  children,
}: {
  readonly children: ReactNode
}): ReactNode {
  const selectedRemoteSessionId = useSelectedRemoteSessionId()
  const remoteSessions = useExternalAgentRemoteSessions()
  const remoteSession = selectedRemoteSessionId
    ? remoteSessions.find((session) => session.id === selectedRemoteSessionId)
    : null

  return remoteSession ? (
    <ChatWindow mainPane={<RemoteChatSessionPane session={remoteSession} />} />
  ) : (
    children
  )
}

export const WebAgentBridgeRendererContribution = {
  modId: WebAgentBridgeModId,
  pages: [],
  settingsSections: [],
  sidebarSlots: [
    {
      id: 'web-agent-bridge.account-footer',
      location: 'account-footer',
      Component: GlobalExternalAgentBridgeButton,
    },
    {
      id: 'web-agent-bridge.remote-sessions',
      location: 'session-list-before',
      Component: SidebarRemoteSessions,
    },
  ],
  conversationRenderSlots: {},
  runtimeProviders: [],
  specialWindows: [],
  brand: [],
  workspaceStages: [],
  chatSessionBoundaries: [
    {
      id: 'web-agent-bridge.remote-chat-session',
      Boundary: WebAgentBridgeChatSessionBoundary,
    },
  ],
  topBarStatus: [],
  workspaceCreationDialogs: [],
  workspaceSetupPlaceholders: [],
  browserWorkspaceSurfaces: [],
  navigationEffects: [
    {
      id: 'web-agent-bridge.remote-session-selection',
      onLeaveCustomSession: clearRemoteSessionSelection,
    },
  ],
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
