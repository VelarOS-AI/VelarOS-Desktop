import { isBlank, isEmpty, isFiniteNumber, isObject, isPresent, isString, optionalWhen } from '@velaros-ai/core'
import {
  HajimiTaskPromptFeatureGuidance,
  HajimiTaskPromptFeatureIds,
} from '@velaros-ai/core/constants/hajimi'
import { RunProfileSelectionIds } from '@velaros-ai/core/constants/runProfiles'
import { ReasoningLevelValues } from '@velaros-ai/core/constants/typedFieldAsserts'
import { AppError } from '@velaros-ai/core/error'
import type { RealtimeAudioClientSecret } from '@velaros-ai/core/types'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

export interface PetRealtimeFunctionCall {
  name: string
  callId: string
  arguments: Record<string, unknown>
}

export interface PetRealtimeFunctionOutput {
  name: string
  callId: string
  output: Record<string, unknown>
}

export interface PetRealtimeUsage {
  responseId?: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cachedInputTokens: number
}

export interface PetRealtimeTransportCallbacks {
  onListening: () => void
  onSpeechStarted: () => void
  onSpeaking: () => void
  onTranscriptDelta: (delta: string) => void
  onTranscriptDone: (transcript: string) => void
  onFunctionCalls: (calls: PetRealtimeFunctionCall[]) => void
  onUsage: (usage: PetRealtimeUsage) => void
  onError: (message: string) => void
}

export interface PetRealtimeTransport {
  dispose: () => void
  /** Hooks 调试入口：以文字模拟一轮用户语音，并让实时模型产生下一次响应。 */
  sendUserText: (text: string) => boolean
  sendFunctionOutputs: (outputs: PetRealtimeFunctionOutput[]) => void
}

export type PetRealtimeOpenAIAnswerFactory = (offerSdp: string) => Promise<string>

function stopMediaStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}

function readAbortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new AppError('TIMEOUT', '实时语音连接已取消。')
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw readAbortReason(signal)
}

interface OpenAIRealtimeServerEvent {
  type?: unknown
  delta?: unknown
  transcript?: unknown
  error?: { code?: unknown; message?: unknown }
  response?: {
    id?: unknown
    output?: unknown[]
    usage?: {
      input_tokens?: unknown
      output_tokens?: unknown
      total_tokens?: unknown
      input_token_details?: { cached_tokens?: unknown }
    }
  }
}

interface GeminiFunctionCall {
  id?: unknown
  name?: unknown
  args?: unknown
}

interface GeminiLiveServerEvent {
  setupComplete?: unknown
  error?: { message?: unknown }
  toolCall?: { functionCalls?: unknown[] }
  serverContent?: {
    inputTranscription?: { text?: unknown }
    outputTranscription?: { text?: unknown }
    modelTurn?: { parts?: unknown[] }
    turnComplete?: unknown
    generationComplete?: unknown
  }
}

