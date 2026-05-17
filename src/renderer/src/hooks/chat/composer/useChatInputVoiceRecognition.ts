import { useEffect, useMemo, useRef, useState } from 'react'
import type { MutableRefObject, RefObject } from 'react'

import { type AppLocale } from '@shared/types'
import { focusComposerTextareaNextFrame } from '@components/chat/composer/chatInputComposerFocus.utils'
import {
  type BrowserSpeechRecognition,
  type BrowserSpeechRecognitionConstructor,
  type BrowserSpeechRecognitionErrorEvent,
  type BrowserSpeechRecognitionEvent,
} from '@components/chat/composer/chatInputTypes'
import {
  appendVoiceTranscript,
  getSpeechRecognitionConstructor,
  parseVoiceTranscript,
} from '@components/chat/composer/chatInputUtils'
import { useLatest, useMemoizedFn, useTimerScope } from '@hooks/generic'
import type { MessageKey } from '@/i18n'

interface ComposerGlobalMessageLatest {
  error: (opts: {
    title: string
    duration?: number
    actionLabel?: string
    onAction?: () => void
  }) => void
  warning: (opts: { title: string }) => void
}

export interface UseChatInputVoiceRecognitionOptions {
  locale: AppLocale
  textareaRef: RefObject<Nullable<HTMLTextAreaElement>>
  valueRef: MutableRefObject<string>

  composerValue: string
  onValueChangeLatest: MutableRefObject<(next: string) => void>
  enqueueVoiceSendDraft: (nextValue: string) => void

  disabled: boolean
  isStreaming: boolean
  hideSubmit: boolean

  t: (key: MessageKey, params?: Record<string, string | number>) => string
  tLatest: MutableRefObject<(key: MessageKey, params?: Record<string, string | number>) => string>
  globalMessageLatest: MutableRefObject<ComposerGlobalMessageLatest>

  openMicrophoneSettings: () => void | Promise<void>
}

export interface UseChatInputVoiceRecognitionResult {
  voiceBaseValueRef: MutableRefObject<string>
  isVoiceListening: boolean
  voiceInputError: Nullable<string>
  speechRecognitionConstructor: Nullable<BrowserSpeechRecognitionConstructor>
  handleToggleVoiceInput: () => void
}

