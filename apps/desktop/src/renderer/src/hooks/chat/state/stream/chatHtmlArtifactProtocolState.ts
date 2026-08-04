import type {
  HtmlArtifactBlock,
  HtmlArtifactProtocolDiagnostic,
  HtmlArtifactRenderPatch,
} from '@velaros-ai/agent/protocol'
import { last } from '@velaros-ai/core'
import type {
  HtmlArtifactDescriptor,
  HtmlArtifactProtocolEvent,
  HtmlArtifactProtocolStreamOptions,
  HtmlArtifactProtocolStreamState as PackageHtmlArtifactProtocolStreamState,
} from '@velaros-ai/html-artifacts/protocol'
import {
  applyHtmlArtifactProtocolChunk,
  createHtmlArtifactProtocolStreamState as createPackageHtmlArtifactProtocolStreamState,
  DEFAULT_HTML_ARTIFACT_HEIGHT,
  finalizeHtmlArtifactProtocol,
} from '@velaros-ai/html-artifacts/protocol'

import type { ProductConversationContentBlock } from '@shared/conversation/ProductConversation'
import type { ChatMessage, ChatSession } from '@hooks/chat'

type ContentBlock = ProductConversationContentBlock

import {
  appendAssistantBlock,
  appendAssistantMessage,
  createAssistantMessage,
  replaceLastAssistantMessage,
} from './chatStreamMessage.shared'
import { clearConnectionRetryState } from './chatStreamRuntime.shared'
import { applyDeltaToSession } from './chatStreamTextState'

export type HtmlArtifactProtocolStreamState = PackageHtmlArtifactProtocolStreamState

export function createHtmlArtifactProtocolStreamState(
  options: HtmlArtifactProtocolStreamOptions = {}
): HtmlArtifactProtocolStreamState {
  return createPackageHtmlArtifactProtocolStreamState(options)
}

function isArtifactBlock(block: ContentBlock, artifactId: string): block is HtmlArtifactBlock {
  return block.type === 'html-artifact' && block.artifactId === artifactId
}

function appendMarkdownText(session: ChatSession, text: string): ChatSession {
  if (!text) return session
  return applyDeltaToSession(session, text)
}

function replaceLastAssistantBlocks(
  session: ChatSession,
  updater: (blocks: ContentBlock[]) => ContentBlock[]
): ChatSession {
  const lastMessage = last(session.messages)

  if (!lastMessage || lastMessage.role !== 'assistant') return clearConnectionRetryState(
      appendAssistantMessage(session, createAssistantMessage(updater([])))
    )

  return clearConnectionRetryState(
    replaceLastAssistantMessage(session, {
      ...lastMessage,
      blocks: updater([...lastMessage.blocks]),
    })
  )
}

function findArtifactBlockIndex(message: ChatMessage, artifactId: string): number {
  return message.blocks.findIndex((block) => isArtifactBlock(block, artifactId))
}

function ensureArtifactBlock(
  session: ChatSession,
  artifact: HtmlArtifactDescriptor,
  streaming: boolean,
  protocolText?: string
): ChatSession {
  const now = Date.now()
  const lastMessage = last(session.messages)

  if (lastMessage?.role === 'assistant') {
    const existingIndex = findArtifactBlockIndex(lastMessage, artifact.id)
    if (existingIndex >= 0) return replaceLastAssistantBlocks(session, (blocks) =>
        blocks.map((block, index) =>
          index === existingIndex && isArtifactBlock(block, artifact.id)
            ? {
                ...block,
                title: artifact.title,
                protocolVersion: artifact.protocolVersion ?? block.protocolVersion,
                protocolText: protocolText ?? block.protocolText,
                initialHeight: artifact.initialHeight ?? block.initialHeight,
                isStreaming: streaming,
                updatedAt: now,
              }
            : block
        )
      )
  }

  return clearConnectionRetryState(
    appendAssistantBlock(session, {
      type: 'html-artifact',
      artifactId: artifact.id,
      protocolVersion: artifact.protocolVersion,
      title: artifact.title,
      html: '',
      protocolText,
      patches: [],
      patchRevision: 0,
      isStreaming: streaming,
      initialHeight: artifact.initialHeight ?? DEFAULT_HTML_ARTIFACT_HEIGHT,
      updateCount: 0,
      createdAt: now,
      updatedAt: now,
    })
  )
}

