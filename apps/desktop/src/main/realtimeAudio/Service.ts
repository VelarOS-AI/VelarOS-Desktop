import { createHash } from 'node:crypto'

import { ReasoningLevelValues } from '@velaros-ai/agent/protocol'
import { isBlank, isFiniteNumber, isPresent, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { RealtimeAudioClientSecret } from '@velaros/ipc'
import {
  type RealtimeAudioClientSecretRequest,
  type RealtimeAudioSettingsSnapshot,
  type RealtimeAudioSettingsUpdateRequest,
  type RealtimeAudioWebRtcCallRequest,
  type RealtimeAudioWebRtcCallResponse,
  type SystemDirectRealtimeAudioProviderId,
  type SystemRealtimeAudioConfig,
  type SystemRealtimeAudioProviderConfig,
  type SystemRealtimeAudioProviderId,
} from '@velaros/ipc'

import {
  HajimiTaskPromptFeatureGuidance,
  HajimiTaskPromptFeatureIds,
  RunProfileSelectionIds,
} from '@shared/capabilities/DesktopHajimiTaskPolicy'
import {
  DefaultPetRealtimeAudioConfig,
  PetModId,
  resolvePetRealtimeAudioConfig,
  serializePetRealtimeAudioConfig,
} from '@shared/pet/PetMod'

import type { ConfigService } from '../config/Service'
import type { RealtimeAudioCredentialStore } from '../storage/speech/RealtimeAudioCredentialStore'

const OpenAIClientSecretTtlSeconds = 600
const GoogleTokenTtlMs = 30 * 60_000
const GoogleNewSessionTtlMs = 60_000
const log = Log.tag('realtime-audio')

function ensureSdpTerminator(sdp: string): string {
  if (sdp.endsWith('\r\n')) return sdp
  if (sdp.endsWith('\n')) return `${sdp.slice(0, -1)}\r\n`
  if (sdp.endsWith('\r')) return `${sdp}\n`
  return `${sdp}\r\n`
}

const HajimiRealtimeInstructions = [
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
  'open_velaros_page 用于打开 VelarOS 页面或设置；',
  'start_velaros_task 用于把调研、写代码、网页自动化等重活交给当前配置的服务商执行。',
  'create_velaros_scheduled_task 只在用户明确要求周期执行时创建定时任务；时间含糊就先问一个问题，不要重复失败调用。',
  '系统权限、付费、账号、对外发送或不可逆动作必须由用户亲自确认，不得替用户点击确认。',
  `派发任务时按用户要求选择能力和运行配置。${HajimiTaskPromptFeatureGuidance}`,
  '不要声称动作已经完成，除非工具结果明确成功；工具失败时直接向用户解释。',
].join('\n')

const HajimiRealtimeTools = [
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
          enum: ['chat', 'tasks', 'archive', 'profile', 'token-usage', 'mods', 'settings'],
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
    description:
      '创建正式任务，让 VelarOS 当前配置的服务商执行较长或需要工具的工作；可携带 Composer 能力和运行配置。',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: '给正式 Agent 的完整任务描述。' },
        workspaceRoot: { type: 'string', description: '可选；项目任务的工作区绝对路径。' },
        browserSiteUrl: { type: 'string', description: '可选；需要浏览器工作区时给目标网址。' },
        promptFeatures: {
          type: 'array',
          items: { type: 'string', enum: HajimiTaskPromptFeatureIds },
          description: HajimiTaskPromptFeatureGuidance,
        },
        runProfile: { type: 'string', enum: RunProfileSelectionIds },
        reasoningLevel: { type: 'string', enum: ReasoningLevelValues },
        goalMode: { type: 'boolean', description: '是否开启目标导向模式。' },
        pureChatMode: { type: 'boolean', description: '是否禁用工具并只进行纯聊天。' },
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
        prompt: { type: 'string', description: '每次触发时交给 Agent 的完整任务。' },
        schedule: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['interval', 'daily', 'rrule'] },
            everyMinutes: { type: 'number' },
            dailyTime: { type: 'string', description: 'HH:mm，例如 09:00。' },
            rrule: { type: 'string', description: '不含 RRULE: 前缀。' },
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

interface OpenAIClientSecretResponse {
  value?: unknown
  expires_at?: unknown
}

interface GoogleAuthTokenResponse {
  name?: unknown
}

