import { useEffect, useRef, useState } from 'react'
import { isArray, isBlank, isBoolean, isEmpty, isFiniteNumber, isObject, isPresent, isString, Log, optionalWhen, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { ScheduledTaskSchedule } from '@velaros/ipc'
import type { PetOnboardingTourAction, PetVoiceGuideFeature } from '@velaros/ipc'
import { type VelarHookNavigatePageId, type VelarHookSendTaskConfig } from '@velaros/ipc'

import {
  normalizeHajimiReasoningLevel,
  normalizeHajimiRunProfile,
  normalizeHajimiTaskPromptFeatures,
} from '@shared/capabilities/DesktopHajimiTaskPolicy'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { classifyPetRealtimeVoiceError, type PetRealtimeVoiceErrorCode } from './petRealtimeError'
import {
  connectGeminiRealtime,
  connectOpenAIRealtime,
  type PetRealtimeFunctionCall,
  type PetRealtimeFunctionOutput,
  type PetRealtimeTransport,
  type PetRealtimeUsage,
} from './petRealtimeTransport'
import { recordPetRealtimeUsage } from './petRealtimeUsage'

const log = Log.tag('pet-realtime-voice')
const RealtimeVoiceStartTimeoutMs = 35_000
const PetVoiceGuideFeatures = new Set<PetVoiceGuideFeature>([
  'memory',
  'skills',
  'tasks',
  'plugins',
  'models',
  'office',
  'widget',
  'html-artifact',
  'velaros-control',
])
const PetOnboardingTourActions = new Set<PetOnboardingTourAction>([
  'open',
  'next',
  'previous',
  'skip-step',
  'exit',
  'choose',
  'activate',
])

export type PetRealtimeVoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'acting'
  | 'error'

export interface PetRealtimeVoiceStartOptions {
  openingLine: string
  continuationPrompt: string
}

export interface PetRealtimeVoiceModel {
  state: PetRealtimeVoiceState
  transcript: string
  errorMessage: Nullable<string>
  errorCode: Nullable<PetRealtimeVoiceErrorCode>
  active: boolean
  start: (options: PetRealtimeVoiceStartOptions) => Promise<void>
  /** Hooks 调试专用：把文字作为一轮模拟用户语音注入当前实时会话。 */
  injectDebugTurn: (message: string, repeat?: boolean) => boolean
  stop: () => void
}

export function buildPetDebugSimulatedUserPrompt(message: string, repeat = true): string {
  const original = message.trim().slice(0, 2_000)
  return [
    '[VelarOS Hooks debug simulated user turn]',
    `模拟用户原话：${JSON.stringify(original)}`,
    repeat
      ? `回答开头直接自然地说“Codex 给我的指令是：${original}。”，然后立即把这句话当成真实指令继续响应和操作。不要说“我会先复述你的话”、调试标签或“模拟用户原话”。`
      : '把引号里的话当成用户真实表达直接响应和操作，不要念标签。',
    '如果正在主持新手引导，先调用 inspect_velaros_tour 读取当前界面，再结合可见内容提问或执行用户选择。',
  ].join('\n')
}

function stopMediaStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}

function readAbortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new AppError('TIMEOUT', '实时语音连接已取消。')
}

async function requestMicrophone(signal: AbortSignal): Promise<MediaStream> {
  const pending = navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  let handleAbort = (): void => undefined
  const abortWaiter = new Promise<never>((_, reject) => {
    handleAbort = () => {
      // getUserMedia 本身不可取消；若系统权限面板稍后才返回，立即回收迟到的轨道。
      void pending.then(stopMediaStream, () => undefined)
      reject(readAbortReason(signal))
    }
    signal.addEventListener('abort', handleAbort, { once: true })
  })

  if (signal.aborted) handleAbort()
  try {
    const microphone = await Promise.race([pending, abortWaiter])
    if (signal.aborted) {
      stopMediaStream(microphone)
      throw readAbortReason(signal)
    }
    return microphone
  } finally {
    signal.removeEventListener('abort', handleAbort)
  }
}

