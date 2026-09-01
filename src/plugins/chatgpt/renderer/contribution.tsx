import type { ReactNode } from 'react'

import { ChatWindow } from '@/components/chat/ChatWindow'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'

import { RemoteChatSessionPane } from './features/chat/remote-session/RemoteChatSessionPane'
import {
  clearRemoteSessionSelection,
  useSelectedRemoteSessionId,
} from './features/chat/remote-session/remoteSessionSelectionStore'
import { useExternalAgentRemoteSessions } from './features/chat/remote-session/useExternalAgentRemoteSessions'

export function ChatGptPluginChatSessionBoundary({
  children,
}: {
  readonly children: ReactNode
}): ReactNode {
  const plugins = useAppResourcePluginAvailabilitySnapshot()
  const selectedRemoteSessionId = useSelectedRemoteSessionId()
  const remoteSessions = useExternalAgentRemoteSessions()
  if (!plugins.availableIds.has('chatgpt')) return children
  const remoteSession = selectedRemoteSessionId
    ? remoteSessions.find((session) => session.id === selectedRemoteSessionId)
    : null

  return remoteSession ? (
    <ChatWindow mainPane={<RemoteChatSessionPane session={remoteSession} />} />
  ) : (
    children
  )
}

export function notifyLeavingChatGptPluginSession(): void {
  clearRemoteSessionSelection()
}