export interface VelarRealtimeAudioClient {
  createRealtimeAudioClientSecret(
    request: RealtimeAudioClientSecretRequest
  ): Promise<RealtimeAudioClientSecret>
  createRealtimeAudioWebRtcCall(
    request: RealtimeAudioWebRtcCallRequest
  ): Promise<RealtimeAudioWebRtcCallResponse>
}

export interface RealtimeAudioServiceOptions {
  fetch?: typeof fetch
  velarClient?: VelarRealtimeAudioClient
  companionContextProvider?: () => string
  isAvailable?: () => boolean
}

/** 哈基米实时语音设置、直连厂商短期凭据和 Velar 云端路由的统一门面。 */
export class RealtimeAudioService {
  readonly #fetch: typeof fetch
  readonly #velarClient: LooseOptional<VelarRealtimeAudioClient>
  readonly #companionContextProvider: LooseOptional<() => string>
  readonly #isAvailable: () => boolean

  constructor(
    private readonly configService: ConfigService,
    private readonly credentialStore: RealtimeAudioCredentialStore,
    options: RealtimeAudioServiceOptions = {}
  ) {
    this.#fetch = options.fetch ?? fetch
    this.#velarClient = options.velarClient
    this.#companionContextProvider = options.companionContextProvider
    this.#isAvailable = options.isAvailable ?? (() => true)
  }

  public async getSettings(): Promise<RealtimeAudioSettingsSnapshot> {
    this.assertAvailable()
    const config = this.readConfig()
    const [openAIAPIKey, googleAPIKey] = await Promise.all([
      this.credentialStore.loadAPIKey('openai'),
      this.credentialStore.loadAPIKey('google'),
    ])
    return {
      ...config,
      apiKeyConfigured: {
        openai: !isBlank(openAIAPIKey),
        google: !isBlank(googleAPIKey),
      },
    }
  }

  public async updateSettings(
    request: RealtimeAudioSettingsUpdateRequest
  ): Promise<RealtimeAudioSettingsSnapshot> {
    this.assertAvailable()
    if (request.clearApiKey && isPresent(request.apiKey)) {
      throw new AppError('VALIDATION', '清除 API Key 时不能同时提交新 Key。')
    }

    const config = this.normalizeConfig(request.config)
    const keyProvider = request.apiKeyProvider ?? this.directProviderOrNull(config.provider)
    if ((request.clearApiKey || isPresent(request.apiKey)) && !keyProvider) {
      throw new AppError('VALIDATION', 'Velar 线路不需要配置 API Key。')
    }
    if (request.clearApiKey) await this.credentialStore.saveAPIKey(keyProvider!, '')
    else if (isPresent(request.apiKey)) {
      await this.credentialStore.saveAPIKey(keyProvider!, request.apiKey)
    }

    this.configService.patchModSettings(PetModId, serializePetRealtimeAudioConfig(config))
    return this.getSettings()
  }

