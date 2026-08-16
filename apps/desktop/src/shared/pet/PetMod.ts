import { isBoolean, isFiniteNumber, isString } from '@velaros-ai/core'

import type {
  SystemProactiveCompanionConfig,
  SystemRealtimeAudioConfig,
  SystemRealtimeAudioProviderConfig,
  SystemRealtimeAudioProviderId,
} from '@velaros/ipc'

/** 桌面宠物的稳定 Mod 身份；窗口、设置、Hook 与主动陪伴都只认这一位。 */
export const PetModId = 'velaros.pet' as const
export const PetModVersion = '0.1.0' as const

/**
 * `mods.velaros.pet.*` 的扁平键。
 *
 * mod 设置分片只接受标量；复杂配置因此按叶子摊平，既能被声明式设置通道搬运，也不会把一整块
 * 对象的并发写互相覆盖。实时语音长期密钥不进这里，仍由主进程安全存储持有。
 */
export const PetModSettingKey = {
  proactiveEnabled: 'proactive.enabled',
  proactiveVoiceEnabled: 'proactive.voiceEnabled',
  proactiveObserveMemory: 'proactive.observeMemory',
  proactiveQuietHoursEnabled: 'proactive.quietHoursEnabled',
  proactiveQuietHoursStart: 'proactive.quietHoursStart',
  proactiveQuietHoursEnd: 'proactive.quietHoursEnd',
  proactiveDailyInterruptionLimit: 'proactive.dailyInterruptionLimit',
  proactiveGlobalCooldownMinutes: 'proactive.globalCooldownMinutes',
  proactiveTopicCooldownMinutes: 'proactive.topicCooldownMinutes',
  proactiveUpcomingTaskLeadMinutes: 'proactive.upcomingTaskLeadMinutes',
  realtimeEnabled: 'realtime.enabled',
  realtimeProvider: 'realtime.provider',
  realtimeOpenAIBaseURL: 'realtime.openai.baseURL',
  realtimeOpenAIModel: 'realtime.openai.model',
  realtimeOpenAIVoice: 'realtime.openai.voice',
  realtimeOpenAIReasoningEffort: 'realtime.openai.reasoningEffort',
  realtimeGoogleBaseURL: 'realtime.google.baseURL',
  realtimeGoogleModel: 'realtime.google.model',
  realtimeGoogleVoice: 'realtime.google.voice',
  realtimeGoogleReasoningEffort: 'realtime.google.reasoningEffort',
} as const

const DefaultPetProactiveCompanionConfig: SystemProactiveCompanionConfig = {
  enabled: true,
  voiceEnabled: true,
  observeMemory: true,
  quietHoursEnabled: true,
  quietHoursStart: 23,
  quietHoursEnd: 8,
  dailyInterruptionLimit: 6,
  globalCooldownMinutes: 30,
  topicCooldownMinutes: 360,
  upcomingTaskLeadMinutes: 30,
}

export const DefaultPetRealtimeAudioConfig: SystemRealtimeAudioConfig = {
  enabled: true,
  provider: 'velar',
  providers: {
    openai: {
      baseURL: 'https://api.openai.com/v1',
      model: 'gpt-realtime-2.1',
      voice: 'marin',
      reasoningEffort: 'low',
    },
    google: {
      baseURL: 'https://generativelanguage.googleapis.com/v1alpha',
      model: 'gemini-3.1-flash-live-preview',
      voice: 'Aoede',
      reasoningEffort: 'low',
    },
  },
}

type PetModSettingsShard = Readonly<Record<string, unknown>>
type PetModSettingsPatch = Readonly<Record<string, boolean | string | number>>

function boundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number
): number {
  return isFiniteNumber(value) ? Math.min(maximum, Math.max(minimum, Math.round(value))) : fallback
}

function stringValue(value: unknown, fallback: string): string {
  return isString(value) && value.trim() ? value.trim() : fallback
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return isBoolean(value) ? Boolean(value) : fallback
}

function resolveReasoningEffort(
  value: unknown,
  fallback: SystemRealtimeAudioProviderConfig['reasoningEffort']
): SystemRealtimeAudioProviderConfig['reasoningEffort'] {
  return value === 'low' || value === 'medium' || value === 'high' ? value : fallback
}

function resolveRealtimeProvider(
  value: unknown,
  fallback: SystemRealtimeAudioProviderId
): SystemRealtimeAudioProviderId {
  return value === 'velar' || value === 'openai' || value === 'google' ? value : fallback
}