function updateArtifactHtml(
  session: ChatSession,
  artifact: HtmlArtifactDescriptor,
  html: string,
  streaming: boolean,
  protocolText: string
): ChatSession {
  const now = Date.now()
  const withArtifact = ensureArtifactBlock(session, artifact, streaming, protocolText)

  return replaceLastAssistantBlocks(withArtifact, (blocks) =>
    blocks.map((block) =>
      isArtifactBlock(block, artifact.id)
        ? {
            ...block,
            html,
            protocolText,
            patches: [],
            patchRevision: 0,
            isStreaming: streaming,
            updateCount: (block.updateCount ?? 0) + 1,
            updatedAt: now,
          }
        : block
    )
  )
}

function appendArtifactPatch(
  session: ChatSession,
  artifact: HtmlArtifactDescriptor,
  patch: HtmlArtifactRenderPatch,
  protocolText: string
): ChatSession {
  const now = Date.now()
  const withArtifact = ensureArtifactBlock(session, artifact, true, protocolText)

  return replaceLastAssistantBlocks(withArtifact, (blocks) =>
    blocks.map((block) =>
      isArtifactBlock(block, artifact.id)
        ? {
            ...block,
            protocolText,
            patches: [...(block.patches ?? []), patch],
            patchRevision: (block.patchRevision ?? 0) + 1,
            isStreaming: true,
            updateCount: (block.updateCount ?? 0) + 1,
            updatedAt: now,
          }
        : block
    )
  )
}

function appendArtifactDiagnostic(
  session: ChatSession,
  artifact: HtmlArtifactDescriptor,
  diagnostic: Omit<HtmlArtifactProtocolDiagnostic, 'createdAt'>,
  protocolText: string
): ChatSession {
  const now = Date.now()
  const withArtifact = ensureArtifactBlock(session, artifact, true, protocolText)

  return replaceLastAssistantBlocks(withArtifact, (blocks) =>
    blocks.map((block) =>
      isArtifactBlock(block, artifact.id)
        ? {
            ...block,
            protocolText,
            protocolDiagnostics: [
              ...(block.protocolDiagnostics ?? []),
              {
                ...diagnostic,
                createdAt: now,
              },
            ],
            updatedAt: now,
          }
        : block
    )
  )
}

function closeArtifactBlock(
  session: ChatSession,
  artifact: HtmlArtifactDescriptor,
  protocolText: string
): ChatSession {
  const now = Date.now()
  return replaceLastAssistantBlocks(session, (blocks) =>
    blocks.map((block) =>
      isArtifactBlock(block, artifact.id)
        ? {
            ...block,
            protocolText,
            isStreaming: false,
            updatedAt: now,
          }
        : block
    )
  )
}

function applyHtmlArtifactProtocolEventToSession(
  session: ChatSession,
  event: HtmlArtifactProtocolEvent
): ChatSession {
  switch (event.type) {
    case 'markdown':
      return appendMarkdownText(session, event.text)
    case 'artifact-open':
      return ensureArtifactBlock(session, event.artifact, true, event.protocolText)
    case 'artifact-update':
      return updateArtifactHtml(
        session,
        event.artifact,
        event.html,
        event.isStreaming,
        event.protocolText
      )
    case 'artifact-patch':
      return appendArtifactPatch(session, event.artifact, event.patch, event.protocolText)
    case 'artifact-diagnostic':
      return appendArtifactDiagnostic(
        session,
        event.artifact,
        event.diagnostic,
        event.protocolText
      )
    case 'artifact-close':
      return closeArtifactBlock(session, event.artifact, event.protocolText)
  }
}

function applyHtmlArtifactProtocolEventsToSession(
  session: ChatSession,
  events: HtmlArtifactProtocolEvent[]
): ChatSession {
  return events.reduce(applyHtmlArtifactProtocolEventToSession, session)
}

export function applyHtmlArtifactProtocolDeltaToSession(
  session: ChatSession,
  state: HtmlArtifactProtocolStreamState,
  chunk: string
): ChatSession {
  return applyHtmlArtifactProtocolEventsToSession(
    session,
    applyHtmlArtifactProtocolChunk(state, chunk)
  )
}

export function finalizeHtmlArtifactProtocolSession(
  session: ChatSession,
  state: HtmlArtifactProtocolStreamState
): ChatSession {
  return applyHtmlArtifactProtocolEventsToSession(session, finalizeHtmlArtifactProtocol(state))
}
