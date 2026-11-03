import type { DesktopBrowserConfig, SystemConfig } from '@velaros/ipc'

import { isBlank, isBoolean, isPresent, toNullable } from '@velaros-ai/velaros/core'
import { type AgentProviderRuntimeConfig, type ChatProviderId } from '@velaros-ai/velaros/model'
import { BrowserSearchEngineIds } from '@velaros-ai/velaros/browser/contracts'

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

/**
 * 归一化浏览器配置。
 *
 * 合法值闭集取自浏览器包导出的常量，**不在这里手写字面量**：漏改时的表现是
 * "设置页选中的值下次读盘被静默打回默认值"，没有任何日志。认不出的值回落默认值。
 */
export function normalizeBrowserConfig(input: PersistedBrowserConfigInput): DesktopBrowserConfig {
  const searchEngine = input?.searchEngine
  return {
    searchEngine:
      BrowserSearchEngineIds.find((id) => id === searchEngine) ?? DefaultBrowserConfig.searchEngine,
    previewWindowEnabled: input?.previewWindowEnabled ?? DefaultBrowserConfig.previewWindowEnabled,
  }
}

/** 归一化记忆配置。 */
export function normalizeMemoryConfig(input: PersistedMemoryConfigInput): SystemConfig['memory'] {
  const defaults = DefaultSystemConfig.memory
  return { enabled: isBoolean(input?.enabled) ? input.enabled : defaults.enabled }
}

/** 归一化高级运行时控制。 */
export function normalizeAdvancedRuntimeConfig(
  input: PersistedAdvancedRuntimeConfigInput
): SystemConfig['advancedRuntime'] {
  const systemNotificationsPermissionStatus = resolveSystemNotificationPermissionStatus(
    input?.systemNotificationsPermissionStatus
  )
  const requestedSystemNotificationsEnabled = isBoolean(input?.systemNotificationsEnabled)
    ? input.systemNotificationsEnabled
    : DefaultSystemConfig.advancedRuntime.systemNotificationsEnabled

  return {
    productAnalyticsEnabled: isBoolean(input?.productAnalyticsEnabled)
      ? input.productAnalyticsEnabled
      : DefaultSystemConfig.advancedRuntime.productAnalyticsEnabled,
    productAnalyticsNoticeRequired: isBoolean(input?.productAnalyticsNoticeRequired)
      ? input.productAnalyticsNoticeRequired
      : DefaultSystemConfig.advancedRuntime.productAnalyticsNoticeRequired,
    productAnalyticsNoticeResolved: isBoolean(input?.productAnalyticsNoticeResolved)
      ? input.productAnalyticsNoticeResolved
      : DefaultSystemConfig.advancedRuntime.productAnalyticsNoticeResolved,
    productAnalyticsConsentDecision:
      input?.productAnalyticsConsentDecision === 'allowed' ||
      input?.productAnalyticsConsentDecision === 'declined'
        ? input.productAnalyticsConsentDecision
        : DefaultSystemConfig.advancedRuntime.productAnalyticsConsentDecision,
    productAnalyticsConsentReceiptRecorded: isBoolean(input?.productAnalyticsConsentReceiptRecorded)
      ? input.productAnalyticsConsentReceiptRecorded
      : DefaultSystemConfig.advancedRuntime.productAnalyticsConsentReceiptRecorded,
    systemNotificationsEnabled:
      requestedSystemNotificationsEnabled && systemNotificationsPermissionStatus === 'granted',
    systemNotificationsPermissionStatus,
    permissionConfirmationMode: resolvePermissionConfirmationMode(input),
    completionPolicy:
      input?.completionPolicy ?? DefaultSystemConfig.advancedRuntime.completionPolicy,
    toolProtocol:
      input?.toolProtocol === 'tools' || input?.toolProtocol === 'text'
        ? input.toolProtocol
        : DefaultSystemConfig.advancedRuntime.toolProtocol,
  }
}

function resolvePermissionConfirmationMode(
  input: PersistedAdvancedRuntimeConfigInput
): SystemConfig['advancedRuntime']['permissionConfirmationMode'] {
  switch (input?.permissionConfirmationMode) {
    case 'standard-open':
    case 'never-ask':
      return input.permissionConfirmationMode
    default:
      break
  }

  return DefaultSystemConfig.advancedRuntime.permissionConfirmationMode
}

function resolveSystemNotificationPermissionStatus(
  value: unknown
): SystemConfig['advancedRuntime']['systemNotificationsPermissionStatus'] {
  switch (value) {
    case 'granted':
    case 'denied':
    case 'unknown':
      return value
    default:
      return DefaultSystemConfig.advancedRuntime.systemNotificationsPermissionStatus
  }
}
