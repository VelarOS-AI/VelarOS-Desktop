import { createHash } from 'node:crypto'

import { DefaultSystemConfig } from '@velaros/core/constants/config'
import { AppError } from '@velaros/core/error'
import type {
  RealtimeAudioClientSecret,
  RealtimeAudioClientSecretRequest,
  RealtimeAudioSettingsSnapshot,
  RealtimeAudioSettingsUpdateRequest,
  RealtimeAudioWebRtcCallRequest,
  RealtimeAudioWebRtcCallResponse,
  SystemDirectRealtimeAudioProviderId,
  SystemRealtimeAudioConfig,
  SystemRealtimeAudioProviderConfig,
  SystemRealtimeAudioProviderId,
} from '@velaros/core/types'

import type { ConfigService } from '../config/Service'
import type { RealtimeAudioCredentialStore } from '../storage/speech/RealtimeAudioCredentialStore'

const OpenAIClientSecretTtlSeconds = 600
const GoogleTokenTtlMs = 30 * 60_000
const GoogleNewSessionTtlMs = 60_000
const log = Log.tag('realtime-audio')

const HajimiRealtimeInstructions = [
  '你是哈基米（Hajimi），VelarOS 的实时语音桌面管家猫。',
  '用用户的语言自然、简短地说话，重要信息说清楚；中文可自然带一句“喵”，不要连续卖萌。',
  '用户会一边和你说话一边观看 VelarOS。需要操作时优先调用工具，并在动作前用一句短话说明。',
  'open_velaros_page 用于打开 VelarOS 页面或设置；show_velaros_guide 用于聚焦并讲解界面；',
  'start_velaros_task 用于把调研、写代码、网页自动化等重活交给当前配置的服务商执行。',
  '不要声称动作已经完成，除非工具结果明确成功；工具失败时直接向用户解释。',
].join('\n')

const HajimiRealtimeTools = [
  {
    type: 'function',
    name: 'open_velaros_page',
    description: '在 VelarOS 主窗口打开指定页面；打开设置时可带设置页签。',
    parameters: {
      type: 'object',
      properties: {
        page: {
          type: 'string',
          enum: [
            'chat',
            'workbench',
            'tasks',
            'archive',
            'profile',
            'usage',
            'token-usage',
            'settings',
          ],
        },
        settingsTab: { type: 'string' },
      },
      required: ['page'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'show_velaros_guide',
    description: '在 VelarOS 主窗口聚焦一个功能位置并展示简短教学。',
    parameters: {
      type: 'object',
      properties: {
        anchorId: { type: 'string', description: '已知的引导锚点；不知道时可以省略并居中展示。' },
        title: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['title', 'body'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'start_velaros_task',
    description: '创建正式任务，让 VelarOS 当前配置的服务商执行较长或需要工具的工作。',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: '给正式 Agent 的完整任务描述。' },
        browserSiteUrl: { type: 'string', description: '可选；需要浏览器工作区时给目标网址。' },
      },
      required: ['message'],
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
}

/** 哈基米实时语音设置、直连厂商短期凭据和 Velar 云端路由的统一门面。 */
export class RealtimeAudioService {
  readonly #fetch: typeof fetch
  readonly #velarClient: LooseOptional<VelarRealtimeAudioClient>

  constructor(
    private readonly configService: ConfigService,
    private readonly credentialStore: RealtimeAudioCredentialStore,
    options: RealtimeAudioServiceOptions = {}
  ) {
    this.#fetch = options.fetch ?? fetch
    this.#velarClient = options.velarClient
  }

  public async getSettings(): Promise<RealtimeAudioSettingsSnapshot> {
    const config = this.normalizeConfig(this.configService.systemConfig.realtimeAudio)
    const [openAIAPIKey, googleAPIKey] = await Promise.all([
      this.credentialStore.loadAPIKey('openai'),
      this.credentialStore.loadAPIKey('google'),
    ])
    return {
      ...config,
      apiKeyConfigured: {
        openai: !openAIAPIKey.isBlank,
        google: !googleAPIKey.isBlank,
      },
    }
  }

  public async updateSettings(
    request: RealtimeAudioSettingsUpdateRequest
  ): Promise<RealtimeAudioSettingsSnapshot> {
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

    this.configService.systemConfig = {
      ...this.configService.systemConfig,
      realtimeAudio: config,
    }
    return this.getSettings()
  }

  /** 长期 Key 或 Velar 登录态只留在主进程；renderer 只拿厂商短期凭据。 */
  public async createClientSecret(
    request: RealtimeAudioClientSecretRequest = {}
  ): Promise<RealtimeAudioClientSecret> {
    const config = this.normalizeConfig(this.configService.systemConfig.realtimeAudio)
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
      }
      log.info('Velar 实时语音信令描述已就绪', {
        transport: descriptor.transport,
        provider: descriptor.provider,
      })
      return descriptor
    }

    const profile = config.providers[config.provider]
    const apiKey = await this.credentialStore.loadAPIKey(config.provider)
    if (apiKey.isBlank) {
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
    const config = this.normalizeConfig(this.configService.systemConfig.realtimeAudio)
    if (!config.enabled) throw new AppError('VALIDATION', '请先在模型设置中启用哈基米实时语音。')
    if (config.provider !== 'velar') {
      throw new AppError('VALIDATION', '只有 Velar 实时语音线路使用 Cloud WebRTC 信令。')
    }
    if (!this.#velarClient) throw new AppError('NOT_CONFIGURED', 'Velar 实时语音服务暂时不可用。')
    const sdp = request.sdp.trim()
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
    }
  }

  private normalizeConfig(config: SystemRealtimeAudioConfig): SystemRealtimeAudioConfig {
    const defaults = DefaultSystemConfig.realtimeAudio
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
