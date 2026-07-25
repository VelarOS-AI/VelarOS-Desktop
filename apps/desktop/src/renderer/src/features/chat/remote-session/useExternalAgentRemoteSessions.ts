import type { ExternalAgentRemoteSession } from '@velaros-ai/core/types'

import { useExternalAgentBridgeStatus } from '@hooks/chat/composer/useExternalAgentProviderSnapshot'

const RemoteSessionStatusScope = 'velaros:remote-session-observer'

export function useExternalAgentRemoteSessions(): ExternalAgentRemoteSession[] {
  return useExternalAgentBridgeStatus(RemoteSessionStatusScope)?.remoteSessions ?? []
}
