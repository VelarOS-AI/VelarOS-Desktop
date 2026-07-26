import type { ExternalAgentRemoteSession } from '@velaros/ipc'

import { useExternalAgentBridgeStatus } from '@hooks/chat/composer/useExternalAgentProviderSnapshot'

const RemoteSessionStatusScope = 'velaros:remote-session-observer'

export function useExternalAgentRemoteSessions(): ExternalAgentRemoteSession[] {
  return useExternalAgentBridgeStatus(RemoteSessionStatusScope)?.remoteSessions ?? []
}
