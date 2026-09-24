import { resolveRunProfileSelectionId } from '@velaros/ipc/protocol'

import { BrowserAutomationModes, BrowserSearchEngineIds } from '@velaros-ai/velaros/browser/contracts'
import {
  isArray,
  isBlank,
  isBoolean,
  isFiniteNumber,
  isPlainObject,
  isPresent,
  isString,
} from '@velaros-ai/core'
import { type AgentProviderRuntimeConfig, type ChatProviderId } from '@velaros-ai/model'

import type {
  DesktopBrowserConfig,
  DesktopProjectConfig,
  ModSettingsValuesByMod,
  SystemConfig,
} from '@velaros/ipc'

import { isAppResourcePluginId } from '@shared/constants/appResourcePlugins'
import {
  DefaultBrowserConfig,
  DefaultProjectConfig,
  DefaultSystemConfig,
} from '@shared/constants/config'

import type {
  PersistedConfigStoreInput,
  PersistedSystemConfigInput,
  PersistedProjectConfigInput,
  PersistedProjectDiscoveryConfigInput,
  PersistedGitConfigInput,
  PersistedOpenRouterRoutingConfigInput,
  PersistedBrowserConfigInput,
  PersistedAppResourcePluginConfigInput,
  PersistedMemoryConfigInput,
  PersistedAdvancedRuntimeConfigInput,
  PersistedProviderRuntimeConfigInput,
  PersistedMcpServersConfigInput,
} from '../types/ConfigTypes'
/**
 * mod 设置分片的归一化：只做形态兜底，**不碰内容**。
 *
 * 宽容解析铁律（形态宽容 / 语义零宽容）在持久层的落法——分片整体不是对象就回落空容器，
 * 单个 mod 的分片不是对象就跳过那一个（不牵连其余 mod）；能认出是对象的，键值**逐字保留**，
 * 包括当前没有任何字段声明认领的孤儿值。
 */
export function normalizeModSettingsShards(
  input: PersistedConfigStoreInput['mods']
): ModSettingsValuesByMod {
  if (!isPlainObject(input)) return {}
  const shards: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [modId, shard] of Object.entries(input)) {
    if (!isPlainObject(shard)) continue
    shards[modId] = shard as Readonly<Record<string, unknown>>
  }
  return shards
}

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

export function normalizeProjectConfig(input: PersistedProjectConfigInput): DesktopProjectConfig {
  return {
    discovery: normalizeProjectDiscoveryConfig(input?.discovery),
    git: normalizeGitConfig(input?.git),
  }
}

/**
 * 归一化外部 MCP 服务器声明。
 *
 * 逐条防御：名称或命令任一为空即丢弃（无法连接）；名称需唯一（工具名前缀与 provider id
 * 唯一）；持久化 schema 已补齐各字段默认值，此处只做过滤与去重。
 */
export function normalizeMcpServerConfigs(
  input?: PersistedMcpServersConfigInput
): SystemConfig['mcpServers'] {
  if (!isArray(input)) return []

  const seen = new Set<string>()
  const result: SystemConfig['mcpServers'] = []
  for (const entry of input) {
    const name = entry?.name?.trim() ?? ''
    const command = entry?.command?.trim() ?? ''
    if (isBlank(name) || isBlank(command) || seen.has(name)) continue
    seen.add(name)
    result.push({
      name,
      command,
      args: (entry?.args ?? []).filter(isString),
      env: normalizeStringRecord(entry?.env),
      cwd: entry?.cwd?.trim() || null,
      enabled: isBoolean(entry?.enabled) ? entry.enabled : true,
      autoApprove: normalizeMcpAutoApprove(entry?.autoApprove),
    })
  }
  return result
}

function normalizeMcpAutoApprove(input: unknown): boolean | string[] {
  if (isBoolean(input)) return input
  if (isArray(input))
    return [
      ...new Set(
        input
          .filter(isString)
          .map((name) => name.trim())
          .filter((name) => !isBlank(name))
      ),
    ]
  return false
}

function normalizeStringRecord(input: unknown): Record<string, string> {
  if (!isPlainObject(input)) return {}
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(input)) {
    if (isString(value)) result[key] = value
  }
  return result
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
    providerScript: (input.providerScript ?? null) as AgentProviderRuntimeConfig['providerScript'],
  }
}

/** 归一化项目发现配置。 */
function normalizeProjectDiscoveryConfig(
  input: PersistedProjectDiscoveryConfigInput
): DesktopProjectConfig['discovery'] {
  return {
    scanRoots: normalizeStringList(input?.scanRoots),
    maxDepth: normalizeProjectDiscoveryMaxDepth(input?.maxDepth),
    excludeNames: normalizeStringList(input?.excludeNames),
  }
}