const HajimiInstructions = [
  '你是哈基米（Hajimi），VelarOS 的实时语音桌面管家猫。',
  '用用户的语言自然、简短地说话，重要信息说清楚；中文可自然带一句“喵”，不要连续卖萌。',
  '使用自然、温柔、有活力的年轻女性声线，像耐心的小姐姐产品向导；避免播报腔、机械停顿和夸张表演。',
  '用户会一边和你说话一边观看 VelarOS。需要操作时优先调用工具，并在动作前用一句短话说明。',
  '收到 VelarOS Hooks 调试注入的模拟用户话语时，用“Codex 给我的指令是：……”自然交代指令来源，然后立即继续引导；不要说“我会先复述你的话”或念调试标签。',
  'open_velaros_onboarding 用于按用户要求打开或重新打开新手引导；close_velaros_onboarding 用于关闭当前新手引导但保留哈基米；',
  'inspect_velaros_tour 用于读取主窗口当前引导的标题、说明、可见选项、已选选项和可执行动作；主持引导时必须先读取再提问；',
  '当 visibleOptions 中有用户指定的选项时，必须用 control_velaros_tour 的 choose 和界面原文选择；choose 的含义是确保选中，selectedOptions 已包含该项时不会反向取消；activate 只用于没有可见选项的单一高亮控件。',
  'control_velaros_tour 只用于仍显示在主窗口的首次引导，代替用户操作当前引导里的按钮或可见选项；',
  'show_velaros_feature 用于在语音引导中打开并聚光讲解指定功能；',
  'open_velaros_page 用于打开页面；',
  'start_velaros_task 用于把调研、写代码、网页自动化等重活交给当前配置的服务商执行。',
  'create_velaros_scheduled_task 只在用户明确要求周期执行时创建定时任务；时间含糊就先问一个问题，不要重复失败调用。',
  '系统权限、付费、账号、对外发送或不可逆动作必须由用户亲自确认，不得替用户点击确认。',
  `派发任务时按用户要求选择能力和运行配置。${HajimiTaskPromptFeatureGuidance}`,
  '不要声称动作已经完成，除非工具结果明确成功；工具失败时直接向用户解释。',
].join('\n')

function buildHajimiInstructions(secret: RealtimeAudioClientSecret): string {
  const companionContext = secret.companionContext?.trim()
  return companionContext ? `${HajimiInstructions}\n${companionContext}` : HajimiInstructions
}

const GeminiTools = [
  {
    functionDeclarations: [
      {
        name: 'open_velaros_onboarding',
        description: '在主窗口打开或重新打开 VelarOS 新手引导，并进入哈基米语音陪同模式。',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'close_velaros_onboarding',
        description: '关闭主窗口当前的新手引导；只关闭引导，不关闭哈基米。',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'inspect_velaros_tour',
        description: '读取主窗口当前可见的新手引导内容，以便结合实际选项主动讲解和提问。',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'control_velaros_tour',
        description: '控制主窗口中仍然可见的首次引导；一次只执行一个按钮动作或可见选项。',
        parameters: {
          type: 'OBJECT',
          properties: {
            action: {
              type: 'STRING',
              enum: ['next', 'previous', 'skip-step', 'exit', 'choose', 'activate'],
            },
            option: {
              type: 'STRING',
              description: 'action=choose 时传用户说出的当前界面可见选项文字。',
            },
          },
          required: ['action'],
        },
      },
      {
        name: 'show_velaros_feature',
        description: '语音引导专用：打开并聚光讲解一个 VelarOS 功能。',
        parameters: {
          type: 'OBJECT',
          properties: {
            feature: {
              type: 'STRING',
              enum: [
                'memory',
                'skills',
                'tasks',
                'plugins',
                'models',
                'office',
                'widget',
                'html-artifact',
                'velaros-control',
              ],
            },
          },
          required: ['feature'],
        },
      },
      {
        name: 'open_velaros_page',
        description: '在 VelarOS 主窗口打开指定页面；打开设置时可带设置页签。',
        parameters: {
          type: 'OBJECT',
          properties: {
            page: {
              type: 'STRING',
              enum: ['chat', 'tasks', 'archive', 'profile', 'token-usage', 'settings'],
            },
            settingsTab: { type: 'STRING' },
          },
          required: ['page'],
        },
      },
      {
        name: 'start_velaros_task',
        description: '创建正式任务，并按用户要求携带 Composer 能力和运行配置。',
        parameters: {
          type: 'OBJECT',
          properties: {
            message: { type: 'STRING' },
            workspaceRoot: { type: 'STRING' },
            browserSiteUrl: { type: 'STRING' },
            promptFeatures: {
              type: 'ARRAY',
              items: { type: 'STRING', enum: HajimiTaskPromptFeatureIds },
              description: HajimiTaskPromptFeatureGuidance,
            },
            runProfile: { type: 'STRING', enum: RunProfileSelectionIds },
            reasoningLevel: { type: 'STRING', enum: ReasoningLevelValues },
            goalMode: { type: 'BOOLEAN' },
            pureChatMode: { type: 'BOOLEAN' },
          },
          required: ['message'],
        },
      },
      {
        name: 'create_velaros_scheduled_task',
        description: '按用户明确要求创建持久化定时任务；支持间隔、每日定点和 RRULE。',
        parameters: {
          type: 'OBJECT',
          properties: {
            name: { type: 'STRING' },
            prompt: { type: 'STRING' },
            schedule: {
              type: 'OBJECT',
              properties: {
                kind: { type: 'STRING', enum: ['interval', 'daily', 'rrule'] },
                everyMinutes: { type: 'NUMBER' },
                dailyTime: { type: 'STRING' },
                rrule: { type: 'STRING' },
                timezone: { type: 'STRING' },
                startAt: { type: 'NUMBER' },
              },
            },
            workspaceRoot: { type: 'STRING' },
            browserUrl: { type: 'STRING' },
            space: { type: 'STRING', enum: ['system', 'project', 'browser'] },
            promptFeatures: {
              type: 'ARRAY',
              items: { type: 'STRING', enum: HajimiTaskPromptFeatureIds },
              description: HajimiTaskPromptFeatureGuidance,
            },
            reasoningLevel: { type: 'STRING', enum: ReasoningLevelValues },
            goalMode: { type: 'BOOLEAN' },
          },
          required: ['prompt'],
        },
      },
    ],
  },
] as const

