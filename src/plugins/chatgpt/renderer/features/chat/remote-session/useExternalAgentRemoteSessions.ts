import { useExternalAgentBridgeStatus } from '@plugins/chatgpt/renderer/hooks/useExternalAgentProviderSnapshot'

import type { ExternalAgentRemoteSession } from '@velaros/ipc'

const RemoteSessionStatusScope = 'velaros:remote-session-observer'

export function useExternalAgentRemoteSessions(): ExternalAgentRemoteSession[] {
  return useExternalAgentBridgeStatus(RemoteSessionStatusScope)?.remoteSessions ?? []
}