  /** 长期 Key 或 Velar 登录态只留在主进程；renderer 只拿厂商短期凭据。 */
  public async createClientSecret(
    request: RealtimeAudioClientSecretRequest = {}
  ): Promise<RealtimeAudioClientSecret> {
    this.assertAvailable()
    const config = this.readConfig()
    if (!config.enabled) throw new AppError('VALIDATION', '请先在模型设置中启用哈基米实时语音。')

    if (config.provider === 'velar') {
      if (!this.#velarClient) throw new AppError('NOT_CONFIGURED', 'Velar 实时语音服务暂时不可用。')
      log.info('开始申请 Velar 实时语音信令描述')
      const cloudDescriptor = await this.#velarClient.createRealtimeAudioClientSecret(request)
      const descriptor: RealtimeAudioClientSecret = {
        ...cloudDescriptor,
        provider: 'velar',
        transport: 'velar-openai-webrtc',
        value: 'velar-managed',
        realtimeEndpoint: 'velar://realtime/calls',
        // Desktop 在首个音频响应前统一切到当前产品选定的自然女声。
        voice: DefaultPetRealtimeAudioConfig.providers.openai.voice,
        ...this.companionContextPatch(),
      }
      log.info('Velar 实时语音信令描述已就绪', {
        transport: descriptor.transport,
        provider: descriptor.provider,
      })
      return descriptor
    }

    const profile = config.providers[config.provider]
    const apiKey = await this.credentialStore.loadAPIKey(config.provider)
    if (isBlank(apiKey)) {
      throw new AppError(
        'VALIDATION',
        `请先配置${config.provider === 'openai' ? ' OpenAI' : ' Gemini'} API Key。`
      )
    }
    return config.provider === 'openai'
      ? this.createOpenAIClientSecret(profile, apiKey, request)
      : this.createGoogleClientSecret(profile, apiKey)
  }

  /** Velar 线路的 WebRTC HTTPS/SDP 信令必须经 Cloud；直连厂商仍由 renderer 使用短期凭据。 */
  public async createWebRtcCall(
    request: RealtimeAudioWebRtcCallRequest
  ): Promise<RealtimeAudioWebRtcCallResponse> {
    this.assertAvailable()
    const config = this.readConfig()
    if (!config.enabled) throw new AppError('VALIDATION', '请先在模型设置中启用哈基米实时语音。')
    if (config.provider !== 'velar') {
      throw new AppError('VALIDATION', '只有 Velar 实时语音线路使用 Cloud WebRTC 信令。')
    }
    if (!this.#velarClient) throw new AppError('NOT_CONFIGURED', 'Velar 实时语音服务暂时不可用。')
    // 兼容旧 renderer 曾经 trim 掉终止行的请求；只修复协议 CRLF，不改写 SDP 其余内容。
    const sdp = ensureSdpTerminator(request.sdp)
    if (!sdp.startsWith('v=0') || sdp.length > 128_000) {
      throw new AppError('VALIDATION', 'Realtime WebRTC SDP 无效。')
    }
    log.info('开始中继 Velar 实时语音 WebRTC offer', { sdpLength: sdp.length })
    try {
      const response = await this.#velarClient.createRealtimeAudioWebRtcCall({ ...request, sdp })
      log.info('Velar 实时语音 WebRTC answer 已就绪', { sdpLength: response.sdp.length })
      return response
    } catch (error) {
      log.warn('Velar 实时语音 WebRTC 信令失败', error)
      throw error
    }
  }

  private async createOpenAIClientSecret(
    profile: SystemRealtimeAudioProviderConfig,
    apiKey: string,
    request: RealtimeAudioClientSecretRequest
  ): Promise<RealtimeAudioClientSecret> {
    const response = await this.#fetch(`${profile.baseURL}/realtime/client_secrets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'OpenAI-Safety-Identifier': this.hashSafetyIdentifier(request.safetyIdentifier),
      },
      body: JSON.stringify({
        expires_after: { anchor: 'created_at', seconds: OpenAIClientSecretTtlSeconds },
        session: {
          type: 'realtime',
          model: profile.model,
          output_modalities: ['audio'],
          instructions: HajimiRealtimeInstructions,
          tools: HajimiRealtimeTools,
          tool_choice: 'auto',
          reasoning: { effort: profile.reasoningEffort },
          audio: {
            input: { turn_detection: { type: 'semantic_vad' } },
            output: { voice: profile.voice },
          },
        },
      }),
    })

    const rawBody = await response.text()
    if (!response.ok) {
      throw new AppError(
        'NETWORK',
        `OpenAI Realtime 凭据签发失败（HTTP ${response.status}）：${this.readRemoteMessage(rawBody)}`
      )
    }