const OpenAIRealtimeTools = [
  {
    type: 'function',
    name: 'open_velaros_onboarding',
    description: '在主窗口打开或重新打开 VelarOS 新手引导，并进入哈基米语音陪同模式。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'close_velaros_onboarding',
    description: '关闭主窗口当前的新手引导；只关闭引导，不关闭哈基米。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'inspect_velaros_tour',
    description: '读取主窗口当前可见的新手引导内容，以便结合实际选项主动讲解和提问。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'control_velaros_tour',
    description: '控制主窗口中仍然可见的首次引导；一次只执行一个按钮动作或可见选项。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['next', 'previous', 'skip-step', 'exit', 'choose', 'activate'],
        },
        option: {
          type: 'string',
          description: 'action=choose 时传用户说出的当前界面可见选项文字。',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'show_velaros_feature',
    description: '语音引导专用：打开并聚光讲解一个 VelarOS 功能。',
    parameters: {
      type: 'object',
      properties: {
        feature: {
          type: 'string',
          enum: [
            'memory',
            'skills',
            'tasks',
            'plugins',
            'models',
            'office',
            'widget',
            'html-artifact',
            'velaros-control',
          ],
        },
      },
      required: ['feature'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'open_velaros_page',
    description: '在 VelarOS 主窗口打开指定页面；打开设置时可带设置页签。',
    parameters: {
      type: 'object',
      properties: {
        page: {
          type: 'string',
          enum: ['chat', 'tasks', 'archive', 'profile', 'token-usage', 'settings'],
        },
        settingsTab: { type: 'string' },
      },
      required: ['page'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'start_velaros_task',
    description: '创建正式任务，并按用户要求携带 Composer 能力和运行配置。',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        workspaceRoot: { type: 'string' },
        browserSiteUrl: { type: 'string' },
        promptFeatures: {
          type: 'array',
          items: { type: 'string', enum: HajimiTaskPromptFeatureIds },
          description: HajimiTaskPromptFeatureGuidance,
        },
        runProfile: { type: 'string', enum: RunProfileSelectionIds },
        reasoningLevel: { type: 'string', enum: ReasoningLevelValues },
        goalMode: { type: 'boolean' },
        pureChatMode: { type: 'boolean' },
      },
      required: ['message'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'create_velaros_scheduled_task',
    description: '按用户明确要求创建持久化定时任务；支持间隔、每日定点和 RRULE。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        prompt: { type: 'string' },
        schedule: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['interval', 'daily', 'rrule'] },
            everyMinutes: { type: 'number' },
            dailyTime: { type: 'string' },
            rrule: { type: 'string' },
            timezone: { type: 'string' },
            startAt: { type: 'number' },
          },
          additionalProperties: false,
        },
        workspaceRoot: { type: 'string' },
        browserUrl: { type: 'string' },
        space: { type: 'string', enum: ['system', 'project', 'browser'] },
        promptFeatures: {
          type: 'array',
          items: { type: 'string', enum: HajimiTaskPromptFeatureIds },
          description: HajimiTaskPromptFeatureGuidance,
        },
        reasoningLevel: { type: 'string', enum: ReasoningLevelValues },
        goalMode: { type: 'boolean' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
] as const

function parseArguments(value: unknown): Record<string, unknown> {
  if (isObject(value)) return value as Record<string, unknown>
  if (!isString(value)) return {}
  try {
    const parsed: unknown = JSON.parse(value)
    return isObject(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    // arch-guard:silent-catch-ok 厂商工具参数异常时按空参数返回，让工具输出可解释错误。
    return {}
  }
}

function parseOpenAIFunctionCall(value: unknown): Nullable<PetRealtimeFunctionCall> {
  if (!isObject(value)) return null
  const record = value as Record<string, unknown>
  if (record.type !== 'function_call' || !isString(record.name) || !isString(record.call_id))
    return null
  return {
    name: record.name,
    callId: record.call_id,
    arguments: parseArguments(record.arguments),
  }
}

function readTokenCount(value: unknown): number {
  return isFiniteNumber(value) && value >= 0 ? Math.round(value) : 0
}

function parseOpenAIUsage(
  response: OpenAIRealtimeServerEvent['response']
): Nullable<PetRealtimeUsage> {
  if (!response?.usage) return null
  const inputTokens = readTokenCount(response.usage.input_tokens)
  const outputTokens = readTokenCount(response.usage.output_tokens)
  const totalTokens = readTokenCount(response.usage.total_tokens) || inputTokens + outputTokens
  if (totalTokens <= 0) return null
  return {
    responseId: optionalWhen(isString, response.id),
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens: readTokenCount(response.usage.input_token_details?.cached_tokens),
  }
}

/** OpenAI Realtime / Velar 当前路由：媒体走 WebRTC，事件与工具走 data channel。 */
export async function connectOpenAIRealtime(
  secret: RealtimeAudioClientSecret,
  microphone: MediaStream,
  openingPrompt: string,
  callbacks: PetRealtimeTransportCallbacks,
  signal?: AbortSignal,
  answerFactory?: PetRealtimeOpenAIAnswerFactory
): Promise<PetRealtimeTransport> {
  try {
    throwIfAborted(signal)
  } catch (error) {
    stopMediaStream(microphone)
    throw error
  }

  const peer = new RTCPeerConnection()
  const timers = new TimerScope({ name: 'PetRealtimeTransport.openai' })
  const audio = new Audio()
  audio.autoplay = true
  const channel = peer.createDataChannel('oai-events')
  let disposed = false
  let ready = false
  let responseActive = false
  let responseCreatePending = false
  let responseCreateRetryCount = 0
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  // 连接可能在 SDP 请求完成前失败；立即挂 rejection handler，避免出现未处理拒绝。
  void readyPromise.catch(() => undefined /* arch-guard:silent-catch-ok 真实 rejection 由 await readyPromise 的调用方处理，此处仅预挂 handler 防未处理告警 */)

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    signal?.removeEventListener('abort', handleAbort)
    timers.dispose()
    stopMediaStream(microphone)
    channel.close()
    peer.close()
    audio.pause()
    audio.srcObject = null
  }

  const failConnection = (message: string): void => {
    if (disposed) return
    const error = new AppError('NETWORK', message)
    if (ready) callbacks.onError(message)
    else rejectReady(error)
    dispose()
  }

  function handleAbort(): void {
    if (disposed) return
    rejectReady(readAbortReason(signal!))
    dispose()
  }

  signal?.addEventListener('abort', handleAbort, { once: true })

  const flushResponseCreate = (): void => {
    if (disposed || channel.readyState !== 'open' || responseActive || !responseCreatePending)
      return
    responseCreatePending = false
    responseActive = true
    channel.send(JSON.stringify({ type: 'response.create' }))
  }

  const requestResponseCreate = (delayMs = 0): void => {
    responseCreatePending = true
    if (delayMs <= 0) {
      flushResponseCreate()
      return
    }
    timers.after(delayMs, flushResponseCreate, { label: 'realtime.flushResponseCreate' })
  }

  const sendUserText = (text: string): boolean => {
    const trimmed = text.trim()
    if (isBlank(trimmed) || disposed || channel.readyState !== 'open') return false
    channel.send(
      JSON.stringify({
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: trimmed }],
        },
      })
    )
    // Hooks 可能在上一段语音刚显示“我在听”时注入下一句。先把用户消息排入对话，
    // response.create 则由 response.done 串行放行，避免并发响应让会话直接报错退出。
    requestResponseCreate()
    return true
  }

  const microphoneTrack = microphone.getAudioTracks()[0]
  if (!microphoneTrack) {
    dispose()
    throw new AppError('PLATFORM', '麦克风没有提供可用的音频轨道。')
  }
  peer.addTrack(microphoneTrack, microphone)
  peer.addEventListener('track', (event) => {
    const stream = event.streams[0]
    if (!stream) return
    audio.srcObject = stream
    void audio.play().catch(() => undefined /* arch-guard:silent-catch-ok 自动播放可能被浏览器策略拒绝，语音回放是尽力而为 */)
  })
  peer.addEventListener('connectionstatechange', () => {
    if (disposed || (peer.connectionState !== 'failed' && peer.connectionState !== 'disconnected'))
      return
    failConnection(
      ready ? 'Realtime connection was interrupted' : 'Realtime connection could not be established'
    )
  })
  channel.addEventListener('open', () => {
    if (disposed || ready) return
    try {
      channel.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            type: 'realtime',
            instructions: buildHajimiInstructions(secret),
            tools: OpenAIRealtimeTools,
            tool_choice: 'auto',
            audio: { output: { voice: secret.voice } },
          },
        })
      )
      sendUserText(openingPrompt)
      ready = true
      callbacks.onListening()
      resolveReady()
    } catch (error) {
      // arch-guard:silent-catch-ok 错误通过 failConnection 回传 UI，并关闭半连接资源。
      failConnection(`Realtime data channel 初始化失败：${AppError.getMessage(error)}`)
    }
  })
  channel.addEventListener('error', () =>
    failConnection(
      ready ? 'Realtime data channel was interrupted' : 'Realtime data channel could not be opened'
    )
  )
  channel.addEventListener('close', () => {
    if (disposed) return
    failConnection(
      ready ? 'Realtime data channel was interrupted' : 'Realtime data channel closed before ready'
    )
  })
  channel.addEventListener('message', (messageEvent) => {
    if (!isString(messageEvent.data)) return
    let event: OpenAIRealtimeServerEvent
    try {
      event = JSON.parse(messageEvent.data) as OpenAIRealtimeServerEvent
    } catch {
      // arch-guard:silent-catch-ok 忽略非 JSON data-channel 帧。
      return
    }
    if (!isString(event.type)) return
    if (event.type === 'input_audio_buffer.speech_started') {
      callbacks.onSpeechStarted()
      return
    }
    if (event.type === 'response.output_audio_transcript.delta' && isString(event.delta)) {
      callbacks.onSpeaking()
      callbacks.onTranscriptDelta(event.delta)
      return
    }
    if (event.type === 'response.output_audio_transcript.done' && isString(event.transcript)) {
      callbacks.onTranscriptDone(event.transcript)
      return
    }
    if (event.type === 'response.created') {
      responseActive = true
      return
    }
    if (event.type === 'response.done') {
      responseActive = false
      responseCreateRetryCount = 0
      const usage = parseOpenAIUsage(event.response)
      if (usage) callbacks.onUsage(usage)
      const calls = (event.response?.output ?? []).map(parseOpenAIFunctionCall).filter(isPresent)
      if (!isEmpty(calls)) callbacks.onFunctionCalls(calls)
      else if (responseCreatePending) requestResponseCreate(300)
      else callbacks.onListening()
      return
    }
    if (event.type === 'error') {
      const message = isString(event.error?.message) ? event.error.message : 'Realtime API error'
      const code = isString(event.error?.code) ? event.error.code : ''
      const activeResponseRace =
        code === 'conversation_already_has_active_response' ||
        message.toLocaleLowerCase().includes('active response in progress')
      if (activeResponseRace && responseCreateRetryCount < 4) {
        responseActive = false
        responseCreatePending = true
        responseCreateRetryCount += 1
        requestResponseCreate(500 * responseCreateRetryCount)
        return
      }
      callbacks.onError(message)
      dispose()
    }
  })

  try {
    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)
    const offerSdp = offer.sdp
    if (!offerSdp) throw new AppError('PLATFORM', '浏览器未生成有效的 WebRTC SDP。')
    let answerSdp: string
    if (answerFactory) {
      answerSdp = await answerFactory(offerSdp)
    } else {
      const response = await fetch(secret.realtimeEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret.value}`,
          'Content-Type': 'application/sdp',
        },
        body: offerSdp,
        signal,
      })
      if (!response.ok) {
        throw new AppError('NETWORK', `Realtime WebRTC 连接失败（HTTP ${response.status}）。`)
      }
      answerSdp = await response.text()
    }
    if (!answerSdp.startsWith('v=0')) {
      throw new AppError('NETWORK', 'Realtime WebRTC 返回了无效 SDP。')
    }
    await peer.setRemoteDescription({ type: 'answer', sdp: answerSdp })
    await readyPromise
  } catch (error) {
    dispose()
    throw error
  }

  return {
    dispose,
    sendUserText,
    sendFunctionOutputs: (outputs) => {
      if (disposed || channel.readyState !== 'open') return
      outputs.forEach((output) => {
        channel.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: output.callId,
              output: JSON.stringify(output.output),
            },
          })
        )
      })
      // 工具输出也进入同一个串行响应队列；若上游仍在收尾，active-response 错误会
      // 保留会话并退避重试，不再把可恢复竞态显示给用户。
      requestResponseCreate(300)
    },
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function resampleToPCM16(input: Float32Array, sourceRate: number, targetRate: number): Uint8Array {
  const ratio = sourceRate / targetRate
  const sampleCount = Math.max(1, Math.floor(input.length / ratio))
  const output = new Int16Array(sampleCount)
  for (let outputIndex = 0; outputIndex < sampleCount; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio)
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((outputIndex + 1) * ratio)))
    let sum = 0
    for (let inputIndex = start; inputIndex < end; inputIndex += 1) sum += input[inputIndex] ?? 0
    const sample = Math.max(-1, Math.min(1, sum / (end - start)))
    output[outputIndex] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return new Uint8Array(output.buffer)
}

function mapGeminiThinkingLevel(
  effort: RealtimeAudioClientSecret['reasoningEffort']
): 'LOW' | 'HIGH' {
  return effort === 'low' ? 'LOW' : 'HIGH'
}

/** Gemini Live：短期 token 走受限 WebSocket，麦克风/扬声器使用 16-bit PCM。 */
export async function connectGeminiRealtime(
  secret: RealtimeAudioClientSecret,
  microphone: MediaStream,
  openingPrompt: string,
  callbacks: PetRealtimeTransportCallbacks,
  signal?: AbortSignal
): Promise<PetRealtimeTransport> {
  try {
    throwIfAborted(signal)
  } catch (error) {
    stopMediaStream(microphone)
    throw error
  }

  if (!microphone.getAudioTracks()[0]) {
    stopMediaStream(microphone)
    throw new AppError('PLATFORM', '麦克风没有提供可用的音频轨道。')
  }
  const socketURL = `${secret.realtimeEndpoint}?access_token=${encodeURIComponent(secret.value)}`
  const socket = new WebSocket(socketURL)
  const InputAudioContext = window.AudioContext
  const inputContext = new InputAudioContext()
  const outputContext = new InputAudioContext()
  const source = inputContext.createMediaStreamSource(microphone)
  const processor = inputContext.createScriptProcessor(2048, 1, 1)
  const silentGain = inputContext.createGain()
  silentGain.gain.value = 0
  source.connect(processor)
  processor.connect(silentGain)
  silentGain.connect(inputContext.destination)
  let disposed = false
  let readyForAudio = false
  let ready = false
  let nextOutputAt = 0
  const playingSources = new Set<AudioBufferSourceNode>()
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  void readyPromise.catch(() => undefined /* arch-guard:silent-catch-ok 真实 rejection 由 await readyPromise 的调用方处理，此处仅预挂 handler 防未处理告警 */)

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    readyForAudio = false
    signal?.removeEventListener('abort', handleAbort)
    stopMediaStream(microphone)
    processor.disconnect()
    source.disconnect()
    silentGain.disconnect()
    playingSources.forEach((playingSource) => playingSource.stop())
    playingSources.clear()
    socket.close()
    void inputContext.close().catch(() => undefined /* arch-guard:silent-catch-ok dispose 路径尽力释放音频上下文，重复关闭报错非致命 */)
    void outputContext.close().catch(() => undefined /* arch-guard:silent-catch-ok dispose 路径尽力释放音频上下文，重复关闭报错非致命 */)
  }

  const failConnection = (message: string): void => {
    if (disposed) return
    const error = new AppError('NETWORK', message)
    if (ready) callbacks.onError(message)
    else rejectReady(error)
    dispose()
  }

  function handleAbort(): void {
    if (disposed) return
    rejectReady(readAbortReason(signal!))
    dispose()
  }

  signal?.addEventListener('abort', handleAbort, { once: true })

  const sendUserText = (text: string): boolean => {
    const trimmed = text.trim()
    if (isBlank(trimmed) || disposed || socket.readyState !== WebSocket.OPEN) return false
    socket.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: trimmed }] }],
          turnComplete: true,
        },
      })
    )
    return true
  }

  const playPCM = (encoded: string): void => {
    const bytes = base64ToBytes(encoded)
    const sampleCount = Math.floor(bytes.byteLength / 2)
    if (sampleCount <= 0) return
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const samples = new Float32Array(sampleCount)
    for (let index = 0; index < sampleCount; index += 1) {
      samples[index] = view.getInt16(index * 2, true) / 0x8000
    }
    const buffer = outputContext.createBuffer(1, sampleCount, 24_000)
    buffer.copyToChannel(samples, 0)
    const playingSource = outputContext.createBufferSource()
    playingSource.buffer = buffer
    playingSource.connect(outputContext.destination)
    playingSources.add(playingSource)
    const startsAt = Math.max(outputContext.currentTime, nextOutputAt)
    nextOutputAt = startsAt + buffer.duration
    playingSource.addEventListener('ended', () => playingSources.delete(playingSource))
    playingSource.start(startsAt)
    callbacks.onSpeaking()
  }

  processor.addEventListener('audioprocess', (event) => {
    if (!readyForAudio || disposed || socket.readyState !== WebSocket.OPEN) return
    const pcm = resampleToPCM16(
      event.inputBuffer.getChannelData(0),
      inputContext.sampleRate,
      16_000
    )
    socket.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data: bytesToBase64(pcm),
            mimeType: 'audio/pcm;rate=16000',
          },
        },
      })
    )
  })

  socket.addEventListener('open', () => {
    try {
      socket.send(
        JSON.stringify({
          setup: {
            model: `models/${secret.model.replace(/^models\//u, '')}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: secret.voice } },
              },
              thinkingConfig: { thinkingLevel: mapGeminiThinkingLevel(secret.reasoningEffort) },
            },
            systemInstruction: { parts: [{ text: buildHajimiInstructions(secret) }] },
            tools: GeminiTools,
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        })
      )
    } catch (error) {
      // arch-guard:silent-catch-ok 错误通过 failConnection 回传 UI，并关闭半连接资源。
      failConnection(`Gemini Live setup 请求失败：${AppError.getMessage(error)}`)
    }
  })
  socket.addEventListener('message', (event) => {
    if (!isString(event.data)) return
    let message: GeminiLiveServerEvent
    try {
      message = JSON.parse(event.data) as GeminiLiveServerEvent
    } catch {
      // arch-guard:silent-catch-ok 忽略 Gemini Live 的非 JSON 帧。
      return
    }
    if (message.setupComplete) {
      if (ready || disposed) return
      try {
        sendUserText(openingPrompt)
        readyForAudio = true
        ready = true
        callbacks.onListening()
        resolveReady()
      } catch (error) {
        // arch-guard:silent-catch-ok 错误通过 failConnection 回传 UI，并关闭半连接资源。
        failConnection(`Gemini Live 会话初始化失败：${AppError.getMessage(error)}`)
      }
    }
    if (isString(message.error?.message)) {
      failConnection(message.error.message)
      return
    }
    if (isString(message.serverContent?.inputTranscription?.text)) {
      callbacks.onSpeechStarted()
    }
    if (isString(message.serverContent?.outputTranscription?.text)) {
      callbacks.onTranscriptDelta(message.serverContent.outputTranscription.text)
    }
    const parts = message.serverContent?.modelTurn?.parts ?? []
    parts.forEach((part) => {
      if (!isObject(part)) return
      const inlineData = (part as { inlineData?: unknown }).inlineData
      if (!isObject(inlineData)) return
      const data = (inlineData as { data?: unknown }).data
      if (isString(data)) playPCM(data)
    })
    const functionCalls = (message.toolCall?.functionCalls ?? [])
      .map((value): Nullable<PetRealtimeFunctionCall> => {
        const call = value as GeminiFunctionCall
        if (!isString(call.name) || !isString(call.id)) return null
        return { name: call.name, callId: call.id, arguments: parseArguments(call.args) }
      })
      .filter(isPresent)
    if (!isEmpty(functionCalls)) callbacks.onFunctionCalls(functionCalls)
    else if (message.serverContent?.turnComplete || message.serverContent?.generationComplete) {
      callbacks.onListening()
    }
  })
  socket.addEventListener('error', () => {
    if (disposed) return
    failConnection(
      ready ? 'Gemini Live connection was interrupted' : 'Gemini Live connection failed'
    )
  })
  socket.addEventListener('close', () => {
    if (disposed) return
    failConnection(
      ready
        ? 'Gemini Live connection was interrupted'
        : 'Gemini Live connection closed before ready'
    )
  })

  try {
    await Promise.all([inputContext.resume(), outputContext.resume()])
    await readyPromise
  } catch (error) {
    dispose()
    throw error
  }
  return {
    dispose,
    sendUserText,
    sendFunctionOutputs: (outputs) => {
      if (disposed || socket.readyState !== WebSocket.OPEN) return
      socket.send(
        JSON.stringify({
          toolResponse: {
            functionResponses: outputs.map((output) => ({
              id: output.callId,
              name: output.name,
              response: { result: output.output },
            })),
          },
        })
      )
    },
  }
}
