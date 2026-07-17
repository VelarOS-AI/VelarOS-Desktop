import { useEffect, useRef, useState } from 'react'

import { AppError } from '@velaros/core/error'
import type { VelarHookNavigatePageId } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  connectGeminiRealtime,
  connectOpenAIRealtime,
  type PetRealtimeFunctionCall,
  type PetRealtimeFunctionOutput,
  type PetRealtimeTransport,
} from './petRealtimeTransport'

const log = Log.tag('pet-realtime-voice')

export type PetRealtimeVoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'acting'
  | 'error'

export interface PetRealtimeVoiceModel {
  state: PetRealtimeVoiceState
  transcript: string
  errorMessage: Nullable<string>
  active: boolean
  start: (openingPrompt: string) => Promise<void>
  stop: () => void
}

/** 哈基米语音控制器：厂商传输可替换，VelarOS hooks 工具执行保持同一条控制面。 */
export function usePetRealtimeVoice(): PetRealtimeVoiceModel {
  const [state, setState] = useState<PetRealtimeVoiceState>('idle')
  const [transcript, setTranscript] = useState('')
  const [errorMessage, setErrorMessage] = useState<Nullable<string>>(null)
  const sessionRef = useRef<Nullable<PetRealtimeTransport>>(null)
  const transcriptRef = useRef('')
  const startGenerationRef = useRef(0)

  const disposeSession = useMemoizedFn((): void => {
    const session = sessionRef.current
    sessionRef.current = null
    session?.dispose()
  })

  const stop = useMemoizedFn((): void => {
    startGenerationRef.current += 1
    disposeSession()
    transcriptRef.current = ''
    setTranscript('')
    setErrorMessage(null)
    setState('idle')
  })

  useEffect(() => () => disposeSession(), [disposeSession])

  const executeFunctionCall = useMemoizedFn(
    async (call: PetRealtimeFunctionCall): Promise<Record<string, unknown>> => {
      const args = call.arguments
      switch (call.name) {
        case 'open_velaros_page': {
          const page = isString(args.page) ? (args.page as VelarHookNavigatePageId) : 'chat'
          const result = await rendererIpc.hooks.invokeVelarHookCommand({
            kind: 'navigate_page',
            source: 'pet-realtime',
            page,
            settingsTab: optionalWhen(isString, args.settingsTab),
          })
          if (!result.ok) return { ok: false, error: result.error.message }
          return result.data.ok
            ? { ok: true, result: result.data.data ?? {} }
            : { ok: false, error: result.data.error?.message ?? 'navigation failed' }
        }
        case 'show_velaros_guide': {
          const result = await rendererIpc.hooks.invokeVelarHookCommand({
            kind: 'guide_op',
            source: 'pet-realtime',
            op: 'show',
            bubble: {
              anchorId: optionalWhen(isString, args.anchorId),
              title: isString(args.title) ? args.title : '哈基米带你看',
              body: isString(args.body) ? args.body : '请看这里。',
              showNext: true,
              placement: 'auto',
            },
          })
          if (!result.ok) return { ok: false, error: result.error.message }
          return result.data.ok
            ? { ok: true, result: result.data.data ?? {} }
            : { ok: false, error: result.data.error?.message ?? 'guide failed' }
        }
        case 'start_velaros_task': {
          const message = trimmedStringOrEmpty(args.message)
          if (message.isBlank) return { ok: false, error: 'message is required' }
          const result = await rendererIpc.hooks.invokeVelarHookCommand({
            kind: 'send_task',
            source: 'pet-realtime',
            sessionId: crypto.randomUUID(),
            message,
            browserSiteUrl: optionalWhen(isString, args.browserSiteUrl),
          })
          if (!result.ok) return { ok: false, error: result.error.message }
          return result.data.ok
            ? { ok: true, result: result.data.data ?? {} }
            : { ok: false, error: result.data.error?.message ?? 'task dispatch failed' }
        }
        default:
          return { ok: false, error: `unsupported function: ${call.name}` }
      }
    }
  )

  const handleFunctionCalls = useMemoizedFn(async (calls: PetRealtimeFunctionCall[]) => {
    if (calls.isEmpty) return
    setState('acting')
    const outputs: PetRealtimeFunctionOutput[] = []
    for (const call of calls) {
      let output: Record<string, unknown>
      try {
        output = await executeFunctionCall(call)
      } catch (error) {
        output = { ok: false, error: AppError.getMessage(error) }
      }
      outputs.push({ name: call.name, callId: call.callId, output })
    }
    sessionRef.current?.sendFunctionOutputs(outputs)
  })

  const start = useMemoizedFn(async (openingPrompt: string): Promise<void> => {
    if (state !== 'idle' && state !== 'error') return
    const generation = ++startGenerationRef.current
    disposeSession()
    transcriptRef.current = ''
    setTranscript('')
    setErrorMessage(null)
    setState('connecting')

    try {
      const secretResult = await rendererIpc.settings.createRealtimeAudioClientSecret({
        safetyIdentifier: 'desktop-owner',
      })
      if (!secretResult.ok) throw new AppError('IPC', secretResult.error.message)
      if (generation !== startGenerationRef.current) return
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new AppError('PLATFORM', '当前环境无法访问麦克风。')
      }

      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (generation !== startGenerationRef.current) {
        microphone.getTracks().forEach((track) => track.stop())
        return
      }

      const callbacks = {
        onListening: (): void => setState('listening'),
        onSpeechStarted: (): void => {
          transcriptRef.current = ''
          setTranscript('')
          setState('listening')
        },
        onSpeaking: (): void => setState('speaking'),
        onTranscriptDelta: (delta: string): void => {
          transcriptRef.current += delta
          setTranscript(transcriptRef.current)
          setState('speaking')
        },
        onTranscriptDone: (nextTranscript: string): void => {
          transcriptRef.current = nextTranscript
          setTranscript(nextTranscript)
        },
        onFunctionCalls: (calls: PetRealtimeFunctionCall[]): void => {
          void handleFunctionCalls(calls)
        },
        onError: (message: string): void => {
          setErrorMessage(message)
          setState('error')
          disposeSession()
        },
      }
      const session =
        secretResult.data.transport === 'gemini-live-websocket'
          ? await connectGeminiRealtime(secretResult.data, microphone, openingPrompt, callbacks)
          : await connectOpenAIRealtime(secretResult.data, microphone, openingPrompt, callbacks)
      if (generation !== startGenerationRef.current) {
        session.dispose()
        return
      }
      sessionRef.current = session
    } catch (error) {
      if (generation !== startGenerationRef.current) return
      log.warn('哈基米实时语音连接失败', error)
      disposeSession()
      setErrorMessage(AppError.getMessage(error))
      setState('error')
    }
  })

  return {
    state,
    transcript,
    errorMessage,
    active: state !== 'idle' && state !== 'error',
    start,
    stop,
  }
}
