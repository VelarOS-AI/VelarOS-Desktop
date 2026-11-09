import type { DesktopBrowserConfig, SystemConfig } from '@velaros/ipc'

import { isBlank, isPresent, toNullable } from '@velaros-ai/velaros/core'
import { type AgentProviderRuntimeConfig, type ChatProviderId } from '@velaros-ai/velaros/model'

import { DefaultBrowserConfig, DefaultSystemConfig } from '@shared/constants/config'

import type {
  PersistedAdvancedRuntimeConfigInput,
  PersistedBrowserConfigInput,
  PersistedMemoryConfigInput,
  PersistedOpenRouterRoutingConfigInput,
  PersistedProviderRuntimeConfigInput,
  PersistedSystemConfigInput,
} from '../types/ConfigTypes'
/**
 * 从持久化 providerRuntimeConfigs 收集 provider-script 动态 provider id。
 *
 * 插件注入的 provider 在插件运行时启动后才进入静态清单，而 ConfigStore
 * 的首次读取发生在插件注册之前。磁盘上带 providerScript 清单的行就是该 provider 存在的
 * 持久化证据——归一化不得因“此刻查不到”把用户选择重置回默认 provider 并写回磁盘
 * （那等于永久删掉用户的模型选择）。
 */
export function collectPersistedDynamicProviderIds(
  system?: PersistedSystemConfigInput
): ReadonlySet<string> {
  const ids = new Set<string>()
  system?.providerRuntimeConfigs?.forEach((item) => {
    const id = item.provider.trim()
    if (!isBlank(id) && isPresent(item.providerScript)) ids.add(id)
  })
  return ids
}

/** 未注册动态 provider 的持久化运行配置：字段原样透传，仅补类型层缺省。 */
export function preservePersistedDynamicProviderRuntimeConfig(
  input: PersistedProviderRuntimeConfigInput
): AgentProviderRuntimeConfig {
  const provider = input.provider.trim() as ChatProviderId
  return {
    provider,
    enabled: input.enabled,
    apiKey: input.apiKey,
    baseURL: input.baseURL,
    defaultModel: input.defaultModel,
    openaiExplicitCacheBreakpoints: input.openaiExplicitCacheBreakpoints,
    providerScript: toNullable(
      input.providerScript as AgentProviderRuntimeConfig['providerScript']
    ),
  }
}

/** 归一化 OpenRouter 路由配置。 */
export function normalizeOpenRouterConfig(
  input: PersistedOpenRouterRoutingConfigInput
): SystemConfig['openRouter'] {
  return {
    useFreeModelsForDebug:
      input?.useFreeModelsForDebug ?? DefaultSystemConfig.openRouter.useFreeModelsForDebug,
  }
}

/** 边界 schema 已校验枚举，这里只补缺省偏好。 */
export function normalizeBrowserConfig(input: PersistedBrowserConfigInput): DesktopBrowserConfig {
  return {
    searchEngine: input?.searchEngine ?? DefaultBrowserConfig.searchEngine,
    previewWindowEnabled: input?.previewWindowEnabled ?? DefaultBrowserConfig.previewWindowEnabled,
  }
}

/** 归一化记忆配置。 */
export function normalizeMemoryConfig(input: PersistedMemoryConfigInput): SystemConfig['memory'] {
  const defaults = DefaultSystemConfig.memory
  return {
    enabled: input?.enabled ?? defaults.enabled,
    provider: input?.provider ?? defaults.provider,
    mem0: { apiKey: input?.mem0?.apiKey ?? defaults.mem0.apiKey },
  }
}

/** 归一化高级运行时控制。 */
export function normalizeAdvancedRuntimeConfig(
  input: PersistedAdvancedRuntimeConfigInput
): SystemConfig['advancedRuntime'] {
  const defaults = DefaultSystemConfig.advancedRuntime
  const systemNotificationsPermissionStatus =
    input?.systemNotificationsPermissionStatus ?? defaults.systemNotificationsPermissionStatus
  const requestedSystemNotificationsEnabled =
    input?.systemNotificationsEnabled ?? defaults.systemNotificationsEnabled

  return {
    productAnalyticsEnabled: input?.productAnalyticsEnabled ?? defaults.productAnalyticsEnabled,
    productAnalyticsNoticeRequired:
      input?.productAnalyticsNoticeRequired ?? defaults.productAnalyticsNoticeRequired,
    productAnalyticsNoticeResolved:
      input?.productAnalyticsNoticeResolved ?? defaults.productAnalyticsNoticeResolved,
    productAnalyticsConsentDecision:
      input?.productAnalyticsConsentDecision ?? defaults.productAnalyticsConsentDecision,
    productAnalyticsConsentReceiptRecorded:
      input?.productAnalyticsConsentReceiptRecorded ??
      defaults.productAnalyticsConsentReceiptRecorded,
    systemNotificationsEnabled:
      requestedSystemNotificationsEnabled && systemNotificationsPermissionStatus === 'granted',
    systemNotificationsPermissionStatus,
    permissionConfirmationMode:
      input?.permissionConfirmationMode ?? defaults.permissionConfirmationMode,
    toolProtocol: input?.toolProtocol ?? defaults.toolProtocol,
  }
}
