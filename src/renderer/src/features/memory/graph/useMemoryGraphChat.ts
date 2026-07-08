import { useCallback, useEffect, useRef, useState } from 'react'

import type { MemoryRecord } from '@velaros/core/types'

import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import { useTimerScope } from '@hooks/generic'
import { useAgentSurfacePreflight } from '@/features/agentSurface/hooks/useAgentSurfacePreflight'
import { useI18n } from '@/i18n'

import { resolveMemoryGraphChatExpanded } from './memoryGraphChatExpansion'
import { useMemoryGraphSubject } from './useMemoryGraphSubject'

interface UseMemoryGraphChatOptions {
  selectedMemory: MemoryRecord | null
  neighborMemories: MemoryRecord[]
  allMemories: MemoryRecord[]
  onGraphDataChanged?: () => void
}

export function useMemoryGraphChat({
  selectedMemory,
  neighborMemories,
  allMemories,
  onGraphDataChanged,
}: UseMemoryGraphChatOptions) {
  const { t } = useI18n()
  const timers = useTimerScope('useMemoryGraphChat')
  const {
    ensureSessionKind,
    sendMessage,
    stopStreaming,
    messages,
    isStreaming,
    currentSession,
    runtime,
  } = useChat()
  const sessionReady = currentSession.kind === 'memory'
  const visibleMessages = sessionReady ? messages : []
  const visibleIsStreaming = sessionReady && isStreaming
  const preflight = useAgentSurfacePreflight({
    runtimeStatus: sessionReady ? runtime.status : 'idle',
  })
  const [note, setNote] = useState('')
  const [userCollapsed, setUserCollapsed] = useState(false)
  const chatEndRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const wasStreamingRef = useRef(false)

  useEffect(() => {
    if (currentSession.kind !== 'memory') {
      ensureSessionKind('memory')
    }
  }, [currentSession.kind, ensureSessionKind])

  const { prompt } = useMemoryGraphSubject({
    selectedMemory,
    neighborMemories,
    allMemories,
    note,
  })

  useEffect(() => {
    if (wasStreamingRef.current && !visibleIsStreaming) {
      onGraphDataChanged?.()
    }
    wasStreamingRef.current = visibleIsStreaming
  }, [onGraphDataChanged, visibleIsStreaming])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [visibleIsStreaming, visibleMessages.length])

  const sendChatMessage = useCallback(async () => {
    const visibleMessage = note.trim()
    if (!sessionReady || !visibleMessage || visibleIsStreaming) return

    setUserCollapsed(false)

    const canProceed = await preflight.validateBeforeSend()
    if (!canProceed) return

    preflight.clearPreflightNotice()

    const submission: ChatComposerSubmission = {
      displayText: visibleMessage,
      summary: visibleMessage.truncate(160),
      attachments: [],
      agentSurfaceId: 'memory-manager',
      developerContext: 'memory-manager',
      serialized: {
        role: 'user',
        textBlocks: [prompt],
        toolCalls: [],
      },
    }

    setNote('')
    await sendMessage(submission)
  }, [note, preflight, prompt, sendMessage, sessionReady, visibleIsStreaming])

  const queueDraft = useCallback((draft: string) => {
    const text = draft.trim()
    if (text.isBlank) return
    setUserCollapsed(false)
    setNote(text)
    timers.nextFrame(
      () => {
        const composer = composerRef.current
        if (!composer) return
        composer.focus()
        composer.style.height = 'auto'
        composer.style.height = `${Math.min(composer.scrollHeight, 160)}px`
      },
      { label: 'memoryGraphChat.queueDraft.focus' }
    )
  }, [timers])

  const setChatExpanded = useCallback((expanded: boolean) => {
    setUserCollapsed(!expanded)
  }, [])

  const initError = preflight.preflightNotice?.description ?? preflight.preflightNotice?.title ?? null
  const hasChatActivity = visibleMessages.length > 0 || visibleIsStreaming || !!initError
  const isChatExpanded = resolveMemoryGraphChatExpanded({
    userCollapsed,
    hasChatActivity,
    note,
  })

  return {
    messages: visibleMessages,
    sessionId: currentSession.id,
    isStreaming: visibleIsStreaming,
    initError,
    note,
    setNote,
    chatEndRef,
    composerRef,
    queueDraft,
    sendChatMessage,
    stopChat: stopStreaming,
    isChatCollapsed: userCollapsed,
    setChatExpanded,
    hasChatActivity,
    isChatExpanded,
    sessionReady,
    placeholder: selectedMemory
      ? t('memoryPage.graphChatPlaceholderSelected', { title: selectedMemory.title })
      : t('memoryPage.graphChatPlaceholderDefault'),
  }
}