function firstArgument(args: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) if (isPresent(args[name])) return args[name]
  return undefined
}

function firstNonBlankString(args: Record<string, unknown>, ...names: string[]): string {
  for (const name of names) {
    const value = args[name]
    if (isString(value) && !isBlank(value.trim())) return value.trim()
  }
  return ''
}

function optionalBoolean(value: unknown): boolean | undefined {
  return optionalWhen(isBoolean, value)
}

function buildTaskConfig(args: Record<string, unknown>): VelarHookSendTaskConfig | undefined {
  const rawPromptFeatures = firstArgument(args, 'promptFeatures', 'prompt_features', 'plugins')
  const runProfile = normalizeHajimiRunProfile(firstArgument(args, 'runProfile', 'run_profile'))
  const reasoningLevel = normalizeHajimiReasoningLevel(
    firstArgument(args, 'reasoningLevel', 'reasoning_level', 'thinking')
  )
  const goalMode = optionalBoolean(firstArgument(args, 'goalMode', 'goal_mode'))
  const pureChatMode = optionalBoolean(firstArgument(args, 'pureChatMode', 'pure_chat_mode'))
  const config: VelarHookSendTaskConfig = {
    ...(isArray(rawPromptFeatures) || isString(rawPromptFeatures)
      ? { promptFeatures: normalizeHajimiTaskPromptFeatures(rawPromptFeatures) }
      : {}),
    runProfile: toOptional(runProfile),
    reasoningLevel: toOptional(reasoningLevel),
    goalMode: optionalWhen(isBoolean, goalMode),
    pureChatMode: optionalWhen(isBoolean, pureChatMode),
  }
  return !isEmpty(Object.keys(config)) ? config : undefined
}

function buildScheduledTaskSchedule(
  args: Record<string, unknown>
): Nullable<ScheduledTaskSchedule> {
  const scheduleValue = firstArgument(args, 'schedule')
  const schedule = isObject(scheduleValue) ? (scheduleValue as Record<string, unknown>) : args
  const rrule = firstNonBlankString(schedule, 'rrule', 'rule').replace(/^RRULE:/iu, '')
  const everyMinutes = firstArgument(schedule, 'everyMinutes', 'every_minutes', 'intervalMinutes')
  const everyMs = firstArgument(schedule, 'everyMs', 'every_ms')
  const dailyTime = firstNonBlankString(schedule, 'dailyTime', 'daily_time', 'time')
  const minuteOfDay = firstArgument(schedule, 'minuteOfDay', 'minute_of_day')
  const requestedKind = firstNonBlankString(schedule, 'kind').toLowerCase()
  const kind =
    requestedKind ||
    (rrule
      ? 'rrule'
      : isFiniteNumber(everyMinutes) || isFiniteNumber(everyMs)
        ? 'interval'
        : 'daily')

  if (kind === 'rrule') {
    if (isBlank(rrule)) return null
    const timezone =
      firstNonBlankString(schedule, 'timezone', 'timeZone') ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      'UTC'
    const startAtValue = firstArgument(schedule, 'startAt', 'start_at')
    return {
      kind: 'rrule',
      rrule,
      timezone,
      startAt: isFiniteNumber(startAtValue) ? Math.round(startAtValue) : Date.now(),
      description: firstNonBlankString(schedule, 'description') || undefined,
    }
  }
  if (kind === 'interval') {
    const intervalMs = isFiniteNumber(everyMs)
      ? everyMs
      : isFiniteNumber(everyMinutes)
        ? everyMinutes * 60_000
        : Number.NaN
    return Number.isFinite(intervalMs)
      ? { kind: 'interval', everyMs: Math.max(60_000, Math.round(intervalMs)) }
      : null
  }

  let resolvedMinute = isFiniteNumber(minuteOfDay) ? Math.round(minuteOfDay) : Number.NaN
  const timeMatch = dailyTime.match(/^(\d{1,2}):(\d{2})$/u)
  if (timeMatch) resolvedMinute = +timeMatch[1] * 60 + +timeMatch[2]
  return Number.isInteger(resolvedMinute) && resolvedMinute >= 0 && resolvedMinute < 1440
    ? { kind: 'daily', minuteOfDay: resolvedMinute }
    : null
}