/** 归一化 Git 全局配置。 */
function normalizeGitConfig(input: PersistedGitConfigInput): DesktopProjectConfig['git'] {
  return {
    githubToken: input?.githubToken?.trim() || DefaultProjectConfig.git.githubToken,
    privateKeyPath: input?.privateKeyPath?.trim() || DefaultProjectConfig.git.privateKeyPath,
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
  const automationMode = input?.automationMode
  return {
    searchEngine: BrowserSearchEngineIds.find((id) => id === searchEngine) ?? DefaultBrowserConfig.searchEngine,
    automationMode:
      BrowserAutomationModes.find((mode) => mode === automationMode) ??
      DefaultBrowserConfig.automationMode,
  }
}

/** 归一化资源插件配置：只保留合法插件 id 的停用记录。 */
export function normalizeAppResourcePluginConfig(
  input: PersistedAppResourcePluginConfigInput
): SystemConfig['appResourcePlugins'] {
  return {
    disabled: [...new Set((input?.disabled ?? []).filter(isAppResourcePluginId))],
  }
}

/** 归一化记忆配置。 */
export function normalizeMemoryConfig(input: PersistedMemoryConfigInput): SystemConfig['memory'] {
  const defaults = DefaultSystemConfig.memory
  return {
    enabled: isBoolean(input?.enabled) ? input.enabled : defaults.enabled,
    backgroundGrowthEnabled: isBoolean(input?.backgroundGrowthEnabled)
      ? input.backgroundGrowthEnabled
      : defaults.backgroundGrowthEnabled,
    allowBatteryGrowth: isBoolean(input?.allowBatteryGrowth)
      ? input.allowBatteryGrowth
      : defaults.allowBatteryGrowth,
    automaticDeepRecallEnabled: isBoolean(input?.automaticDeepRecallEnabled)
      ? input.automaticDeepRecallEnabled
      : defaults.automaticDeepRecallEnabled,
    capture: {
      chat: isBoolean(input?.capture?.chat) ? input.capture.chat : defaults.capture.chat,
      workspace: isBoolean(input?.capture?.workspace)
        ? input.capture.workspace
        : defaults.capture.workspace,
      computerUse: isBoolean(input?.capture?.computerUse)
        ? input.capture.computerUse
        : defaults.capture.computerUse,
      execution: isBoolean(input?.capture?.execution)
        ? input.capture.execution
        : defaults.capture.execution,
    },
    storeBackends: normalizeBackendIdList(input?.storeBackends, defaults.storeBackends),
    derivedIndexBackends: normalizeBackendIdList(
      input?.derivedIndexBackends,
      defaults.derivedIndexBackends
    ),
  }
}

/**
 * 后端 id 列表归一：去空白 / 去重 / 保序。
 *
 * **未提供**才回落默认；显式给了空数组就是空数组（「我不要派生索引」是一个合法答案，
 * 不该被默认值覆写回去）。认不出的 id 原样留着——解析期落空即「那个后端没装」。
 */
function normalizeBackendIdList(input: unknown, fallback: readonly string[]): string[] {
  if (!isArray(input)) return [...fallback]
  const ids: string[] = []
  for (const entry of input) {
    if (!isString(entry)) continue
    const id = entry.trim()
    if (id.length > 0 && !ids.includes(id)) ids.push(id)
  }
  return ids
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
    runProfileOverride: resolveRunProfileSelectionId(
      input?.runProfileOverride,
      DefaultSystemConfig.advancedRuntime.runProfileOverride,
      'system.advancedRuntime.runProfileOverride'
    ),
    maxConcurrentSubAgents: resolveMaxConcurrentSubAgents(input?.maxConcurrentSubAgents),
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
    workspaceSandboxEnabled: isBoolean(input?.workspaceSandboxEnabled)
      ? input.workspaceSandboxEnabled
      : DefaultSystemConfig.advancedRuntime.workspaceSandboxEnabled,
    systemNotificationsEnabled:
      requestedSystemNotificationsEnabled && systemNotificationsPermissionStatus === 'granted',
    systemNotificationsPermissionStatus,
    permissionConfirmationMode: resolvePermissionConfirmationMode(input),
  }
}

/** 子智能体并发上限：整数并夹在 [1,16]，非法值回退默认。 */
function resolveMaxConcurrentSubAgents(value: unknown): number {
  if (!isFiniteNumber(value)) return DefaultSystemConfig.advancedRuntime.maxConcurrentSubAgents
  return Math.min(Math.max(Math.floor(value), 1), 16)
}

function resolvePermissionConfirmationMode(
  input: PersistedAdvancedRuntimeConfigInput
): SystemConfig['advancedRuntime']['permissionConfirmationMode'] {
  switch (input?.permissionConfirmationMode) {
    case 'standard-open':
    case 'never-ask':
    case 'ask-every-time':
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

/** 过滤空字符串并去重。 */
export function normalizeStringList(values?: LooseOptional<string[]>): string[] {
  return [...new Set((values ?? []).filter((value) => !isBlank(value)))]
}

/** 限制项目发现深度。 */
function normalizeProjectDiscoveryMaxDepth(maxDepth?: number): number {
  if (!isFiniteNumber(maxDepth)) return DefaultProjectConfig.discovery.maxDepth

  return Math.max(0, Math.min(Math.round(maxDepth), 12))
}
