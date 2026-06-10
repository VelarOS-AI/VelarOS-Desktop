import { useCallback, useEffect, useRef, useState } from 'react'

import type { MemoryRecord } from '@velaros/core/types'

import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import { useAgentSurfacePreflight } from '@/features/agentSurface/hooks/useAgentSurfacePreflight'
import { useI18n } from '@/i18n'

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
  const {
    ensureSessionKind,
    sendMessage,
    stopStreaming,
    messages,
    isStreaming,
    currentSession,
    runtime,
  } = useChat()
  const preflight = useAgentSurfacePreflight({ runtimeStatus: runtime.status })
  const [note, setNote] = useState('')
  const chatEndRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const wasStreamingRef = useRef(false)

  useEffect(() => {
    if (currentSession.kind !== 'chat') {
      ensureSessionKind('chat')
    }
  }, [currentSession.kind, ensureSessionKind])

  const { prompt } = useMemoryGraphSubject({
    selectedMemory,
    neighborMemories,
    allMemories,
    note,
  })

  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) {
      onGraphDataChanged?.()
    }
    wasStreamingRef.current = isStreaming
  }, [isStreaming, onGraphDataChanged])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [isStreaming, messages.length])

  const sendChatMessage = useCallback(async () => {
    const visibleMessage = note.trim()
    if (!visibleMessage || isStreaming) return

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
  }, [isStreaming, note, preflight, prompt, sendMessage])

  const queueDraft = useCallback((draft: string) => {
    const text = draft.trim()
    if (text.isBlank) return
    setNote(text)
    requestAnimationFrame(() => {
      const composer = composerRef.current
      if (!composer) return
      composer.focus()
      composer.style.height = 'auto'
      composer.style.height = `${Math.min(composer.scrollHeight, 160)}px`
    })
  }, [])

  const initError = preflight.preflightNotice?.description ?? preflight.preflightNotice?.title ?? null
  const hasChatActivity = messages.length > 0 || isStreaming || !!initError
  const isChatExpanded = hasChatActivity || !note.trim().isEmpty

  return {
    messages,
    isStreaming,
    initError,
    note,
    setNote,
    chatEndRef,
    composerRef,
    queueDraft,
    sendChatMessage,
    stopChat: stopStreaming,
    hasChatActivity,
    isChatExpanded,
    placeholder: selectedMemory
      ? t('memoryPage.graphChatPlaceholderSelected', { title: selectedMemory.title })
      : t('memoryPage.graphChatPlaceholderDefault'),
  }
}
