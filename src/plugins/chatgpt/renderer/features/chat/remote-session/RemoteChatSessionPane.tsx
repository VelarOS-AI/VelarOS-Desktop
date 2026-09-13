import { type ReactElement, useMemo, useRef, useState } from 'react'
import type { ChatMessage, ToolCallBlock } from '@velaros-ai/agent/protocol'
import { optionalWhen, toOptional } from '@velaros-ai/core'
import type { ConversationView } from '@velaros-ai/ui/conversation'

import type { ExternalAgentRemoteSession } from '@velaros/ipc'

import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import { createRuntimeState } from '@hooks/chat/state/session/chatSessionFactories'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'
import {
  projectConversationRuntimeForUi,
  projectProductConversationMessagesForUi,
} from '@/runtime/conversation/projectProductConversationForUi'

function remoteSessionMessages(session: ExternalAgentRemoteSession): ChatMessage[] {
  const textMessages = session.messages.map((message): ChatMessage => ({
    id: `remote-message:${message.id}`,
    role: message.role,
    blocks: [{ type: 'text', text: message.text }],
    timestamp: message.timestamp,
  }))
  const toolMessages = session.tools.map((tool): ChatMessage => {
    const block: ToolCallBlock = {
      type: 'tool-call',
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      args: tool.input,
      isRunning: tool.status === 'running',
      startedAt: tool.startedAt,
      finishedAt: toOptional(tool.finishedAt),
      result: optionalWhen(tool.status === 'success', tool.output),
      error: optionalWhen(
        tool.status === 'error' || tool.status === 'denied',
        tool.error ?? '工具执行失败。'
      ),
    }
    return {
      id: `remote-tool:${tool.toolCallId}`,
      role: 'assistant',
      blocks: [block],
      timestamp: tool.startedAt,
    }
  })
  return [...textMessages, ...toolMessages].sort((left, right) => left.timestamp - right.timestamp)
}

export function RemoteChatSessionPane({
  session,
}: {
  session: ExternalAgentRemoteSession
}): ReactElement {
  const scrollRef = useRef<Nullable<HTMLDivElement>>(null)
  const [followLocked, setFollowLocked] = useState(false)
  const conversation = useMemo((): ConversationView => {
    const runtime = createRuntimeState()
    runtime.status =
      session.phase === 'running' ? 'running' : session.phase === 'error' ? 'failed' : 'completed'
    runtime.lastError = session.error
    runtime.lastRunStartedAt = session.createdAt
    runtime.lastRunFinishedAt = session.phase === 'running' ? null : session.updatedAt
    return {
      sessionId: session.id,
      activeMemberSessionId: session.id,
      supportsProjectFiles: getWorkspaceSpaceDescriptor(session.workspaceSpace)
        .supportsProjectFiles,
      messages: projectProductConversationMessagesForUi(remoteSessionMessages(session)),
      messageRunMarkers: [],
      runtime: projectConversationRuntimeForUi(runtime),
      isStreaming: session.phase === 'running',
      hasStreamingThinkingBlock: false,
      runningLabel: '远程会话执行中',
    }
  }, [session])

  return (
    <ChatConversationSurface
      composer={null}
      conversation={conversation}
      conversationRefreshKey={`${session.id}:${session.updatedAt}`}
      followLocked={followLocked}
      isLanding={false}
      scrollRef={scrollRef}
      sessionId={session.id}
      workspaceVersion={0}
      workspaceSpace={session.workspaceSpace}
      showLandingWorkspaceControl={false}
      onFollowLockedChange={setFollowLocked}
    />
  )
}