/** 运行态读取桌宠 Mod 的主动陪伴配置；坏值只回落对应叶子的默认值。 */
export function resolvePetProactiveCompanionConfig(
  shard: PetModSettingsShard
): SystemProactiveCompanionConfig {
  const defaults = DefaultPetProactiveCompanionConfig
  return {
    enabled: booleanValue(shard[PetModSettingKey.proactiveEnabled], defaults.enabled),
    voiceEnabled: booleanValue(
      shard[PetModSettingKey.proactiveVoiceEnabled],
      defaults.voiceEnabled
    ),
    observeMemory: booleanValue(
      shard[PetModSettingKey.proactiveObserveMemory],
      defaults.observeMemory
    ),
    quietHoursEnabled: booleanValue(
      shard[PetModSettingKey.proactiveQuietHoursEnabled],
      defaults.quietHoursEnabled
    ),
    quietHoursStart: boundedInteger(
      shard[PetModSettingKey.proactiveQuietHoursStart],
      defaults.quietHoursStart,
      0,
      23
    ),
    quietHoursEnd: boundedInteger(
      shard[PetModSettingKey.proactiveQuietHoursEnd],
      defaults.quietHoursEnd,
      0,
      23
    ),
    dailyInterruptionLimit: boundedInteger(
      shard[PetModSettingKey.proactiveDailyInterruptionLimit],
      defaults.dailyInterruptionLimit,
      0,
      24
    ),
    globalCooldownMinutes: boundedInteger(
      shard[PetModSettingKey.proactiveGlobalCooldownMinutes],
      defaults.globalCooldownMinutes,
      1,
      1440
    ),
    topicCooldownMinutes: boundedInteger(
      shard[PetModSettingKey.proactiveTopicCooldownMinutes],
      defaults.topicCooldownMinutes,
      1,
      10080
    ),
    upcomingTaskLeadMinutes: boundedInteger(
      shard[PetModSettingKey.proactiveUpcomingTaskLeadMinutes],
      defaults.upcomingTaskLeadMinutes,
      1,
      1440
    ),
  }
}

/** 运行态读取桌宠 Mod 的实时语音配置；长期密钥刻意不属于本分片。 */
export function resolvePetRealtimeAudioConfig(
  shard: PetModSettingsShard
): SystemRealtimeAudioConfig {
  const defaults = DefaultPetRealtimeAudioConfig
  const resolveProfile = (
    provider: 'openai' | 'google',
    keys: {
      baseURL: string
      model: string
      voice: string
      reasoningEffort: string
    }
  ): SystemRealtimeAudioProviderConfig => {
    const fallback = defaults.providers[provider]
    return {
      baseURL: stringValue(shard[keys.baseURL], fallback.baseURL),
      model: stringValue(shard[keys.model], fallback.model),
      voice: stringValue(shard[keys.voice], fallback.voice),
      reasoningEffort: resolveReasoningEffort(
        shard[keys.reasoningEffort],
        fallback.reasoningEffort
      ),
    }
  }
  return {
    enabled: booleanValue(shard[PetModSettingKey.realtimeEnabled], defaults.enabled),
    provider: resolveRealtimeProvider(shard[PetModSettingKey.realtimeProvider], defaults.provider),
    providers: {
      openai: resolveProfile('openai', {
        baseURL: PetModSettingKey.realtimeOpenAIBaseURL,
        model: PetModSettingKey.realtimeOpenAIModel,
        voice: PetModSettingKey.realtimeOpenAIVoice,
        reasoningEffort: PetModSettingKey.realtimeOpenAIReasoningEffort,
      }),
      google: resolveProfile('google', {
        baseURL: PetModSettingKey.realtimeGoogleBaseURL,
        model: PetModSettingKey.realtimeGoogleModel,
        voice: PetModSettingKey.realtimeGoogleVoice,
        reasoningEffort: PetModSettingKey.realtimeGoogleReasoningEffort,
      }),
    },
  }
}

export function serializePetRealtimeAudioConfig(
  config: SystemRealtimeAudioConfig
): PetModSettingsPatch {
  return {
    [PetModSettingKey.realtimeEnabled]: config.enabled,
    [PetModSettingKey.realtimeProvider]: config.provider,
    [PetModSettingKey.realtimeOpenAIBaseURL]: config.providers.openai.baseURL,
    [PetModSettingKey.realtimeOpenAIModel]: config.providers.openai.model,
    [PetModSettingKey.realtimeOpenAIVoice]: config.providers.openai.voice,
    [PetModSettingKey.realtimeOpenAIReasoningEffort]: config.providers.openai.reasoningEffort,
    [PetModSettingKey.realtimeGoogleBaseURL]: config.providers.google.baseURL,
    [PetModSettingKey.realtimeGoogleModel]: config.providers.google.model,
    [PetModSettingKey.realtimeGoogleVoice]: config.providers.google.voice,
    [PetModSettingKey.realtimeGoogleReasoningEffort]: config.providers.google.reasoningEffort,
  }
}