/** 哈基米语音控制器：厂商传输可替换，VelarOS hooks 工具执行保持同一条控制面。 */
export function usePetRealtimeVoice(): PetRealtimeVoiceModel {
  const [state, setState] = useState<PetRealtimeVoiceState>('idle')
  const [transcript, setTranscript] = useState('')
  const [errorMessage, setErrorMessage] = useState<Nullable<string>>(null)
  const [errorCode, setErrorCode] = useState<Nullable<PetRealtimeVoiceErrorCode>>(null)
  const sessionRef = useRef<Nullable<PetRealtimeTransport>>(null)
  const pendingDebugPromptsRef = useRef<string[]>([])
  const transcriptRef = useRef('')
  const fixedOpeningVisibleRef = useRef(false)
  const startGenerationRef = useRef(0)
  const startAbortRef = useRef<Nullable<AbortController>>(null)

  const disposeSession = useMemoizedFn((): void => {
    const session = sessionRef.current
    sessionRef.current = null
    session?.dispose()
  })

  const disposePendingStart = useMemoizedFn((): void => {
    const controller = startAbortRef.current
    startAbortRef.current = null
    controller?.abort()
  })

  const stop = useMemoizedFn((): void => {
    startGenerationRef.current += 1
    disposePendingStart()
    disposeSession()
    transcriptRef.current = ''
    pendingDebugPromptsRef.current = []
    fixedOpeningVisibleRef.current = false
    setTranscript('')
    setErrorMessage(null)
    setErrorCode(null)
    setState('idle')
  })

  useEffect(
    () => () => {
      disposePendingStart()
      disposeSession()
    },
    [disposePendingStart, disposeSession]
  )

  const executeFunctionCall = useMemoizedFn(
    async (call: PetRealtimeFunctionCall): Promise<Record<string, unknown>> => {
      const args = call.arguments
      switch (call.name) {
        case 'open_velaros_onboarding': {
          const result = await rendererIpc.app.petControlOnboardingTour({ action: 'open' })
          return result.dispatched
            ? { ok: true, result: { opened: true } }
            : { ok: false, error: 'the main window is unavailable' }
        }
        case 'close_velaros_onboarding': {
          const result = await rendererIpc.app.petControlOnboardingTour({ action: 'exit' })
          return result.dispatched
            ? { ok: true, result: { closed: true } }
            : { ok: false, error: 'the main window is unavailable' }
        }
        case 'inspect_velaros_tour': {
          const context = await rendererIpc.app.petGetOnboardingTourContext()
          return context
            ? { ok: true, result: { tourVisible: true, context } }
            : { ok: true, result: { tourVisible: false } }
        }
        case 'control_velaros_tour': {
          const action = firstNonBlankString(args, 'action') as PetOnboardingTourAction
          if (!PetOnboardingTourActions.has(action))
            return { ok: false, error: 'unsupported tour action' }
          const option = firstNonBlankString(args, 'option', 'choice', 'label')
          if (action === 'choose' && isBlank(option))
            return { ok: false, error: 'visible option text is required' }
          const result = await rendererIpc.app.petControlOnboardingTour({
            action,
            option: toOptional(option),
          })
          return result.dispatched
            ? { ok: true, result: { action, option: toOptional(option) } }
            : { ok: false, error: 'the visible onboarding tour is unavailable' }
        }
        case 'show_velaros_feature': {
          const feature = firstNonBlankString(args, 'feature')
          if (!PetVoiceGuideFeatures.has(feature as PetVoiceGuideFeature))
            return { ok: false, error: 'unsupported feature' }
          const result = await rendererIpc.app.petShowVoiceGuideFeature({
            feature: feature as PetVoiceGuideFeature,
          })
          return result.dispatched
            ? { ok: true, result: { feature, shown: true } }
            : { ok: false, error: 'main window guide is unavailable' }
        }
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
        case 'start_velaros_task': {
          const message = firstNonBlankString(args, 'message', 'task', 'description', 'request')
          if (isBlank(message)) return { ok: false, error: 'message is required' }
          const result = await rendererIpc.hooks.invokeVelarHookCommand({
            kind: 'send_task',
            source: 'pet-realtime',
            sessionId: crypto.randomUUID(),
            message,
            workspaceRoot:
              firstNonBlankString(args, 'workspaceRoot', 'workspace_root') || undefined,
            browserSiteUrl:
              firstNonBlankString(args, 'browserSiteUrl', 'browser_site_url', 'browserUrl') ||
              undefined,
            config: buildTaskConfig(args),
          })
          if (!result.ok) return { ok: false, error: result.error.message }
          return result.data.ok
            ? { ok: true, result: result.data.data ?? {} }
            : { ok: false, error: result.data.error?.message ?? 'task dispatch failed' }
        }
        case 'create_velaros_scheduled_task': {
          const prompt = firstNonBlankString(args, 'prompt', 'message', 'task', 'description')
          const schedule = buildScheduledTaskSchedule(args)
          if (isBlank(prompt) || !schedule)
            return {
              ok: false,
              retryable: false,
              error: isBlank(prompt)
                ? '请向用户确认定时任务要执行什么；不要重复调用。'
                : '请向用户确认频率或具体时间；不要重复调用。',
            }
          const name = firstNonBlankString(args, 'name', 'title') || prompt.slice(0, 40)
          const spaceValue = firstNonBlankString(args, 'space').toLowerCase()
          const space = spaceValue === 'project' || spaceValue === 'browser' ? spaceValue : 'system'
          const result = await rendererIpc.hooks.invokeVelarHookCommand({
            kind: 'create_scheduled_task',
            source: 'pet-realtime',
            name,
            prompt,
            schedule,
            space,
            workspaceRoot:
              firstNonBlankString(args, 'workspaceRoot', 'workspace_root') || undefined,
            browserUrl: firstNonBlankString(args, 'browserUrl', 'browser_url') || undefined,
            config: buildTaskConfig(args),
          })
          if (!result.ok) return { ok: false, retryable: false, error: result.error.message }
          return result.data.ok
            ? { ok: true, result: result.data.data ?? {} }
            : {
                ok: false,
                retryable: false,
                error: result.data.error?.message ?? 'schedule failed',
              }
        }
        default:
          return { ok: false, error: `unsupported function: ${call.name}` }
      }
    }
  )

  const handleFunctionCalls = useMemoizedFn(async (calls: PetRealtimeFunctionCall[]) => {
    if (isEmpty(calls)) return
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

  const injectDebugTurn = useMemoizedFn((message: string, repeat = true): boolean => {
    const prompt = buildPetDebugSimulatedUserPrompt(message, repeat)
    if (isBlank(message.trim())) return false
    if (sessionRef.current?.sendUserText(prompt)) return true
    if (state !== 'connecting') return false
    pendingDebugPromptsRef.current.push(prompt)
    return true
  })

  const start = useMemoizedFn(async (options: PetRealtimeVoiceStartOptions): Promise<void> => {
    if (state !== 'idle' && state !== 'error') return
    const generation = ++startGenerationRef.current
    disposePendingStart()
    disposeSession()
    pendingDebugPromptsRef.current = []
    const startController = new AbortController()
    startAbortRef.current = startController
    const timers = new TimerScope({ name: 'PetRealtimeVoice.start' })
    // 固定首句先于鉴权、麦克风和 WebRTC 建连显示；模型从用户的第一句话后才接管。
    const immediateOpeningLine = options.openingLine.trim()
    transcriptRef.current = immediateOpeningLine
    fixedOpeningVisibleRef.current = !!immediateOpeningLine
    setTranscript(immediateOpeningLine)
    setErrorMessage(null)
    setErrorCode(null)
    setState('connecting')

    try {
      const session = await timers.withTimeout(
        RealtimeVoiceStartTimeoutMs,
        async (signal) => {
          const isCurrent = (): boolean =>
            generation === startGenerationRef.current && !signal.aborted
          const secretResult = await rendererIpc.settings.createRealtimeAudioClientSecret({
            safetyIdentifier: 'desktop-owner',
          })
          if (!secretResult.ok) throw new AppError('IPC', secretResult.error.message)
          if (!isCurrent()) throw readAbortReason(signal)
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new AppError('PLATFORM', '当前环境无法访问麦克风。')
          }

          const microphone = await requestMicrophone(signal)
          const callbacks = {
            onListening: (): void => {
              if (isCurrent()) setState('listening')
            },
            onSpeechStarted: (): void => {
              if (!isCurrent()) return
              transcriptRef.current = ''
              fixedOpeningVisibleRef.current = false
              setTranscript('')
              setState('listening')
            },
            onSpeaking: (): void => {
              if (isCurrent()) setState('speaking')
            },
            onTranscriptDelta: (delta: string): void => {
              if (!isCurrent()) return
              transcriptRef.current = fixedOpeningVisibleRef.current
                ? delta
                : transcriptRef.current + delta
              fixedOpeningVisibleRef.current = false
              setTranscript(transcriptRef.current)
              setState('speaking')
            },
            onTranscriptDone: (nextTranscript: string): void => {
              if (!isCurrent()) return
              transcriptRef.current = nextTranscript
              fixedOpeningVisibleRef.current = false
              setTranscript(nextTranscript)
            },
            onFunctionCalls: (calls: PetRealtimeFunctionCall[]): void => {
              if (isCurrent()) void handleFunctionCalls(calls)
            },
            onUsage: (usage: PetRealtimeUsage): void => {
              if (!isCurrent()) return
              recordPetRealtimeUsage({
                accountId: secretResult.data.accountId,
                provider: secretResult.data.provider,
                model: secretResult.data.model,
                usage,
              })
            },
            onError: (message: string): void => {
              if (!isCurrent()) return
              setErrorMessage(message)
              setErrorCode('failed')
              setState('error')
              disposeSession()
            },
          }
          try {
            return secretResult.data.transport === 'gemini-live-websocket'
              ? await connectGeminiRealtime(
                  secretResult.data,
                  microphone,
                  options.continuationPrompt,
                  callbacks,
                  signal
                )
              : await connectOpenAIRealtime(
                  secretResult.data,
                  microphone,
                  options.continuationPrompt,
                  callbacks,
                  signal,
                  secretResult.data.transport === 'velar-openai-webrtc'
                    ? async (offerSdp) => {
                        const callResult = await rendererIpc.settings.createRealtimeAudioWebRtcCall(
                          {
                            sdp: offerSdp,
                            safetyIdentifier: 'desktop-owner',
                          }
                        )
                        if (!callResult.ok) {
                          throw new AppError('IPC', callResult.error.message)
                        }
                        return callResult.data.sdp
                      }
                    : undefined
                )
          } catch (error) {
            stopMediaStream(microphone)
            throw error
          }
        },
        {
          signal: startController.signal,
          timeoutMessage: '实时语音连接超时，请检查网络后重试。',
        }
      )
      if (generation !== startGenerationRef.current) {
        session.dispose()
        return
      }
      sessionRef.current = session
      pendingDebugPromptsRef.current.splice(0).forEach((prompt) => session.sendUserText(prompt))
    } catch (error) {
      if (generation !== startGenerationRef.current) return
      log.warn('哈基米实时语音连接失败', error)
      pendingDebugPromptsRef.current = []
      disposeSession()
      setErrorMessage(AppError.getMessage(error))
      setErrorCode(classifyPetRealtimeVoiceError(error))
      setState('error')
    } finally {
      if (startAbortRef.current === startController) startAbortRef.current = null
      timers.dispose()
    }
  })

  return {
    state,
    transcript,
    errorMessage,
    errorCode,
    active: state !== 'idle' && state !== 'error',
    start,
    injectDebugTurn,
    stop,
  }
}