export function useChatInputVoiceRecognition({
  locale,
  textareaRef,
  valueRef,
  composerValue,
  onValueChangeLatest,
  enqueueVoiceSendDraft,
  disabled,
  isStreaming,
  hideSubmit,
  t,
  tLatest,
  globalMessageLatest,
  openMicrophoneSettings,
}: UseChatInputVoiceRecognitionOptions): UseChatInputVoiceRecognitionResult {
  const recognitionRef = useRef<BrowserSpeechRecognition>(null)
  const voiceBaseValueRef = useRef(composerValue)
  const timers = useTimerScope('useChatInputVoiceRecognition')

  const enqueueVoiceSendDraftLatest = useLatest(enqueueVoiceSendDraft)

  const [isVoiceListening, setIsVoiceListening] = useState(false)
  const [voiceInputError, setVoiceInputError] = useState<Nullable<string>>(null)

  const speechRecognitionConstructor = useMemo(() => getSpeechRecognitionConstructor(), [])

  const updateVoiceDraft = useMemoizedFn((nextValue: string): void => {
    valueRef.current = nextValue
    onValueChangeLatest.current(nextValue)
  })

  const stopVoiceRecognition = useMemoizedFn((): void => {
    recognitionRef.current?.stop()
    setIsVoiceListening(false)
  })

  const getVoiceInputErrorMessage = useMemoizedFn(
    (event: BrowserSpeechRecognitionErrorEvent): string => {
      switch (event.error) {
        case 'not-allowed':
        case 'service-not-allowed':
          return t('chat.voiceInputPermissionError')
        case 'audio-capture':
          return t('chat.voiceInputMicrophoneUnavailable')
        case 'network':
          return t('chat.voiceInputNetworkError')
        default:
          return event.message || t('chat.voiceInputError')
      }
    }
  )

  const isVoiceInputPermissionError = useMemoizedFn(
    (event: BrowserSpeechRecognitionErrorEvent): boolean =>
      event.error === 'not-allowed' || event.error === 'service-not-allowed'
  )

  const getVoiceInputStartErrorMessage = useMemoizedFn((error: unknown): string => {
    if (error instanceof DOMException) {
      switch (error.name) {
        case 'NotAllowedError':
        case 'SecurityError':
          return t('chat.voiceInputPermissionError')
        case 'NotFoundError':
        case 'NotReadableError':
          return t('chat.voiceInputMicrophoneUnavailable')
        default:
          return error.message || t('chat.voiceInputError')
      }
    }

    return error instanceof Error ? error.message : t('chat.voiceInputError')
  })

  const isVoiceInputStartPermissionError = useMemoizedFn(
    (error: unknown): boolean =>
      error instanceof DOMException &&
      (error.name === 'NotAllowedError' || error.name === 'SecurityError')
  )

  const showVoiceInputError = useMemoizedFn((message: string, canOpenSettings = false): void => {
    setVoiceInputError(message)
    globalMessageLatest.current.error({
      title: message,
      duration: canOpenSettings ? 10_000 : undefined,
      actionLabel: canOpenSettings
        ? tLatest.current('chat.voiceInputOpenMicrophoneSettings')
        : undefined,
      onAction: canOpenSettings
        ? () => {
            void openMicrophoneSettings()
          }
        : undefined,
    })
  })

  const handleVoiceError = useMemoizedFn((event: BrowserSpeechRecognitionErrorEvent): void => {
    const ignoredErrors = new Set(['aborted', 'no-speech'])

    if (!event.error || !ignoredErrors.has(event.error)) {
      const message = getVoiceInputErrorMessage(event)
      showVoiceInputError(message, isVoiceInputPermissionError(event))
    }

    setIsVoiceListening(false)
  })

  const handleVoiceResult = useMemoizedFn((event: BrowserSpeechRecognitionEvent): void => {
    let nextBaseValue = voiceBaseValueRef.current
    let interimTranscript = ''
    let shouldAutoSend = false

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index]
      const transcript = result?.[0]?.transcript ?? ''

      if (transcript.trim().isBlank) {
        continue
      }

      if (result?.isFinal) {
        const parsedTranscript = parseVoiceTranscript(transcript)
        nextBaseValue = appendVoiceTranscript(nextBaseValue, parsedTranscript.text)
        shouldAutoSend = shouldAutoSend || parsedTranscript.shouldSend
        continue
      }

      interimTranscript = appendVoiceTranscript(interimTranscript, transcript)
    }

    voiceBaseValueRef.current = nextBaseValue
    updateVoiceDraft(
      shouldAutoSend ? nextBaseValue : appendVoiceTranscript(nextBaseValue, interimTranscript)
    )

    if (shouldAutoSend) {
      stopVoiceRecognition()
      timers.nextFrame(() => enqueueVoiceSendDraftLatest.current(nextBaseValue), {
        label: 'chatInput.voiceAutoSend',
      })
    }
  })

  const handleToggleVoiceInput = useMemoizedFn((): void => {
    if (isVoiceListening) {
      stopVoiceRecognition()
      return
    }

    if (!speechRecognitionConstructor) {
      const message = tLatest.current('chat.voiceInputUnsupported')
      setVoiceInputError(message)
      globalMessageLatest.current.warning({ title: message })
      return
    }

    const recognition = new speechRecognitionConstructor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    recognition.lang = locale
    recognition.onresult = handleVoiceResult
    recognition.onerror = handleVoiceError
    recognition.onend = () => {
      recognitionRef.current = null
      setIsVoiceListening(false)
      focusComposerTextareaNextFrame(textareaRef, timers)
    }

    try {
      voiceBaseValueRef.current = valueRef.current
      recognitionRef.current = recognition
      recognition.start()
      setVoiceInputError(null)
      setIsVoiceListening(true)
    } catch (error) {
      recognitionRef.current = null
      setIsVoiceListening(false)
      const message = getVoiceInputStartErrorMessage(error)
      showVoiceInputError(message, isVoiceInputStartPermissionError(error))
    }
  })

  useEffect(() => {
    if (!isVoiceListening) {
      voiceBaseValueRef.current = composerValue
    }
  }, [composerValue, isVoiceListening])

  useEffect(() => {
    if (isVoiceListening && (disabled || isStreaming || hideSubmit)) {
      stopVoiceRecognition()
    }
  }, [disabled, hideSubmit, isStreaming, isVoiceListening, stopVoiceRecognition])

  useEffect(
    () => () => {
      const recognition = recognitionRef.current

      if (recognition) {
        recognition.onresult = null
        recognition.onerror = null
        recognition.onend = null
        recognition.abort()
      }

      recognitionRef.current = null
    },
    []
  )

  return {
    voiceBaseValueRef,
    isVoiceListening,
    voiceInputError,
    speechRecognitionConstructor,
    handleToggleVoiceInput,
  }
}
