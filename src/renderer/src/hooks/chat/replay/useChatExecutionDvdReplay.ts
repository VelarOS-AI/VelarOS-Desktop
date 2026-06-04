import { useCallback, useEffect, useState } from 'react'

import { type ChatExecutionDvdRecording, isChatExecutionDvdRecording } from '@shared/chat-stream'
import { AppError } from '@shared/error'
import type { ChatMessage } from '@shared/types'
import { useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  applyNextExecutionDvdReplayEntry,
  createExecutionDvdReplayState,
  type ExecutionDvdReplayState,
  setExecutionDvdReplayPaused,
  setExecutionDvdReplayPlaying,
} from './chatExecutionDvdReplayState'

const DvdReplayStepMs = 120
const log = Log.tag('chat-execution-dvd-replay')

interface UseChatExecutionDvdReplayOptions {
  sessionId: string
  refreshKey: number
}

interface UseChatExecutionDvdReplayResult {
  active: boolean
  replayState: Nullable<ExecutionDvdReplayState>
  availableMessageIds: Set<string>
  canPlayMessage: (message: ChatMessage) => boolean
  openForMessage: (messageId: string) => Promise<void>
  openImportedText: (text: string) => Promise<boolean>
  pause: () => void
  play: () => void
  restart: () => void
  close: () => void
}

function parseExecutionDvdText(text: string): Nullable<ChatExecutionDvdRecording> {
  try {
    const parsed = JSON.parse(text) as unknown
    return isChatExecutionDvdRecording(parsed) ? parsed : null
  } catch (error) {
    log.warn('failed to parse execution dvd recording', {
      error: AppError.getMessage(error),
    })
    return null
  }
}

function useChatExecutionDvdReplay({
  sessionId,
  refreshKey,
}: UseChatExecutionDvdReplayOptions): UseChatExecutionDvdReplayResult {
  const timers = useTimerScope('useChatExecutionDvdReplay')
  const [availableMessageIds, setAvailableMessageIds] = useState<Set<string>>(() => new Set())
  const [replayState, setReplayState] = useState<Nullable<ExecutionDvdReplayState>>(null)

  useEffect(() => {
    let active = true
    void rendererIpc.chat.listExecutionDvds(sessionId).then((result) => {
      if (!active) {
        return
      }

      setAvailableMessageIds(new Set(result.ok ? result.data.triggerMessageIds : []))
    })

    return () => {
      active = false
    }
  }, [refreshKey, sessionId])

  useEffect(() => {
    if (replayState?.status !== 'playing') {
      return
    }

    const lease = timers.after(
      DvdReplayStepMs,
      () =>
        setReplayState((current) =>
          current ? applyNextExecutionDvdReplayEntry(current) : current
        ),
      { label: 'chat.executionDvdReplay.step' }
    )

    return () => {
      lease.cancel()
    }
  }, [replayState?.cursor, replayState?.status, timers])

  const canPlayMessage = useCallback(
    (message: ChatMessage): boolean =>
      message.role === 'user' && availableMessageIds.has(message.id),
    [availableMessageIds]
  )

  const openRecording = useCallback((recording: ChatExecutionDvdRecording): void => {
    setReplayState(setExecutionDvdReplayPlaying(createExecutionDvdReplayState(recording)))
  }, [])

  const openForMessage = useCallback(
    async (messageId: string): Promise<void> => {
      const result = await rendererIpc.chat.loadExecutionDvd(sessionId, messageId)
      if (result.ok && result.data) {
        openRecording(result.data)
      }
    },
    [openRecording, sessionId]
  )

  const openImportedText = useCallback(
    async (text: string): Promise<boolean> => {
      const recording = parseExecutionDvdText(text)
      if (!recording) {
        return false
      }

      openRecording(recording)
      return true
    },
    [openRecording]
  )

  const pause = useCallback((): void => {
    setReplayState((current) => (current ? setExecutionDvdReplayPaused(current) : current))
  }, [])

  const play = useCallback((): void => {
    setReplayState((current) => (current ? setExecutionDvdReplayPlaying(current) : current))
  }, [])

  const restart = useCallback((): void => {
    setReplayState((current) =>
      current
        ? setExecutionDvdReplayPlaying(createExecutionDvdReplayState(current.recording))
        : current
    )
  }, [])

  const close = useCallback((): void => {
    setReplayState(null)
  }, [])

  return {
    active: !!replayState,
    replayState,
    availableMessageIds,
    canPlayMessage,
    openForMessage,
    openImportedText,
    pause,
    play,
    restart,
    close,
  }
}

export { useChatExecutionDvdReplay }
export type { UseChatExecutionDvdReplayResult }