    const data = this.parseOpenAIClientSecretResponse(rawBody)
    return {
      provider: 'openai',
      transport: 'openai-webrtc',
      value: data.value,
      expiresAt: data.expiresAt,
      realtimeEndpoint: `${profile.baseURL}/realtime/calls`,
      model: profile.model,
      voice: profile.voice,
      reasoningEffort: profile.reasoningEffort,
      ...this.companionContextPatch(),
    }
  }

  private async createGoogleClientSecret(
    profile: SystemRealtimeAudioProviderConfig,
    apiKey: string
  ): Promise<RealtimeAudioClientSecret> {
    const now = Date.now()
    const response = await this.#fetch(`${profile.baseURL}/auth_tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + GoogleTokenTtlMs).toISOString(),
        newSessionExpireTime: new Date(now + GoogleNewSessionTtlMs).toISOString(),
      }),
    })
    const rawBody = await response.text()
    if (!response.ok) {
      throw new AppError(
        'NETWORK',
        `Gemini Live 凭据签发失败（HTTP ${response.status}）：${this.readRemoteMessage(rawBody)}`
      )
    }
    let parsed: GoogleAuthTokenResponse
    try {
      parsed = JSON.parse(rawBody) as GoogleAuthTokenResponse
    } catch (error) {
      throw new AppError('NETWORK', 'Gemini Live 返回了无法解析的短期凭据。', error)
    }
    if (!isString(parsed.name) || !parsed.name.startsWith('auth_tokens/')) {
      throw new AppError('NETWORK', 'Gemini Live 未返回有效的短期凭据。')
    }
    const endpointURL = new URL(profile.baseURL)
    endpointURL.protocol = endpointURL.protocol === 'http:' ? 'ws:' : 'wss:'
    endpointURL.pathname =
      '/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained'
    endpointURL.search = ''
    endpointURL.hash = ''
    return {
      provider: 'google',
      transport: 'gemini-live-websocket',
      value: parsed.name,
      expiresAt: Math.floor((now + GoogleTokenTtlMs) / 1000),
      realtimeEndpoint: endpointURL.toString().replace(/\/$/u, ''),
      model: profile.model,
      voice: profile.voice,
      reasoningEffort: profile.reasoningEffort,
      ...this.companionContextPatch(),
    }
  }

  private normalizeConfig(config: SystemRealtimeAudioConfig): SystemRealtimeAudioConfig {
    const defaults = DefaultPetRealtimeAudioConfig
    const normalizeProvider = (
      provider: SystemDirectRealtimeAudioProviderId
    ): SystemRealtimeAudioProviderConfig => {
      const profile = config.providers?.[provider]
      const providerDefaults = defaults.providers[provider]
      const baseURL = profile?.baseURL?.trim().replace(/\/+$/u, '') || providerDefaults.baseURL
      if (!/^https:\/\//u.test(baseURL) && !/^http:\/\/localhost(?::\d+)?(?:\/|$)/u.test(baseURL)) {
        throw new AppError('VALIDATION', 'Realtime API 地址必须使用 HTTPS（本机 localhost 除外）。')
      }
      return {
        baseURL,
        model: profile?.model?.trim() || providerDefaults.model,
        voice: profile?.voice?.trim() || providerDefaults.voice,
        reasoningEffort: profile?.reasoningEffort ?? providerDefaults.reasoningEffort,
      }
    }
    return {
      enabled: Boolean(config.enabled),
      provider: this.isProvider(config.provider) ? config.provider : defaults.provider,
      providers: {
        openai: normalizeProvider('openai'),
        google: normalizeProvider('google'),
      },
    }
  }

  private readConfig(): SystemRealtimeAudioConfig {
    return this.normalizeConfig(
      resolvePetRealtimeAudioConfig(this.configService.readModSettings(PetModId))
    )
  }

  private assertAvailable(): void {
    if (!this.#isAvailable()) {
      throw new AppError('NOT_CONFIGURED', '桌面宠物 Mod 未启用。请先在 Mods 页面启用。')
    }
  }

  private companionContextPatch(): Pick<RealtimeAudioClientSecret, 'companionContext'> | object {
    const companionContext = this.#companionContextProvider?.().trim()
    return companionContext ? { companionContext } : {}
  }

  private isProvider(value: unknown): value is SystemRealtimeAudioProviderId {
    return value === 'velar' || value === 'openai' || value === 'google'
  }

  private directProviderOrNull(
    provider: SystemRealtimeAudioProviderId
  ): Nullable<SystemDirectRealtimeAudioProviderId> {
    return provider === 'velar' ? null : provider
  }

  private hashSafetyIdentifier(value: LooseOptional<string>): string {
    const stableValue = value?.trim() || 'velaros-desktop-hajimi'
    return createHash('sha256').update(`velaros-realtime:${stableValue}`).digest('hex')
  }

  private parseOpenAIClientSecretResponse(body: string): { value: string; expiresAt: number } {
    let parsed: OpenAIClientSecretResponse
    try {
      parsed = JSON.parse(body) as OpenAIClientSecretResponse
    } catch (error) {
      throw new AppError('NETWORK', 'OpenAI Realtime 返回了无法解析的凭据。', error)
    }
    if (!isString(parsed.value) || !parsed.value.startsWith('ek_')) {
      throw new AppError('NETWORK', 'OpenAI Realtime 未返回有效的短期凭据。')
    }
    if (!isFiniteNumber(parsed.expires_at)) {
      throw new AppError('NETWORK', 'OpenAI Realtime 未返回有效的凭据过期时间。')
    }
    return { value: parsed.value, expiresAt: parsed.expires_at }
  }

  private readRemoteMessage(body: string): string {
    try {
      const parsed = JSON.parse(body) as { error?: { message?: unknown } }
      if (isString(parsed.error?.message)) return parsed.error.message.slice(0, 240)
    } catch {
      // arch-guard:silent-catch-ok 非 JSON 错误体继续走脱敏兜底。
    }
    return '请检查 API Key、模型权限和网络。'
  }
}
